# Retry Contract

Can two retries create two orders even when both responses look correct?
This small Node.js test helper checks the **stored effects** and the returned IDs for a create operation. It runs locally with no dependencies.

**Status:** initial version, with no external adoption claimed.

MIT-licensed. Requires Node.js 24 or later (ES modules).

## Reproduce a race

With Node.js 24, run these commands from the project directory.

    node demo.js
    node --test

Expected demo output

    Bug reproduced | concurrent replay: expected 1 writes, saw 2
    Coalesced requests | { requests: 7, operations: 4, writes: 4 }

The first fixture reads before writing. Two callers both see an empty result before either inserts. The second fixture shares the in-flight promise for a key within one process. See [fixture.js](fixture.js) for the difference.

## Test your adapter

Clone the repository and import index.js from an ES module, or install a local checkout with `npm install --save-dev /path/to/retry-contract` and import `checkRetries` from `retry-contract`. TypeScript declarations are included. The project is not published to npm. Use a disposable database with no external notifications or real payments. The helper issues writes. The caller owns cleanup and timeouts.

~~~js
import { checkRetries } from './index.js'
import { fixture } from './fixture.js'

const { send, count } = fixture()
console.log(await checkRetries({ send, count }))
~~~

Replace the fixture with two functions. See the [complete in-memory SQLite test](test/sqlite.test.js) for a working database adapter.

- **send(key)** creates one record with a fixed payload and the supplied idempotency key. Return a stable string or integer record ID after commit. Throw on errors.
- **count(key)** independently reads how many records were committed for that key. Read from a consistent source. Counting entries in a deduplication cache can miss duplicate business records.

| Scenario | Requests | Expected records |
| --- | ---: | ---: |
| Repeat after success | 2 | 1 |
| Discard first response and retry | 2 | 1 |
| Start two calls together | 2 | 1 |
| Same payload with a new key | 1 | 1 |

Every scenario gets a fresh UUID. The four resulting IDs must be distinct. Each replay scenario also compares both returned IDs. The discarded response is retained privately by the test harness so it can verify the recovered ID.

## Limits

This tests APIs that return stable IDs on replay. A conflict response or an eventually consistent read needs a different contract. Discarding a response models a client that missed a successful result. It does not interrupt the connection. Starting two promises cannot guarantee server-side overlap. The SQLite example uses synchronous statements on a single connection, so use the asynchronous fixture for the race demonstration. Passing a run does not prove exactly-once execution across failures.

## HTTP example

The [loopback API](examples/http.js) is exercised by [an integration test](test/http.test.js). It uses temporary in-memory data and an independently readable store.

## Contributing

A useful issue includes your Node version, a minimal synthetic fixture, expected behavior and observed counts. Remove tokens, customer data and internal URLs. For a change, include a regression test that fails before the fix and run `node --test`. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE).
