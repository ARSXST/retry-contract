# Supabase Integration Example

This example shows how to verify an idempotent Supabase RPC endpoint with `retry-contract`, including Row Level Security (RLS) and cleanup of synthetic test rows.

> Run only against a local (`supabase start`) or dedicated staging/test project with a disposable test user. Never run write probes against production data, and never embed a `service_role` or secret key in client-side code.

## 1. Apply the migration

Apply [schema.sql](schema.sql) to your local or test Supabase database:

```bash
supabase db push
# or via psql against your local Supabase Postgres instance:
psql "$SUPABASE_LOCAL_DB_URL" -f examples/supabase/schema.sql
```

Key security choices in `schema.sql`:

- RLS is enabled on `public.notes`.
- Policies target `TO authenticated` explicitly and compare `(select auth.uid()) = user_id` (avoid deprecated `auth.role()` and never trust `user_metadata` for authorization).
- `create_note_idempotent` uses `SECURITY INVOKER` with `set search_path = ''`, so RLS is enforced instead of bypassed.
- `EXECUTE` is revoked from `public` and `anon`, and granted only to `authenticated`.
- Uniqueness is scoped per user: `unique (user_id, idempotency_key)`.

## 2. Run the contract test

Install `@supabase/supabase-js` in your own project (pin versions and commit your lockfile), then run against a disposable authenticated session:

```js
import { createClient } from '@supabase/supabase-js'
import { checkRetries } from 'retry-contract'
import { createSupabaseAdapter } from './examples/supabase/adapter.js'

const supabase = createClient(
  process.env.SUPABASE_TEST_URL,
  process.env.SUPABASE_TEST_PUBLISHABLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } }
)

const { error: signInError } = await supabase.auth.signInWithPassword({
  email: process.env.SUPABASE_TEST_USER_EMAIL,
  password: process.env.SUPABASE_TEST_USER_PASSWORD
})
if (signInError) throw signInError

const adapter = createSupabaseAdapter({ client: supabase })
const summary = await checkRetries(adapter, {
  concurrency: 5,
  timeoutMs: 8000,
  cleanup: adapter.cleanup
})

console.log(summary)
```

## Using a separate verifier client

When your endpoint is behind an API gateway or Edge Function, pass your API caller as `client` and a separate read client scoped to the same test project as `verifierClient` so `count(key)` reads committed rows directly from Postgres instead of a response cache.

## Verification note

In this repository's dependency-free CI (`npm test`), `test/supabase-adapter.test.js` tests the adapter contract, RPC arguments, exact head count query shape, error propagation, and cleanup against an in-memory mock matching the `supabase-js` v2 response shape. It does **not** connect to a live Supabase project during CI.
