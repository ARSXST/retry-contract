import { createHash } from 'node:crypto'

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/
const TABLE_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)?$/

function quoteIdentifier(name, label) {
  if (typeof name !== 'string' || !IDENTIFIER_PATTERN.test(name)) {
    throw new TypeError(`Invalid PostgreSQL ${label} identifier`)
  }
  return `"${name}"`
}

function quoteTable(name) {
  if (typeof name !== 'string' || !TABLE_PATTERN.test(name)) {
    throw new TypeError('Invalid PostgreSQL table identifier')
  }
  return name.split('.').map(part => `"${part}"`).join('.')
}

/**
 * Normalize a row ID returned by node-postgres (`pg`).
 * `BIGINT` (`int8`) columns arrive as strings by default in `pg`.
 */
function normalizePgId(rawId) {
  if (typeof rawId === 'string' && rawId.trim().length > 0) return rawId
  if (Number.isSafeInteger(rawId)) return rawId
  throw new Error('PostgreSQL adapter received an invalid record ID')
}

/**
 * Build a retry-contract adapter for any `pg`-compatible pool exposing `query(sql, values)`.
 *
 * Uses two separate statements under READ COMMITTED:
 *   1. INSERT ... ON CONFLICT DO NOTHING RETURNING id
 *   2. SELECT id, payload_sha256 WHERE idempotency_key = $1 (only if conflict occurred)
 *
 * Keeping the fallback SELECT as a separate statement avoids the classic single-CTE
 * READ COMMITTED race where the SELECT snapshot can miss a concurrently committed row.
 */
export function createPostgresAdapter({
  pool,
  table = 'public.notes',
  idColumn = 'id',
  keyColumn = 'idempotency_key',
  bodyColumn = 'body',
  payloadHashColumn = 'payload_sha256',
  payload = { body: 'retry-contract synthetic probe' }
} = {}) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('Provide a pg-compatible pool with a query(sql, values) function')
  }
  if (!payload || typeof payload !== 'object' || typeof payload.body !== 'string') {
    throw new TypeError('payload.body must be a string')
  }

  const qTable = quoteTable(table)
  const qId = quoteIdentifier(idColumn, 'idColumn')
  const qKey = quoteIdentifier(keyColumn, 'keyColumn')
  const qBody = quoteIdentifier(bodyColumn, 'bodyColumn')
  const qHash = quoteIdentifier(payloadHashColumn, 'payloadHashColumn')

  const payloadHash = createHash('sha256').update(JSON.stringify({ body: payload.body })).digest('hex')

  const insertSql =
    `INSERT INTO ${qTable} (${qKey}, ${qBody}, ${qHash}) ` +
    `VALUES ($1, $2, $3) ` +
    `ON CONFLICT (${qKey}) DO NOTHING ` +
    `RETURNING ${qId} AS id`

  const lookupSql =
    `SELECT ${qId} AS id, ${qHash} AS payload_sha256 ` +
    `FROM ${qTable} ` +
    `WHERE ${qKey} = $1`

  const countSql =
    `SELECT count(*) AS n ` +
    `FROM ${qTable} ` +
    `WHERE ${qKey} = $1`

  const cleanupSql =
    `DELETE FROM ${qTable} ` +
    `WHERE ${qKey} = ANY($1::text[])`

  return {
    async send(key) {
      const inserted = await pool.query(insertSql, [key, payload.body, payloadHash])
      if (inserted.rows.length > 0) {
        return normalizePgId(inserted.rows[0].id)
      }

      const existing = await pool.query(lookupSql, [key])
      if (existing.rows.length === 0) {
        throw new Error('Conflict occurred on insert, but no committed row was found on replay')
      }
      if (existing.rows[0].payload_sha256 !== payloadHash) {
        const conflict = new Error('Idempotency key was already used with a different payload')
        conflict.code = 'IDEMPOTENCY_CONFLICT'
        throw conflict
      }
      return normalizePgId(existing.rows[0].id)
    },

    async count(key) {
      const result = await pool.query(countSql, [key])
      const raw = result.rows[0]?.n
      const n = typeof raw === 'string' ? Number(raw) : raw
      if (!Number.isSafeInteger(n) || n < 0) {
        throw new Error(`Invalid count returned from PostgreSQL: ${String(raw)}`)
      }
      return n
    },

    async cleanup(keys) {
      if (!Array.isArray(keys) || keys.length === 0) return
      await pool.query(cleanupSql, [keys])
    }
  }
}
