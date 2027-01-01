import { checkRetries } from './index.js'
import { fixture } from './fixture.js'
import assert from 'node:assert/strict'

await assert.rejects(checkRetries(fixture({ racy: true })), error => {
  if (!error.message.includes('concurrent replay: expected 1 writes, saw 2')) return false
  console.log('Bug reproduced | ' + error.message)
  return true
})
console.log('Coalesced requests |', await checkRetries(fixture()))
