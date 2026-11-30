/**
 * Integration — read operations against the live testnet node.
 * Run with:  npm run test:integration   (needs network; uses the held test tokens)
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeManager, ACCOUNT_PATH, KNOWN_ADDRESS, PLT_TOKEN, CIS2_TOKEN } from '../helpers.mjs'
import { Cis2MetadataError } from '../../../index.js'

/** The metadata URL the test CIS-2 token's contract publishes on chain (read from testnet, 28 Nov 2026). */
const CIS2_METADATA_URL = 'https://ipfs.io/ipfs/Qmad1EfyC9K8J9KdJc6cf7EpzrYHdZjp2cV393Ph44KJAo'

test('getAddress derives the known testnet address', async () => {
  const m = makeManager()
  const a = await m.getAccountByPath(ACCOUNT_PATH)
  assert.equal(await a.getAddress(), KNOWN_ADDRESS)
  m.dispose()
})

test('getBalance returns a positive CCD balance', async () => {
  const m = makeManager()
  const a = await m.getAccountByPath(ACCOUNT_PATH)
  const bal = await a.getBalance()
  assert.equal(typeof bal, 'bigint')
  assert.ok(bal > 0n, `expected > 0 microCCD, got ${bal}`)
  m.dispose()
})

test('getTokenBalance reads the PLT balance', async () => {
  const m = makeManager()
  const a = await m.getAccountByPath(ACCOUNT_PATH)
  const bal = await a.getTokenBalance(PLT_TOKEN)
  assert.ok(bal > 0n, `expected to hold some ${PLT_TOKEN}, got ${bal}`)
  m.dispose()
})

test('getTokenBalance reads the CIS-2 balance (same method, different id)', async () => {
  const m = makeManager()
  const a = await m.getAccountByPath(ACCOUNT_PATH)
  const bal = await a.getTokenBalance(CIS2_TOKEN)
  assert.ok(bal > 0n, `expected to hold some ${CIS2_TOKEN}, got ${bal}`)
  m.dispose()
})

test('getCis2Metadata reads the on-chain metadata URL, and the document or the reason it cannot be used', async () => {
  const m = makeManager()
  const a = await m.getAccountByPath(ACCOUNT_PATH)
  // The URL comes from the contract on chain. The document is fetched off chain (an IPFS gateway), which may be
  // unreachable or limit requests (HTTP 429): then getCis2Metadata throws Cis2MetadataError, with the same URL.
  let result
  try {
    result = await a.getCis2Metadata(CIS2_TOKEN)
  } catch (e) {
    assert.equal(e.constructor, Cis2MetadataError, `unexpected error: ${e.message}`)
    assert.equal(e.url, CIS2_METADATA_URL)
    m.dispose()
    return
  }
  assert.equal(result.url, CIS2_METADATA_URL)
  assert.equal(typeof result.metadata.symbol, 'string', 'metadata should carry a string symbol')
  m.dispose()
})
