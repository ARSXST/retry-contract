# Changelog

All notable changes to this project will be documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [0.2.2] - 2027-01-02

### Added
- `.github/workflows/publish.yml` configured for npm OIDC Trusted Publishing (`id-token: write`, `--provenance`, zero long-lived `NPM_TOKEN` secrets).

### Changed
- Removed `"private": true` from `package.json` in preparation for the initial `retry-contract` npm publication under public access.

## [0.2.1] - 2027-01-02

### Changed
- Upgraded GitHub Actions workflow to `actions/checkout@v7` and `actions/setup-node@v7` for native Node.js 24 runner execution (removes Node 20 deprecation warnings).
- Added custom SVG visual header (`assets/banner.svg`) and scenario overview graphic (`assets/flow.svg`) to `README.md`.
- Updated GitHub install snippet in `README.md` to reference `v0.2.1`.

## [0.2.0] - 2027-01-02

### Added
- Structured `RetryContractError` with machine-readable `code`, `scenario`, `key`, `expected`, `actual`, and `returnedIds` fields.
- `runRetryContract(adapter, options?)` returning a detailed report (`ok`, `requests`, `operations`, `writes`, `concurrency`, `durationMs`, `keys`, `scenarios`, `error`, `cleanupError`).
- Backwards-compatible `options` for `checkRetries` and `runRetryContract`: `concurrency` (burst testing >= 2), `keyFactory` (with nonempty and collision validation), `timeoutMs`, `cleanup` (always invoked in `finally`), and `onEvent`.
- PostgreSQL integration example (`examples/postgres/`) with `READ COMMITTED`-safe two-step upsert/lookup, `payload_sha256` conflict check, SQL identifier validation, and `int8` string handling.
- Supabase integration example (`examples/supabase/`) with RLS policies (`TO authenticated` + `(select auth.uid()) = user_id`), `SECURITY INVOKER` RPC, least-privilege grants, and verifier client support.
- Adapter guide (`docs/adapters.md`), feature request issue template, and pull request template.
- Expanded test suite covering burst concurrency, late races, partial failures, cleanup handling, timeouts, stale reads, deduplication-cache bugs, transient pre-commit failures, HTTP racy/burst cases, SQLite cleanup/missing-constraint cases, PostgreSQL/Supabase mocks, and public API export checks.
- npm package metadata (`author`, `homepage`, `bugs`, `publishConfig`, `sideEffects`, `verify:pack` script) ready for approval before publishing.

### Changed
- Modularized implementation into `src/errors.js`, `src/validation.js`, and `src/runner.js` while keeping `index.js` as the clean entrypoint and keeping zero dependencies.
- Updated `demo.js`, `fixture.js`, `index.d.ts`, and `README.md` with badges, clearer installation steps, and real-world guidance.
- Enforced LF line endings via `.gitattributes`.

## [0.1.0] - 2027-01-01

Initial version prepared for release.

- Contract checks for sequential replay, discarded responses, concurrent replay, and independent keys.
- In-memory teaching fixture and SQLite integration test.
- HTTP loopback integration example, TypeScript declarations, and dependency-free tests.
- MIT license and CI for Node.js 24 on Linux, Windows, and macOS.
