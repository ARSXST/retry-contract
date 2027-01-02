import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkRetries } from '../index.js'
import { createSupabaseAdapter } from '../examples/supabase/adapter.js'

function createMockSupabaseClient({ failRpc = false } = {}) {
  const rows = new Map()
  let nextId = 1
  const rpcCalls = []

  return {
    rows,
    rpcCalls,
    async rpc(name, args) {
      rpcCalls.push({ name, args })
      if (failRpc) return { data: null, error: { message: 'permission denied' } }
      await new Promise(resolve => setImmediate(resolve))
      const key = args.p_idempotency_key
      if (!rows.has(key)) {
        rows.set(key, {
          id: nextId++,
          body: args.p_body,
          payload_sha256: args.p_payload_sha256
        })
      }
      return { data: rows.get(key).id, error: null }
    },
    from(table) {
      assert.equal(table, 'notes')
      return {
        select(columns, options) {
          assert.equal(columns, 'id')
          assert.deepEqual(options, { count: 'exact', head: true })
          return {
            async eq(column, value) {
              assert.equal(column, 'idempotency_key')
              return { count: rows.has(value) ? 1 : 0, error: null }
            }
          }
        },
        delete() {
          return {
            async in(column, keys) {
              assert.equal(column, 'idempotency_key')
              for (const key of keys) rows.delete(key)
              return { error: null }
            }
          }
        }
      }
    }
  }
}

test('Supabase adapter passes contract checks and cleans up generated keys', async () => {
  const client = createMockSupabaseClient()
  const adapter = createSupabaseAdapter({ client })
  const summary = await checkRetries(adapter, { concurrency: 5, cleanup: adapter.cleanup })
  assert.deepEqual(summary, { requests: 10, operations: 4, writes: 4 })
  assert.equal(client.rows.size, 0)
  assert.equal(client.rpcCalls[0].name, 'create_note_idempotent')
  assert.equal(typeof client.rpcCalls[0].args.p_payload_sha256, 'string')
})

test('Supabase adapter supports a separate verifierClient for independent counts', async () => {
  const shared = createMockSupabaseClient()
  let verifierUsed = 0
  const verifierClient = {
    from(table) {
      verifierUsed++
      return shared.from(table)
    }
  }
  const adapter = createSupabaseAdapter({ client: shared, verifierClient })
  await checkRetries(adapter, { cleanup: adapter.cleanup })
  assert.ok(verifierUsed >= 12)
})

test('Supabase adapter surfaces RPC errors and validates inputs', async () => {
  const client = createMockSupabaseClient({ failRpc: true })
  const adapter = createSupabaseAdapter({ client })
  await assert.rejects(adapter.send('k1'), /permission denied/)
  assert.throws(() => createSupabaseAdapter({ client: null }), TypeError)
  assert.throws(() => createSupabaseAdapter({ client, verifierClient: {} }), TypeError)
  assert.throws(() => createSupabaseAdapter({ client, payload: { body: null } }), TypeError)
})
