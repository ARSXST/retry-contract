import assert from 'node:assert/strict'
import { checkRetries, runRetryContract } from './index.js'
import { fixture } from './fixture.js'

await assert.rejects(checkRetries(fixture({ racy: true })), error => {
  if (!error.message.includes('concurrent replay: expected 1 writes, saw 2')) return false
  console.log('Bug reproduced | ' + error.message)
  return true
})

console.log('Coalesced requests |', await checkRetries(fixture()))

const burstReport = await runRetryContract(fixture(), { concurrency: 5 })
console.log(
  `Concurrent burst (${burstReport.concurrency}x) | ok=${burstReport.ok} requests=${burstReport.requests} writes=${burstReport.writes} durationMs=${burstReport.durationMs}`
)
