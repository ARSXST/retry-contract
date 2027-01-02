import { performance } from 'node:perf_hooks'
import { isDeepStrictEqual } from 'node:util'
import { RetryContractError } from './errors.js'
import {
  assertAdapter,
  assertValidCount,
  assertValidId,
  generateKeys,
  normalizeOptions,
  withTimeout
} from './validation.js'

const OPERATIONS = 4

async function executeContract(adapter, options) {
  const { send, count } = adapter
  const { concurrency, keyFactory, timeoutMs, cleanup, onEvent } = options

  const keys = generateKeys(keyFactory, OPERATIONS)
  const [replay, lost, race, control] = keys
  const scenarios = []
  const startedAt = performance.now()
  let requests = 0
  let currentScenario = 'initial_state'

  const emit = event => {
    if (onEvent) onEvent(event)
  }

  const recordScenario = entry => {
    scenarios.push(entry)
    emit({ type: 'scenario', ...entry })
  }

  const readCount = async (scenario, key) => {
    const n = await withTimeout(() => count(key), timeoutMs, {
      scenario,
      key,
      operation: 'count'
    })
    return assertValidCount(n, scenario, key)
  }

  const verify = async (label, scenario, key, expected = 1) => {
    const n = await readCount(scenario, key)
    if (n !== expected) {
      throw new RetryContractError(`${label}: expected ${expected} writes, saw ${n}`, {
        code: 'WRITE_COUNT_MISMATCH',
        scenario,
        key,
        expected,
        actual: n
      })
    }
  }

  const write = async (scenario, key) => {
    requests++
    const id = await withTimeout(() => send(key), timeoutMs, {
      scenario,
      key,
      operation: 'send'
    })
    return assertValidId(id, scenario, key)
  }

  const assertSameId = (label, scenario, key, expected, actual) => {
    if (!isDeepStrictEqual(expected, actual)) {
      throw new RetryContractError(`${label}: returned IDs differ`, {
        code: 'ID_MISMATCH',
        scenario,
        key,
        expected,
        actual
      })
    }
  }

  let primaryError
  let cleanupError
  let first
  let recovered
  let raceId
  let distinct

  try {
    currentScenario = 'initial_state'
    emit({ type: 'scenario_start', name: currentScenario })
    for (const key of keys) await verify('initial state', currentScenario, key, 0)
    recordScenario({ name: currentScenario, ok: true, requests: 0, keys: [...keys] })

    currentScenario = 'sequential_replay'
    emit({ type: 'scenario_start', name: currentScenario, key: replay })
    first = await write(currentScenario, replay)
    await verify('first request', currentScenario, replay)
    const replayed = await write(currentScenario, replay)
    await verify('sequential replay', currentScenario, replay)
    assertSameId('sequential replay', currentScenario, replay, first, replayed)
    recordScenario({ name: currentScenario, ok: true, requests: 2, writes: 1, key: replay, id: first })

    currentScenario = 'discarded_response'
    emit({ type: 'scenario_start', name: currentScenario, key: lost })
    const discarded = await write(currentScenario, lost) // The harness retains the ID for verification.
    await verify('before retry', currentScenario, lost)
    recovered = await write(currentScenario, lost)
    await verify('discarded response', currentScenario, lost)
    assertSameId('discarded response', currentScenario, lost, discarded, recovered)
    recordScenario({ name: currentScenario, ok: true, requests: 2, writes: 1, key: lost, id: recovered })

    currentScenario = 'concurrent_replay'
    emit({ type: 'scenario_start', name: currentScenario, key: race, concurrency })
    const results = await Promise.allSettled(
      Array.from({ length: concurrency }, () => write(currentScenario, race))
    )
    const errors = results.filter(r => r.status === 'rejected').map(r => r.reason)
    if (errors.length) {
      throw new AggregateError(errors, 'concurrent send failed')
    }
    await verify('concurrent replay', currentScenario, race)
    raceId = results[0].value
    for (let i = 1; i < results.length; i++) {
      assertSameId('concurrent replay', currentScenario, race, raceId, results[i].value)
    }
    recordScenario({
      name: currentScenario,
      ok: true,
      requests: concurrency,
      writes: 1,
      key: race,
      id: raceId
    })

    currentScenario = 'independent_keys'
    emit({ type: 'scenario_start', name: currentScenario, key: control })
    distinct = await write(currentScenario, control)
    for (const key of keys) await verify('independent keys', currentScenario, key)
    const allIds = [first, recovered, raceId, distinct]
    if (new Set(allIds).size !== OPERATIONS) {
      throw new RetryContractError('independent keys: different operations shared a record ID', {
        code: 'SHARED_RECORD_ID',
        scenario: currentScenario,
        expected: OPERATIONS,
        actual: new Set(allIds).size,
        returnedIds: allIds
      })
    }
    recordScenario({ name: currentScenario, ok: true, requests: 1, writes: 1, key: control, id: distinct })
  } catch (error) {
    primaryError = error
    recordScenario({ name: currentScenario, ok: false, error })
  } finally {
    if (cleanup) {
      try {
        await withTimeout(() => cleanup([...keys]), timeoutMs, {
          scenario: 'cleanup',
          operation: 'cleanup'
        })
      } catch (err) {
        cleanupError = err
      }
    }
  }

  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100
  const result = {
    ok: !primaryError && !cleanupError,
    requests,
    operations: OPERATIONS,
    writes: primaryError ? scenarios.filter(s => s.ok && s.writes).reduce((sum, s) => sum + s.writes, 0) : OPERATIONS,
    concurrency,
    durationMs,
    keys,
    scenarios,
    ...(primaryError ? { error: primaryError } : {}),
    ...(cleanupError ? { cleanupError } : {})
  }

  return result
}

/**
 * Run all retry contract scenarios and return a structured report without
 * throwing on contract violations. Invalid adapters or options still throw TypeError.
 */
export async function runRetryContract(adapter, options) {
  assertAdapter(adapter)
  const normalized = normalizeOptions(options)
  return executeContract(adapter, normalized)
}

/**
 * send(key) writes one fixed payload and returns the stable record ID.
 * count(key) reads the number of committed side effects for that key.
 * Use only isolated, disposable fixtures.
 * Default run (concurrency: 2) makes 7 calls to send.
 */
export async function checkRetries(adapter, options) {
  const report = await runRetryContract(adapter, options)
  if (report.error) {
    if (report.cleanupError && report.error instanceof Error && Object.isExtensible(report.error)) {
      report.error.cleanupError = report.cleanupError
    }
    throw report.error
  }
  if (report.cleanupError) throw report.cleanupError
  return {
    requests: report.requests,
    operations: report.operations,
    writes: report.writes
  }
}
