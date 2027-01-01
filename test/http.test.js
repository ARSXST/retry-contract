import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkRetries } from '../index.js'
import { startDemoApi } from '../examples/http.js'

test('checks an HTTP API over a real loopback connection', async t => {
  const api = await startDemoApi()
  t.after(api.close)
  assert.deepEqual(await checkRetries(api), { requests: 7, operations: 4, writes: 4 })
})
