import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from '../fixture.js'
import { checkRetries } from '../index.js'

test('one committed record per distinct operation', async () => {
  const f = fixture()
  const calls = []
  const result = await checkRetries({ ...f, send: key => { calls.push(key); return f.send(key) } })
  assert.equal(calls.length, 7)
  assert.equal(result.requests, calls.length)
  assert.equal(new Set(calls).size, 4)
  assert.equal(result.writes, 4)
})
test('concurrent requests race despite sequential deduplication', async () => {
  await assert.rejects(checkRetries(fixture({ racy: true })), /concurrent replay: expected 1 writes, saw 2/)
})
test('stable responses can hide duplicate writes', async () => {
  const rows = []
  await assert.rejects(checkRetries({
    send(key) { rows.push(key); return key },
    count: key => rows.filter(k => k === key).length
  }), /sequential replay: expected 1 writes, saw 2/)
})
test('lost response retry inserts another record', async () => {
  const rows = []
  let calls = 0
  await assert.rejects(checkRetries({
    send(key) {
      const existing = rows.find(row => row.key === key)
      if (++calls !== 4 && existing) return existing.id
      const id = rows.length + 1
      rows.push({ key, id })
      return id
    },
    count: key => rows.filter(row => row.key === key).length
  }), /discarded response: expected 1 writes, saw 2/)
})
test('different IDs on replay', async () => {
  const f = fixture()
  let n = 0
  await assert.rejects(checkRetries({ ...f, async send(key) { await f.send(key); return ++n } }), /IDs differ/)
})
test('different keys must yield distinct records', async () => {
  const f = fixture()
  await assert.rejects(checkRetries({ ...f, async send(key) { await f.send(key); return 1 } }), /shared a record/)
})
test('rejects invalid counts', async () => {
  await assert.rejects(checkRetries({ ...fixture(), count: () => undefined }), /nonnegative integer/)
})
test('missing ID cannot pass', async () => {
  await assert.rejects(checkRetries({ ...fixture(), send: () => null }), /stable/)
})
test('waits for both concurrent calls to finish before reporting an error', async () => {
  const f = fixture()
  let n = 0, finished = false
  await assert.rejects(checkRetries({ ...f, async send(key) {
    const call = ++n
    if (call === 5) throw Error('rejected')
    const result = await f.send(key)
    if (call === 6) finished = true
    return result
  }}), AggregateError)
  assert.ok(finished)
})

test('recovered response must preserve the original ID', async () => {
  const f = fixture()
  let calls = 0
  await assert.rejects(checkRetries({ ...f, async send(key) {
    const id = await f.send(key)
    return ++calls === 4 ? 'wrong-id' : id
  }}), /discarded response: returned IDs differ/)
})
test('rejects invalid adapters before any write', async () => {
  await assert.rejects(checkRetries({ send: () => 1 }), TypeError)
})
