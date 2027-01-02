/**
 * Structured error thrown when a retry contract check fails.
 */
export class RetryContractError extends Error {
  /**
   * @param {string} message
   * @param {{
   *   code: string,
   *   scenario?: string,
   *   key?: string,
   *   expected?: unknown,
   *   actual?: unknown,
   *   returnedIds?: unknown[],
   *   cause?: unknown
   * }} details
   */
  constructor(message, { code, scenario, key, expected, actual, returnedIds, cause } = {}) {
    super(message, cause !== undefined ? { cause } : undefined)
    this.name = 'RetryContractError'
    this.code = code
    if (scenario !== undefined) this.scenario = scenario
    if (key !== undefined) this.key = key
    if (expected !== undefined) this.expected = expected
    if (actual !== undefined) this.actual = actual
    if (returnedIds !== undefined) this.returnedIds = returnedIds
  }
}
