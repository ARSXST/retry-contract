// An in-memory teaching example. It does not coordinate across processes.
export function fixture({ racy = false } = {}) {
  const rows = []
  const pending = new Map()
  async function insert(key) {
    const existing = rows.find(row => row.key === key)
    if (existing) return existing.id
    await new Promise(resolve => setImmediate(resolve))
    const id = rows.length + 1
    rows.push({ key, id })
    return id
  }
  return {
    count: key => rows.filter(row => row.key === key).length,
    send(key) {
      if (racy) return insert(key)
      if (!pending.has(key))
        pending.set(key, insert(key).finally(() => pending.delete(key)))
      return pending.get(key)
    }
  }
}
