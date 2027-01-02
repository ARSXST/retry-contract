import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from '../fixture.js'
import { RetryContractError, checkRetries, runRetryContract } from '../index.js'

test('supports high concurrency bursts and counts exact request total', async () => {
  const f = fixture()
  const concurrency = 8
  const report = await runRetryContract(f, { concurrency })
  assert.equal(report.ok, true)
  assert.equal(report.concurrency, concurrency)
  assert.equal(report.requests, 2 + 2 + concurrency + 1)
  assert.equal(report.operations, 4)
  assert.equal(report.writes, 4)
})

test('detects a late duplicate write that only happens past concurrency 2', async () => {
  const rows = []
  let concurrentCalls = 0
  let totalCalls = 0
  const adapter = {
    async send(key) {
      const callNum = ++totalCalls
      if (callNum >= 5) {
        const n = ++concurrentCalls
        await new Promise(resolve => setImmediate(resolve))
        if (n === 5) {
          const id = rows.length + 1
          rows.push({ key, id })
          return id
        }
      }
      const existing = rows.find(r => r.key === key)
      if (existing) return existing.id
      const id = rows.length + 1
      rows.push({ key, id })
      return id
    },
    count: key => rows.filter(r => r.key === key).length
  }

  await assert.rejects(checkRetries(adapter, { concurrency: 6 }), err => {
    assert.ok(err instanceof RetryContractError)
    assert.equal(err.code, 'WRITE_COUNT_MISMATCH')
    assert.equal(err.scenario, 'concurrent_replay')
    assert.equal(err.actual, 2)
    return true
  })
})

test('waits for all burst requests to settle when one rejects', async () => {
  const f = fixture()
  let n = 0
  let settled = 0
  await assert.rejects(
    checkRetries(
      {
        ...f,
        async send(key) {
          const call = ++n
          if (call === 6) throw new Error('simulated upstream 503')
          if (call >= 5) await new Promise(resolve => setTimeout(resolve, 15))
          const id = await f.send(key)
          if (call >= 5) settled++
          return id
        }
      },
      { concurrency: 5 }
    ),
    err => {
      assert.ok(err instanceof AggregateError)
      assert.equal(err.errors.length, 1)
      assert.match(err.errors[0].message, /simulated upstream 503/)
      return true
    }
  )
  assert.equal(settled, 4)
})

test('cleanup runs with all generated keys on both success and failure', async () => {
  const seenSuccess = []
  await checkRetries(fixture(), {
    keyFactory: i => `ok_${i}`,
    cleanup: keys => { seenSuccess.push(...keys) }
  })
  assert.deepEqual(seenSuccess, ['ok_0', 'ok_1', 'ok_2', 'ok_3'])

  const seenFailure = []
  await assert.rejects(
    checkRetries(fixture({ racy: true }), {
      keyFactory: i => `fail_${i}`,
      cleanup: keys => { seenFailure.push(...keys) }
    }),
    /concurrent replay/
  )
  assert.deepEqual(seenFailure, ['fail_0', 'fail_1', 'fail_2', 'fail_3'])
})

test('preserves primary error while attaching cleanupError when both fail', async () => {
  const cleanupBoom = new Error('cleanup failed')
  await assert.rejects(
    checkRetries(fixture({ racy: true }), {
      cleanup: async () => { throw cleanupBoom }
    }),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'WRITE_COUNT_MISMATCH')
      assert.equal(err.cleanupError, cleanupBoom)
      return true
    }
  )

  const report = await runRetryContract(fixture(), {
    cleanup: async () => { throw cleanupBoom }
  })
  assert.equal(report.ok, false)
  assert.equal(report.error, undefined)
  assert.equal(report.cleanupError, cleanupBoom)
})

test('times out hung send or count calls without unhandled rejections', async () => {
  await assert.rejects(
    checkRetries(
      {
        send: () => new Promise(resolve => setTimeout(() => resolve('late-id'), 100)),
        count: () => 0
      },
      { timeoutMs: 20 }
    ),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'TIMEOUT')
      assert.equal(err.scenario, 'sequential_replay')
      return true
    }
  )

  await assert.rejects(
    checkRetries(
      {
        send: k => k,
        count: () => new Promise((_, reject) => setTimeout(() => reject(new Error('late error')), 80))
      },
      { timeoutMs: 20 }
    ),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'TIMEOUT')
      assert.equal(err.scenario, 'initial_state')
      return true
    }
  )
})

test('detects stale eventually consistent count reads', async () => {
  await assert.rejects(
    checkRetries(fixture({ staleCountOnce: true })),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'WRITE_COUNT_MISMATCH')
      assert.equal(err.expected, 1)
      assert.equal(err.actual, 0)
      return true
    }
  )
})

test('catches duplicate business rows even when a deduplication cache has one entry', async () => {
  const dedupCache = new Map()
  const orders = []
  await assert.rejects(
    checkRetries({
      async send(key) {
        if (!dedupCache.has(key)) {
          await new Promise(resolve => setImmediate(resolve))
          const id = orders.length + 1
          orders.push({ key, id })
          dedupCache.set(key, id)
        }
        return dedupCache.get(key)
      },
      count: key => orders.filter(order => order.key === key).length
    }),
    err => {
      assert.ok(err instanceof RetryContractError)
      assert.equal(err.code, 'WRITE_COUNT_MISMATCH')
      assert.equal(err.scenario, 'concurrent_replay')
      assert.equal(err.actual, 2)
      return true
    }
  )
})

test('transient failure before commit does not poison the idempotency key', async () => {
  const f = fixture({ failOnceBeforeCommit: true })
  await assert.rejects(f.send('transient-key'), /transient error before commit/)
  assert.equal(f.count('transient-key'), 0)
  const id = await f.send('transient-key')
  assert.equal(await f.send('transient-key'), id)
  assert.equal(f.count('transient-key'), 1)
})
