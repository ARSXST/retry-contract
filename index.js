import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

/**
 * send(key) writes one fixed payload and returns the stable record ID.
 * count(key) reads the number of committed side effects for that key.
 * Use only isolated, disposable fixtures. A complete run makes 7 calls to send.
 */
export async function checkRetries({ send, count }) {
  if (typeof send !== 'function' || typeof count !== 'function')
    throw new TypeError('Provide send and count functions')
  const keys = Array.from({ length: 4 }, () => randomUUID())
  const [replay, lost, race, control] = keys
  const verify = async (label, key, expected = 1) => {
    const n = await count(key)
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('count must return a nonnegative integer')
    if (n !== expected) throw new Error(label + ': expected ' + expected + ' writes, saw ' + n)
  }
  let requests = 0
  async function write(key) {
    requests++
    const id = await send(key)
    if (!((typeof id === 'string' && id.trim()) || Number.isSafeInteger(id)))
      throw new Error('send must return a stable, nonempty string or safe integer ID')
    return id
  }
  function same(label, a, b) {
    if (!isDeepStrictEqual(a, b)) throw new Error(label + ': returned IDs differ')
  }
  for (const key of keys) await verify('initial state', key, 0)
  const first = await write(replay)
  await verify('first request', replay)
  same('sequential replay', first, await write(replay))
  await verify('sequential replay', replay)

  const discarded = await write(lost) // The harness retains the ID for verification.
  await verify('before retry', lost)
  const recovered = await write(lost)
  await verify('discarded response', lost)
  same('discarded response', discarded, recovered)

  const results = await Promise.allSettled([write(race), write(race)])
  const errors = results.filter(r => r.status === 'rejected').map(r => r.reason)
  if (errors.length) throw new AggregateError(errors, 'concurrent send failed')
  await verify('concurrent replay', race)
  same('concurrent replay', results[0].value, results[1].value)

  const distinct = await write(control)
  for (const key of keys) await verify('independent keys', key)
  if (new Set([first, recovered, results[0].value, distinct]).size !== 4)
    throw new Error('independent keys: different operations shared a record ID')
  return { requests, operations: 4, writes: 4 }
}
