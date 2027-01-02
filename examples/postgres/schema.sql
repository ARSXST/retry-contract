-- Disposable test schema for retry-contract PostgreSQL example.
-- Run only against a local or dedicated test database.

create table if not exists public.notes (
  id bigint generated always as identity primary key,
  idempotency_key text not null,
  body text not null,
  payload_sha256 text not null,
  created_at timestamptz not null default now(),
  constraint notes_idempotency_key_not_blank check (btrim(idempotency_key) <> ''),
  constraint notes_idempotency_key_key unique (idempotency_key)
);

-- Optional retention index for pruning old idempotency keys in production jobs.
create index if not exists notes_created_at_idx on public.notes (created_at);
