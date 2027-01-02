-- Disposable Supabase schema for retry-contract.
-- Follows Supabase RLS and least-privilege recommendations:
-- - RLS enabled on every table in public
-- - Explicit TO authenticated policies using (select auth.uid()) = user_id
-- - SECURITY INVOKER RPC with empty search_path (no SECURITY DEFINER bypass)

create table if not exists public.notes (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null,
  body text not null,
  payload_sha256 text not null,
  created_at timestamptz not null default now(),
  constraint notes_idempotency_key_not_blank check (btrim(idempotency_key) <> ''),
  constraint notes_user_id_idempotency_key_key unique (user_id, idempotency_key)
);

create index if not exists notes_created_at_idx on public.notes (created_at);

alter table public.notes enable row level security;

-- Revoke anonymous access explicitly and grant only what authenticated callers need.
revoke all on table public.notes from anon;
grant select, insert, delete on table public.notes to authenticated;

drop policy if exists "notes_select_own" on public.notes;
create policy "notes_select_own"
  on public.notes
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "notes_insert_own" on public.notes;
create policy "notes_insert_own"
  on public.notes
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "notes_delete_own" on public.notes;
create policy "notes_delete_own"
  on public.notes
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Atomic idempotent write RPC running as SECURITY INVOKER so RLS is always enforced.
create or replace function public.create_note_idempotent(
  p_idempotency_key text,
  p_body text,
  p_payload_sha256 text
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_id bigint;
  v_existing_hash text;
begin
  if v_user_id is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;

  if p_idempotency_key is null or btrim(p_idempotency_key) = '' then
    raise exception 'idempotency key must not be empty' using errcode = '22023';
  end if;

  insert into public.notes (user_id, idempotency_key, body, payload_sha256)
  values (v_user_id, p_idempotency_key, p_body, p_payload_sha256)
  on conflict (user_id, idempotency_key) do nothing
  returning id into v_id;

  if v_id is not null then
    return v_id;
  end if;

  -- Separate SELECT sees the committed row after a concurrent INSERT conflict.
  select id, payload_sha256
    into v_id, v_existing_hash
  from public.notes
  where user_id = v_user_id
    and idempotency_key = p_idempotency_key;

  if v_id is null then
    raise exception 'conflicting note was not visible after insert' using errcode = 'P0002';
  end if;

  if v_existing_hash is distinct from p_payload_sha256 then
    raise exception 'idempotency key was already used with a different payload' using errcode = '23505';
  end if;

  return v_id;
end;
$$;

revoke execute on function public.create_note_idempotent(text, text, text) from public, anon;
grant execute on function public.create_note_idempotent(text, text, text) to authenticated;
