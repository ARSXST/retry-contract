// An in-memory teaching example. It does not coordinate across processes.
export function fixture({
  racy = false,
  delayMs = 0,
  failOnceBeforeCommit = false,
  staleCountOnce = false
} = {}) {
  const rows = []
  const pending = new Map()
  let failedOnce = false
  let staledOnce = false

  async function insert(key) {
    const existing = rows.find(row => row.key === key)
    if (existing) return existing.id
    if (failOnceBeforeCommit && !failedOnce) {
      failedOnce = true
      throw new Error('transient error before commit')
    }
    if (delayMs > 0) {
      await new Promise(resolve => setTimeout(resolve, delayMs))
    } else {
      await new Promise(resolve => setImmediate(resolve))
    }
    const id = rows.length + 1
    rows.push({ key, id })
    return id
  }

  return {
    count(key) {
      const actual = rows.filter(row => row.key === key).length
      if (staleCountOnce && actual > 0 && !staledOnce) {
        staledOnce = true
        return 0
      }
      return actual
    },
    send(key) {
      if (racy) return insert(key)
      if (!pending.has(key)) {
        pending.set(
          key,
          insert(key).finally(() => pending.delete(key))
        )
      }
      return pending.get(key)
    }
  }
}
