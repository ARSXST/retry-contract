export type RecordId = string | number
export type Awaitable<T> = T | PromiseLike<T>

export type RetryScenarioName =
  | 'initial_state'
  | 'sequential_replay'
  | 'discarded_response'
  | 'concurrent_replay'
  | 'independent_keys'

export type RetryContractErrorCode =
  | 'INVALID_KEY'
  | 'UNIQUE_KEY_COLLISION'
  | 'INVALID_ID'
  | 'INVALID_COUNT'
  | 'WRITE_COUNT_MISMATCH'
  | 'ID_MISMATCH'
  | 'SHARED_RECORD_ID'
  | 'TIMEOUT'

export interface RetryAdapter {
  /** Create one record with a fixed payload and key, returning its stable ID after commit. */
  send(key: string): Awaitable<RecordId>
  /** Count committed business records for this key using a consistent read. */
  count(key: string): Awaitable<number>
}

export type RetryEvent =
  | { type: 'scenario_start'; name: RetryScenarioName; key?: string; concurrency?: number }
  | ({ type: 'scenario' } & RetryScenarioResult)

export interface RetryContractOptions {
  /** Number of concurrent calls sent in the race scenario. Must be a safe integer >= 2. Default: 2. */
  concurrency?: number
  /** Custom generator for idempotency keys. Must return distinct nonempty strings. Default: crypto.randomUUID. */
  keyFactory?: (index: number) => string
  /** Optional per-call timeout in milliseconds. Does not abort underlying I/O automatically. */
  timeoutMs?: number
  /** Optional cleanup hook invoked in a finally block with all generated keys. */
  cleanup?: (keys: string[]) => Awaitable<void>
  /** Optional observer callback for scenario lifecycle events. */
  onEvent?: (event: RetryEvent) => void
}

export interface RetrySummary {
  requests: number
  operations: number
  writes: number
}

export type RetryReport = RetrySummary

export interface RetryScenarioResult {
  name: RetryScenarioName
  ok: boolean
  requests?: number
  writes?: number
  key?: string
  keys?: string[]
  id?: RecordId
  error?: unknown
}

export interface RetryContractReport extends RetrySummary {
  ok: boolean
  concurrency: number
  durationMs: number
  keys: string[]
  scenarios: RetryScenarioResult[]
  error?: unknown
  cleanupError?: unknown
}

export declare class RetryContractError extends Error {
  readonly code: RetryContractErrorCode
  readonly scenario?: RetryScenarioName | 'cleanup'
  readonly key?: string
  readonly expected?: unknown
  readonly actual?: unknown
  readonly returnedIds?: unknown[]
  cleanupError?: unknown

  constructor(
    message: string,
    details?: {
      code: RetryContractErrorCode
      scenario?: RetryScenarioName | 'cleanup'
      key?: string
      expected?: unknown
      actual?: unknown
      returnedIds?: unknown[]
      cause?: unknown
    }
  )
}

/**
 * Run all retry contract scenarios against a disposable test fixture and return a structured report.
 * Contract violations are captured in report.error rather than thrown.
 * Invalid adapters or options still throw TypeError.
 */
export function runRetryContract(
  adapter: RetryAdapter,
  options?: RetryContractOptions
): Promise<RetryContractReport>

/**
 * Run retry contract scenarios against a disposable test fixture and throw on any contract violation.
 * Default run (concurrency: 2) makes 7 calls to send. The caller owns cleanup unless options.cleanup is set.
 */
export function checkRetries(
  adapter: RetryAdapter,
  options?: RetryContractOptions
): Promise<RetrySummary>
