# PostgreSQL Integration Example

This example shows how to verify an idempotent PostgreSQL write path with `retry-contract` using a `node-postgres` (`pg`) pool (or any driver exposing `query(sql, values)`).

> Run only against a local or dedicated disposable test database. Never point `checkRetries` at production data.

## 1. Apply the schema

```bash
psql "$DATABASE_URL" -f examples/postgres/schema.sql
```

In multi-tenant applications, replace `unique (idempotency_key)` with a tenant-scoped constraint such as `unique (tenant_id, idempotency_key)` and filter `SELECT` / `count` / `DELETE` by both columns.

## 2. Run the contract test

Install `pg` in your own project (`npm install pg`), then run:

```js
import pg from 'pg'
import { checkRetries } from 'retry-contract'
import { createPostgresAdapter } from './examples/postgres/adapter.js'

const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL })
const adapter = createPostgresAdapter({ pool, table: 'public.notes' })

try {
  const summary = await checkRetries(adapter, {
    concurrency: 5,
    timeoutMs: 5000,
    cleanup: adapter.cleanup
  })
  console.log(summary)
} finally {
  await pool.end()
}
```

## Why two statements instead of one CTE?

A single PostgreSQL statement like:

```sql
WITH ins AS (
  INSERT INTO public.notes (...) VALUES (...)
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id
)
SELECT id FROM ins
UNION ALL
SELECT id FROM public.notes WHERE idempotency_key = $1;
```

can return **0 rows** under `READ COMMITTED` when two concurrent transactions insert the same key simultaneously: the `INSERT` waits for the winner, sees the conflict, and returns nothing, while the `SELECT` arm still runs against the statement's original snapshot taken *before* the winner committed.

Issuing `INSERT ... ON CONFLICT DO NOTHING RETURNING id` first and executing `SELECT` as a second statement only on conflict ensures PostgreSQL acquires a fresh snapshot after the winning transaction commits.

## Two common `pg` pitfalls handled here

1. `COUNT(*)` is returned by `pg` as a string (for example `'1'`), so `count(key)` converts it explicitly to a safe integer.
2. `BIGINT` (`int8`) IDs are returned as strings by default in `pg`. Keep IDs consistent across inserts and replays (do not mix `Number` on insert with `string` on replay).

## Verification note

In this repository's dependency-free CI (`npm test`), `test/postgres-adapter.test.js` validates the adapter logic, SQL parameterization, identifier checks, payload mismatch detection, `int8` string count conversion, and concurrent replay handling against an in-memory transactional `pg` mock. It does **not** connect to a live PostgreSQL server during CI.
