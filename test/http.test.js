import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RetryContractError, checkRetries } from '../index.js'
import { startDemoApi } from '../examples/http.js'

test('checks an HTTP API over a real loopback connection', async t => {
  const api = await startDemoApi()
  t.after(api.close)
  assert.deepEqual(await checkRetries(api), { requests: 7, operations: 4, writes: 4 })
})

test('checks an HTTP API under a concurrent burst', async t => {
  const api = await startDemoApi()
  t.after(api.close)
  assert.deepEqual(await checkRetries(api, { concurrency: 6, timeoutMs: 3000 }), {
    requests: 11,
    operations: 4,
    writes: 4
  })
})

test('reproduces duplicate writes over HTTP when the handler is racy', async t => {
  const api = await startDemoApi({ racy: true, delayMs: 25 })
  t.after(api.close)
  await assert.rejects(checkRetries(api, { concurrency: 4 }), err => {
    assert.ok(err instanceof RetryContractError)
    assert.equal(err.code, 'WRITE_COUNT_MISMATCH')
    assert.equal(err.scenario, 'concurrent_replay')
    assert.ok(err.actual >= 2, `Expected duplicate writes >= 2, saw ${err.actual}`)
    return true
  })
})
