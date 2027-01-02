import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from '../fixture.js'
import { RetryContractError, checkRetries, runRetryContract } from '../index.js'

test('one committed record per distinct operation', async () => {
  const f = fixture()
  const calls = []
  const result = await checkRetries({ ...f, send: key => { calls.push(key); return f.send(key) } })
  assert.equal(calls.length, 7)
  assert.deepEqual(result, { requests: 7, operations: 4, writes: 4 })
  assert.equal(new Set(calls).size, 4)
})

test('concurrent requests race despite sequential deduplication', async () => {
  await assert.rejects(checkRetries(fixture({ racy: true })), err => {
    assert.ok(err instanceof RetryContractError)
    assert.equal(err.code, 'WRITE_COUNT_MISMATCH')
    assert.equal(err.scenario, 'concurrent_replay')
    assert.equal(err.expected, 1)
    assert.equal(err.actual, 2)
    assert.match(err.message, /concurrent replay: expected 1 writes, saw 2/)
    return true
  })
})

test('stable responses can hide duplicate writes', async () => {
  const rows = []
  await assert.rejects(checkRetries({
    send(key) { rows.push(key); return key },
    count: key => rows.filter(k => k === key).length
  }), err => {
    assert.ok(err instanceof RetryContractError)
    assert.equal(err.code, 'WRITE_COUNT_MISMATCH')
    assert.match(err.message, /sequential replay: expected 1 writes, saw 2/)
    return true
  })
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
  await assert.rejects(
    checkRetries({ ...f, async send(key) { await f.send(key); return ++n } }),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'ID_MISMATCH')
      assert.match(err.message, /IDs differ/)
      return true
    }
  )
})

test('ID type drift between number and string fails replay check', async () => {
  const f = fixture()
  let calls = 0
  await assert.rejects(
    checkRetries({
      ...f,
      async send(key) {
        const id = await f.send(key)
        return ++calls === 2 ? String(id) : id
      }
    }),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'ID_MISMATCH')
      assert.equal(err.expected, 1)
      assert.equal(err.actual, '1')
      return true
    }
  )
})

test('different keys must yield distinct records', async () => {
  const f = fixture()
  await assert.rejects(
    checkRetries({ ...f, async send(key) { await f.send(key); return 1 } }),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'SHARED_RECORD_ID')
      assert.equal(err.returnedIds.length, 4)
      assert.match(err.message, /shared a record/)
      return true
    }
  )
})

test('rejects invalid counts', async () => {
  await assert.rejects(
    checkRetries({ ...fixture(), count: () => undefined }),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'INVALID_COUNT')
      assert.match(err.message, /nonnegative integer/)
      return true
    }
  )
})

test('rejects dirty initial state before issuing writes', async () => {
  let sent = 0
  await assert.rejects(
    checkRetries({
      send(key) { sent++; return key },
      count: () => 1
    }),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'WRITE_COUNT_MISMATCH')
      assert.equal(err.scenario, 'initial_state')
      assert.equal(err.expected, 0)
      assert.equal(err.actual, 1)
      return true
    }
  )
  assert.equal(sent, 0)
})

test('missing or blank ID cannot pass', async () => {
  await assert.rejects(checkRetries({ ...fixture(), send: () => null }), /stable/)
  await assert.rejects(checkRetries({ ...fixture(), send: () => '   ' }), /stable/)
  await assert.rejects(checkRetries({ ...fixture(), send: () => 1.5 }), /stable/)
})

test('zero is accepted as a valid safe integer record ID', async () => {
  const rows = new Map()
  let nextId = 0
  const result = await checkRetries({
    send(key) {
      if (!rows.has(key)) rows.set(key, nextId++)
      return rows.get(key)
    },
    count: key => (rows.has(key) ? 1 : 0)
  })
  assert.deepEqual(result, { requests: 7, operations: 4, writes: 4 })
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

test('rejects invalid adapters and options before any write', async () => {
  await assert.rejects(checkRetries({ send: () => 1 }), TypeError)
  await assert.rejects(checkRetries(null), TypeError)
  await assert.rejects(checkRetries(fixture(), { concurrency: 1 }), TypeError)
  await assert.rejects(checkRetries(fixture(), { concurrency: 2.5 }), TypeError)
  await assert.rejects(checkRetries(fixture(), { timeoutMs: 0 }), TypeError)
  await assert.rejects(checkRetries(fixture(), { keyFactory: 'nope' }), TypeError)
  await assert.rejects(checkRetries(fixture(), { cleanup: 42 }), TypeError)
  await assert.rejects(checkRetries(fixture(), { onEvent: {} }), TypeError)
  await assert.rejects(checkRetries(fixture(), []), TypeError)
})

test('custom keyFactory validates nonempty and unique keys before writes', async () => {
  let sent = 0
  await assert.rejects(
    checkRetries(
      { send: k => { sent++; return k }, count: () => 0 },
      { keyFactory: () => 'same-key' }
    ),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'UNIQUE_KEY_COLLISION')
      return true
    }
  )
  await assert.rejects(
    checkRetries(
      { send: k => { sent++; return k }, count: () => 0 },
      { keyFactory: () => '   ' }
    ),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'INVALID_KEY')
      return true
    }
  )
  assert.equal(sent, 0)
})

test('runRetryContract returns structured report on success and failure', async () => {
  const events = []
  const okReport = await runRetryContract(fixture(), {
    keyFactory: i => `rc_test_${i}`,
    onEvent: e => events.push(e)
  })
  assert.equal(okReport.ok, true)
  assert.equal(okReport.requests, 7)
  assert.equal(okReport.operations, 4)
  assert.equal(okReport.writes, 4)
  assert.equal(okReport.concurrency, 2)
  assert.deepEqual(okReport.keys, ['rc_test_0', 'rc_test_1', 'rc_test_2', 'rc_test_3'])
  assert.equal(okReport.scenarios.length, 5)
  assert.equal(okReport.error, undefined)
  assert.ok(okReport.durationMs >= 0)
  assert.ok(events.some(e => e.type === 'scenario_start' && e.name === 'concurrent_replay'))
  assert.ok(events.some(e => e.type === 'scenario' && e.name === 'independent_keys' && e.ok))

  const failReport = await runRetryContract(fixture({ racy: true }))
  assert.equal(failReport.ok, false)
  assert.ok(failReport.error instanceof RetryContractError)
  assert.equal(failReport.error.code, 'WRITE_COUNT_MISMATCH')
  assert.equal(failReport.writes, 2)
  assert.equal(failReport.scenarios.at(-1).name, 'concurrent_replay')
  assert.equal(failReport.scenarios.at(-1).ok, false)
})
