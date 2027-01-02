<p align="center">
  <img src="./assets/banner.svg" alt="Retry Contract — Zero-dependency idempotency contract tests for Node.js" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/ARSXST/retry-contract/actions/workflows/ci.yml"><img src="https://github.com/ARSXST/retry-contract/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/ARSXST/retry-contract/releases"><img src="https://img.shields.io/github/v/release/ARSXST/retry-contract" alt="Latest Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/ARSXST/retry-contract" alt="License" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D24-339933?logo=node.js&logoColor=white" alt="Node.js >=24" />
  <img src="https://img.shields.io/badge/dependencies-0-brightgreen" alt="Zero Dependencies" />
</p>

**Zero-dependency Node.js contract tests that catch duplicate writes, ID drift, and race conditions behind idempotent APIs.**

Two retries can both return `201 Created` with the exact same ID—and still insert two rows in your database. `retry-contract` verifies both the **returned IDs** and the **committed record count** across sequential replays, discarded responses, concurrent bursts, and independent keys.

- **0 runtime or dev dependencies** — pure ES modules on Node.js 24+.
- **Verifies stored effects, not just HTTP status** — catches silent duplicates hidden behind deduplication caches.
- **Structured errors & reports** — throws typed `RetryContractError` codes or returns JSON-ready reports via `runRetryContract`.
- **Database-agnostic** — works with HTTP APIs, SQLite, PostgreSQL (`pg`), Supabase (`supabase-js` v2), or any custom adapter.
- **TypeScript declarations included** — ships with `index.d.ts`.

## Quick start: reproduce a race condition

```bash
git clone https://github.com/ARSXST/retry-contract.git
cd retry-contract
node demo.js
npm test
```

Output of `node demo.js`:

```text
Bug reproduced | concurrent replay: expected 1 writes, saw 2
Coalesced requests | { requests: 7, operations: 4, writes: 4 }
Concurrent burst (5x) | ok=true requests=10 writes=4 durationMs=...
```

The first fixture in [`fixture.js`](fixture.js) checks before inserting without locking. Two concurrent requests both observe zero rows and both insert. The second fixture coalesces in-flight work for the same key within one process.

## Installation

> Package metadata and npm Trusted Publishing (`publish.yml`) are ready for `retry-contract`. Once the initial npm release is published, install from npm:

```bash
npm install --save-dev retry-contract
```

Until then, install directly from GitHub Releases:

```bash
npm install --save-dev github:ARSXST/retry-contract#v0.2.2
```

Or from a local checkout:

```bash
npm install --save-dev /path/to/retry-contract
```

## Usage

Provide two functions targeting an **isolated, disposable test fixture** (no real payments, emails, or production data):

- **`send(key)`** — writes one fixed payload with the given idempotency key and returns the stable record ID (nonempty string or safe integer) after commit. Throw on errors.
- **`count(key)`** — reads the number of committed business records for that key from a consistent source of truth (never from a deduplication cache).

```js
import { checkRetries } from 'retry-contract'
import { fixture } from './fixture.js'

const adapter = fixture()
const summary = await checkRetries(adapter)
console.log(summary)
// { requests: 7, operations: 4, writes: 4 }
```

### Options for real databases and CI

```js
import { randomUUID } from 'node:crypto'
import { runRetryContract } from 'retry-contract'

const report = await runRetryContract(adapter, {
  concurrency: 8,                                  // burst size for the race scenario (default: 2)
  keyFactory: i => `rc_test_${i}_${randomUUID()}`, // custom idempotency key format
  timeoutMs: 5000,                                 // per-call timeout guard
  cleanup: keys => adapter.cleanup(keys),          // always runs in finally, even on failure
  onEvent: event => console.log(event)             // optional lifecycle observer
})

if (!report.ok) {
  console.error(report.error)
  process.exitCode = 1
}
```

- Use **`checkRetries(adapter, options?)`** in tests when you want violations to throw (`RetryContractError` or `AggregateError`). Returns `{ requests, operations: 4, writes: 4 }`.
- Use **`runRetryContract(adapter, options?)`** in CI reporters or custom scripts when you want a structured `{ ok, requests, operations, writes, concurrency, durationMs, keys, scenarios, error?, cleanupError? }` report.

## What is tested

<p align="center">
  <img src="./assets/flow.svg" alt="Four retry contract scenarios: sequential replay, discarded response, concurrent burst, and independent keys" width="100%" />
</p>

| Scenario | Requests (default) | Expected records | Verified invariants |
| --- | ---: | ---: | --- |
| Initial state | 0 | 0 per key | All 4 generated keys start clean before any write |
| Sequential replay | 2 | 1 | Second call returns the exact same ID (strict equality) and leaves 1 row |
| Discarded response | 2 | 1 | Client retries after dropping the first response; ID and row count match |
| Concurrent replay | `concurrency` (2) | 1 | Parallel calls settle completely, produce 1 row, and return identical IDs |
| Independent keys | 1 | 1 per key | All 4 distinct keys have 1 row each and 4 distinct record IDs |

See [`docs/adapters.md`](docs/adapters.md) for the full `RetryContractError.code` reference and adapter checklist.

## Integration examples

| Target | Files | Highlights |
| --- | --- | --- |
| **In-memory** | [`fixture.js`](fixture.js) | Coalescing, racy check-then-insert, transient pre-commit failure, stale read |
| **Loopback HTTP** | [`examples/http.js`](examples/http.js) · [`test/http.test.js`](test/http.test.js) | Real TCP requests with `idempotency-key` header and `AbortSignal.timeout` |
| **SQLite** | [`test/sqlite.test.js`](test/sqlite.test.js) | Real in-memory `node:sqlite`, unique constraint, cleanup, missing-constraint failure |
| **PostgreSQL (`pg`)** | [`examples/postgres/`](examples/postgres/) | Two-step `READ COMMITTED`-safe `INSERT ... ON CONFLICT DO NOTHING` + `SELECT`, `int8` string handling, payload SHA-256 check |
| **Supabase (`supabase-js` v2)** | [`examples/supabase/`](examples/supabase/) | RLS with `TO authenticated` + `(select auth.uid()) = user_id`, `SECURITY INVOKER` RPC, independent verifier client |

## Limits

- Assumes APIs return a stable string or safe integer ID on replay. APIs returning `409 Conflict` or empty `204` responses need a different contract.
- Discarding a response simulates a client missing a committed result; it does not sever an in-flight TCP socket.
- Starting concurrent promises in one Node.js process increases overlap likelihood but cannot guarantee server-side lock contention on every run. Raise `concurrency` or test against multi-worker deployments to stress locking harder.
- `examples/postgres` and `examples/supabase` are tested in dependency-free CI against faithful in-memory mocks, not live external servers.
- Passing a run builds confidence for the tested path; it does not formally prove exactly-once execution across all crash modes.

## Development

Requires Node.js 24 or later.

```bash
npm test          # run all contract and adapter tests
npm run demo      # reproduce a race and run passing + burst demos
npm run verify:pack # inspect the npm tarball contents without publishing
```

## Contributing & Security

- Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.
- Report bugs with the [issue template](.github/ISSUE_TEMPLATE/bug_report.md) using minimal synthetic fixtures—no secrets, customer data, or internal URLs.
- For vulnerability reporting and safe-testing rules, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © Arseni Vasetski
