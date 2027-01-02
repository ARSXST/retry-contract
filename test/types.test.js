import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as pkg from '../index.js'

test('public API exports match package contract', async () => {
  assert.deepEqual(Object.keys(pkg).sort(), ['RetryContractError', 'checkRetries', 'runRetryContract'])
  assert.equal(typeof pkg.checkRetries, 'function')
  assert.equal(typeof pkg.runRetryContract, 'function')
  assert.equal(typeof pkg.RetryContractError, 'function')

  const dts = await readFile(new URL('../index.d.ts', import.meta.url), 'utf8')
  for (const symbol of ['export function checkRetries', 'export function runRetryContract', 'export declare class RetryContractError']) {
    assert.ok(dts.includes(symbol), `Missing declaration for ${symbol}`)
  }

  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(manifest.files.includes('src'), 'package.json files must include src/')
  assert.equal(manifest.exports['.'].types, './index.d.ts')
  assert.equal(manifest.exports['.'].import, './index.js')
})
