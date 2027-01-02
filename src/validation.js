import { randomUUID } from 'node:crypto'
import { RetryContractError } from './errors.js'

export function assertAdapter(adapter) {
  if (
    !adapter ||
    typeof adapter !== 'object' ||
    typeof adapter.send !== 'function' ||
    typeof adapter.count !== 'function'
  ) {
    throw new TypeError('Provide send and count functions')
  }
}

export function normalizeOptions(options) {
  if (options === undefined) {
    return {
      concurrency: 2,
      keyFactory: () => randomUUID(),
      timeoutMs: undefined,
      cleanup: undefined,
      onEvent: undefined
    }
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Options must be an object')
  }
  const {
    concurrency = 2,
    keyFactory = () => randomUUID(),
    timeoutMs,
    cleanup,
    onEvent
  } = options

  if (!Number.isSafeInteger(concurrency) || concurrency < 2) {
    throw new TypeError('concurrency must be a safe integer >= 2')
  }
  if (typeof keyFactory !== 'function') {
    throw new TypeError('keyFactory must be a function')
  }
  if (timeoutMs !== undefined && (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0)) {
    throw new TypeError('timeoutMs must be a positive safe integer')
  }
  if (cleanup !== undefined && typeof cleanup !== 'function') {
    throw new TypeError('cleanup must be a function')
  }
  if (onEvent !== undefined && typeof onEvent !== 'function') {
    throw new TypeError('onEvent must be a function')
  }

  return { concurrency, keyFactory, timeoutMs, cleanup, onEvent }
}

export function generateKeys(keyFactory, count = 4) {
  const keys = []
  const seen = new Set()
  for (let i = 0; i < count; i++) {
    const key = keyFactory(i)
    if (typeof key !== 'string' || !key.trim()) {
      throw new RetryContractError('keyFactory must return a nonempty string', {
        code: 'INVALID_KEY',
        actual: key
      })
    }
    if (seen.has(key)) {
      throw new RetryContractError('keyFactory returned a duplicate idempotency key', {
        code: 'UNIQUE_KEY_COLLISION',
        key
      })
    }
    seen.add(key)
    keys.push(key)
  }
  return keys
}

export function assertValidId(id, scenario, key) {
  if (!((typeof id === 'string' && id.trim()) || Number.isSafeInteger(id))) {
    throw new RetryContractError('send must return a stable, nonempty string or safe integer ID', {
      code: 'INVALID_ID',
      scenario,
      key,
      actual: id
    })
  }
  return id
}

export function assertValidCount(n, scenario, key) {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RetryContractError('count must return a nonnegative integer', {
      code: 'INVALID_COUNT',
      scenario,
      key,
      actual: n
    })
  }
  return n
}

export async function withTimeout(fn, timeoutMs, { scenario, key, operation }) {
  if (timeoutMs === undefined) return await fn()

  let timer
  let timedOut = false
  const work = Promise.resolve().then(fn)
  // Avoid unhandled rejections if work fails after the timeout has already won.
  work.catch(() => {})

  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true
      reject(
        new RetryContractError(`${operation} timed out after ${timeoutMs}ms`, {
          code: 'TIMEOUT',
          scenario,
          key,
          expected: timeoutMs
        })
      )
    }, timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()
  })

  try {
    return await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
    if (timedOut) {
      // Nothing further to wait for; caller owns underlying request cancellation.
    }
  }
}
