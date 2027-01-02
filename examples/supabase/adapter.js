import { createHash } from 'node:crypto'

/**
 * Build a retry-contract adapter for a Supabase JS v2 client.
 *
 * Pass an authenticated test user client for `client`.
 * Optionally pass a separate `verifierClient` so `count` and `cleanup` read
 * committed rows independently of the write path.
 * Never expose a secret/service_role key in browser code.
 */
export function createSupabaseAdapter({
  client,
  verifierClient = client,
  rpcName = 'create_note_idempotent',
  table = 'notes',
  keyColumn = 'idempotency_key',
  payload = { body: 'retry-contract synthetic probe' }
} = {}) {
  if (!client || typeof client.rpc !== 'function') {
    throw new TypeError('Provide a Supabase client with an rpc(name, args) function')
  }
  if (!verifierClient || typeof verifierClient.from !== 'function') {
    throw new TypeError('Provide a verifierClient with a from(table) function')
  }
  if (!payload || typeof payload !== 'object' || typeof payload.body !== 'string') {
    throw new TypeError('payload.body must be a string')
  }

  const payloadHash = createHash('sha256').update(JSON.stringify({ body: payload.body })).digest('hex')

  return {
    async send(key) {
      const { data, error } = await client.rpc(rpcName, {
        p_idempotency_key: key,
        p_body: payload.body,
        p_payload_sha256: payloadHash
      })
      if (error) {
        const message = error.message || String(error)
        throw new Error(`Supabase RPC ${rpcName} failed: ${message}`, { cause: error })
      }
      return data
    },

    async count(key) {
      const { count, error } = await verifierClient
        .from(table)
        .select('id', { count: 'exact', head: true })
        .eq(keyColumn, key)
      if (error) {
        const message = error.message || String(error)
        throw new Error(`Supabase count query failed: ${message}`, { cause: error })
      }
      if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error(`Supabase returned invalid count: ${String(count)}`)
      }
      return count
    },

    async cleanup(keys) {
      if (!Array.isArray(keys) || keys.length === 0) return
      const { error } = await verifierClient.from(table).delete().in(keyColumn, keys)
      if (error) {
        const message = error.message || String(error)
        throw new Error(`Supabase cleanup failed: ${message}`, { cause: error })
      }
    }
  }
}
