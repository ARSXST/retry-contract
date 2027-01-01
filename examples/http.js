import { createServer } from 'node:http'
import { once } from 'node:events'
import { fixture } from '../fixture.js'

/**
 * Start an isolated loopback demo API. The returned adapter exercises the HTTP
 * requests while count reads the synthetic store directly.
 */
export async function startDemoApi(options) {
  const store = fixture(options)
  const server = createServer(async (req, res) => {
    const key = req.headers['idempotency-key']
    if (req.method !== 'POST' || req.url !== '/notes' || typeof key !== 'string' || !key) {
      res.writeHead(400).end()
      return
    }
    req.resume()
    try {
      const id = await store.send(key)
      res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ id }))
    } catch {
      res.writeHead(500).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    async send(key) {
      const response = await fetch('http://127.0.0.1:' + server.address().port + '/notes', {
        method: 'POST',
        headers: { 'idempotency-key': key },
        signal: AbortSignal.timeout(5000)
      })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      return (await response.json()).id
    },
    count: store.count,
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
}
