import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkRetries } from '../index.js'
import { createPostgresAdapter } from '../examples/postgres/adapter.js'

/**
 * In-memory mock matching node-postgres (`pg`) behaviors relevant to idempotency:
 * - BIGINT (`int8`) IDs and COUNT(*) values returned as strings
 * - atomic ON CONFLICT (key) DO NOTHING handling across concurrent calls
 * - separate snapshot for follow-up SELECT
 */
function createMockPgPool() {
  const rows = new Map()
  let nextId = 1n
  const calls = []

  return {
    rows,
    calls,
    async query(sql, values = []) {
      calls.push({ sql, values })
      if (sql.startsWith('INSERT INTO')) {
        await new Promise(resolve => setImmediate(resolve))
        const [key, body, payloadHash] = values
        if (rows.has(key)) return { rows: [] }
        const id = String(nextId++)
        rows.set(key, { id, body, payload_sha256: payloadHash })
        return { rows: [{ id }] }
      }
      if (sql.startsWith('SELECT "id" AS id')) {
        const [key] = values
        const row = rows.get(key)
        return { rows: row ? [{ id: row.id, payload_sha256: row.payload_sha256 }] : [] }
      }
      if (sql.startsWith('SELECT count(*) AS n')) {
        const [key] = values
        return { rows: [{ n: rows.has(key) ? '1' : '0' }] }
      }
      if (sql.startsWith('DELETE FROM')) {
        const [keys] = values
        for (const key of keys) rows.delete(key)
        return { rows: [] }
      }
      throw new Error(`Unexpected SQL in mock pool: ${sql}`)
    }
  }
}

test('PostgreSQL adapter passes contract checks with int8 string IDs and cleanup', async () => {
  const pool = createMockPgPool()
  const adapter = createPostgresAdapter({ pool, table: 'public.notes' })
  const summary = await checkRetries(adapter, { concurrency: 6, cleanup: adapter.cleanup })
  assert.deepEqual(summary, { requests: 11, operations: 4, writes: 4 })
  assert.equal(pool.rows.size, 0)
  assert.ok(pool.calls.some(c => c.sql.includes('ON CONFLICT ("idempotency_key") DO NOTHING')))
})

test('PostgreSQL adapter rejects reusing a key with a different payload hash', async () => {
  const pool = createMockPgPool()
  const firstAdapter = createPostgresAdapter({ pool, payload: { body: 'order A' } })
  const secondAdapter = createPostgresAdapter({ pool, payload: { body: 'order B' } })
  await firstAdapter.send('shared-key')
  await assert.rejects(secondAdapter.send('shared-key'), err => {
    assert.equal(err.code, 'IDEMPOTENCY_CONFLICT')
    assert.match(err.message, /different payload/)
    return true
  })
})

test('PostgreSQL adapter rejects unsafe SQL identifiers and invalid pools', () => {
  const pool = createMockPgPool()
  assert.throws(() => createPostgresAdapter({ pool: null }), TypeError)
  assert.throws(() => createPostgresAdapter({ pool, table: 'notes; DROP TABLE users;--' }), TypeError)
  assert.throws(() => createPostgresAdapter({ pool, keyColumn: 'id" OR 1=1--' }), TypeError)
  assert.throws(() => createPostgresAdapter({ pool, payload: { body: 123 } }), TypeError)
})
