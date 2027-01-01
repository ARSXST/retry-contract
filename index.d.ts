export type RecordId = string | number
export type Awaitable<T> = T | PromiseLike<T>

export interface RetryAdapter {
  /** Create one record with a fixed payload and key, returning its stable ID after commit. */
  send(key: string): Awaitable<RecordId>
  /** Count committed business records for this key using a consistent read. */
  count(key: string): Awaitable<number>
}
export interface RetryReport {
  requests: number
  operations: number
  writes: number
}
/** Run seven requests against a disposable test fixture. The caller owns cleanup and timeouts. */
export function checkRetries(adapter: RetryAdapter): Promise<RetryReport>
