/**
 * Unit (mocked) — node-calling methods with an injected FAKE client (offline).
 * Verifies getBalanceForAddress balance parsing and error mapping using an
 * injected fake client, without contacting a testnet node.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AccountNotCreatedError } from '../../../src/WalletAccountConcordium.js'
import { Cis2MetadataError } from '../../../index.js'
import * as sdk from '@concordium/web-sdk'
import { ProviderError, WdkError } from '@tetherto/wdk-wallet'
import { makeManager, CONFIG, KNOWN_ADDRESS, fakeClient } from '../../helpers.mjs'

/** A real account (offline-derived) with its client dependency replaced by a fake. */
async function accountWithFakeClient (client) {
  const manager = makeManager(CONFIG)
  const account = await manager.getAccountByPath('0/899424164/0')
  account._getClient = async () => client // inject the fake (dependency was constructor-provided)
  return { account, dispose: () => manager.dispose() }
}

test('getBalanceForAddress returns the microCCD balance reported by the node', async () => {
  const client = fakeClient({
    getAccountInfo: async () => ({ accountAmount: { microCcdAmount: 123456789n } })
  })
  const { account, dispose } = await accountWithFakeClient(client)
  assert.equal(await account.getBalanceForAddress(KNOWN_ADDRESS), 123456789n)
  dispose()
})

test('getBalanceForAddress maps a "not found" node error to AccountNotCreatedError', async () => {
  const client = fakeClient({
    getAccountInfo: async () => { throw new sdk.RpcError('account or block not found.', 'NOT_FOUND') }
  })
  const { account, dispose } = await accountWithFakeClient(client)
  await assert.rejects(() => account.getBalanceForAddress(KNOWN_ADDRESS), (e) => e.constructor === AccountNotCreatedError && e.address === KNOWN_ADDRESS)
  dispose()
})

for (const [what, failure] of [
  ['the node cannot be reached', new sdk.RpcError('connection refused', 'UNAVAILABLE')],
  ['another failure whose message says "not found"', new Error('host not found')],
  ['another RPC failure whose message says "not found"', new sdk.RpcError('404 Not Found', 'UNKNOWN')]
]) {
  test(`getBalanceForAddress: ${what}: the error comes through, not "no such account"`, async () => {
    const { account, dispose } = await accountWithFakeClient(fakeClient({ getAccountInfo: async () => { throw failure } }))
    await assert.rejects(() => account.getBalanceForAddress(KNOWN_ADDRESS), (e) => e === failure)
    dispose()
  })
}

test('getBalanceForAddress: an answer with no balance is a ProviderError, not a balance of 0', async () => {
  const { account, dispose } = await accountWithFakeClient(fakeClient({ getAccountInfo: async () => ({}) }))
  await assert.rejects(() => account.getBalanceForAddress(KNOWN_ADDRESS),
    (e) => e.constructor === ProviderError && e.message === "The node's answer has no CCD balance.")
  dispose()
})

/** An account whose CIS-2 contract reports `url` as the metadata location, with HTTP faked by `fetchImpl`. */
async function accountWithFakeMetadata (url, fetchImpl) {
  const manager = makeManager(CONFIG)
  const account = await manager.getAccountByPath('0/899424164/0')
  account._cis2Contract = async () => ({ tokenMetadata: async () => ({ url }) })
  account._fetch = fetchImpl // inject the fake (dependency was constructor-provided)
  return { account, dispose: () => manager.dispose() }
}

test('getCis2Metadata downloads and parses the metadata at the on-chain URL', async () => {
  const requested = []
  const { account, dispose } = await accountWithFakeMetadata('https://meta.example/token.json', async (url) => {
    requested.push(url)
    return { ok: true, json: async () => ({ name: 'Euro Stablecoin', symbol: 'EUROe', decimals: 6 }) }
  })
  assert.deepEqual(await account.getCis2Metadata('cis2:12754:0:01'), {
    url: 'https://meta.example/token.json',
    metadata: { name: 'Euro Stablecoin', symbol: 'EUROe', decimals: 6 }
  })
  assert.deepEqual(requested, ['https://meta.example/token.json'])
  dispose()
})

/** Checks that getCis2Metadata rejects with a Cis2MetadataError with this message, URL, HTTP status and cause. */
async function assertMetadataError (account, { message, url, status, cause }) {
  let thrown
  try { await account.getCis2Metadata('cis2:12754:0:01') } catch (e) { thrown = e }
  assert.equal(thrown?.constructor, Cis2MetadataError)
  assert.equal(thrown.message, message)
  assert.equal(thrown.url, url)
  assert.equal(thrown.status, status)
  assert.equal(thrown.cause, cause)
}

/** A fake HTTP answer with this status and body (as fetch's Response gives them). */
const answer = (status, json) => ({ ok: status >= 200 && status < 300, status, json })

test('getCis2Metadata throws Cis2MetadataError when the metadata server cannot be reached', async () => {
  const unreachable = new Error('getaddrinfo ENOTFOUND meta.example')
  const { account, dispose } = await accountWithFakeMetadata('https://meta.example/down.json',
    async () => { throw unreachable })
  try {
    await assertMetadataError(account, {
      message: 'The metadata of cis2:12754:0:01 could not be fetched from https://meta.example/down.json.',
      url: 'https://meta.example/down.json',
      status: undefined,
      cause: unreachable
    })
  } finally {
    dispose()
  }
})

test('getCis2Metadata throws Cis2MetadataError on an HTTP error, even when the error page is JSON (404)', async () => {
  const { account, dispose } = await accountWithFakeMetadata('https://meta.example/gone.json',
    async () => answer(404, async () => ({ error: 'Not Found', status: 404 })))
  try {
    await assertMetadataError(account, {
      message: 'The metadata server for cis2:12754:0:01 answered HTTP 404 (https://meta.example/gone.json).',
      url: 'https://meta.example/gone.json',
      status: 404,
      cause: undefined
    })
  } finally {
    dispose()
  }
})

test('getCis2Metadata throws Cis2MetadataError when the server limits requests (429)', async () => {
  const { account, dispose } = await accountWithFakeMetadata('https://meta.example/busy.json',
    async () => answer(429, async () => { throw new SyntaxError('Unexpected token') }))
  try {
    await assertMetadataError(account, {
      message: 'The metadata server for cis2:12754:0:01 answered HTTP 429 (https://meta.example/busy.json).',
      url: 'https://meta.example/busy.json',
      status: 429,
      cause: undefined
    })
  } finally {
    dispose()
  }
})

test('getCis2Metadata throws Cis2MetadataError when the document is not JSON', async () => {
  const notJson = new SyntaxError('Unexpected token < in JSON at position 0')
  const { account, dispose } = await accountWithFakeMetadata('https://meta.example/page.html',
    async () => answer(200, async () => { throw notJson }))
  try {
    await assertMetadataError(account, {
      message: 'The metadata of cis2:12754:0:01 at https://meta.example/page.html is not JSON.',
      url: 'https://meta.example/page.html',
      status: 200,
      cause: notJson
    })
  } finally {
    dispose()
  }
})

test('getCis2Metadata throws Cis2MetadataError when the document is JSON but not an object', async () => {
  const { account, dispose } = await accountWithFakeMetadata('https://meta.example/list.json',
    async () => answer(200, async () => ['not', 'an', 'object']))
  try {
    await assertMetadataError(account, {
      message: 'The metadata of cis2:12754:0:01 at https://meta.example/list.json is not a JSON object.',
      url: 'https://meta.example/list.json',
      status: 200,
      cause: undefined
    })
  } finally {
    dispose()
  }
})

test('Cis2MetadataError is a WdkError', () => {
  const e = new Cis2MetadataError('message', { url: 'https://meta.example/x.json', status: 500 })
  assert.equal(Object.getPrototypeOf(Cis2MetadataError), WdkError)
  assert.equal(e.name, 'Cis2MetadataError')
  assert.equal(e.url, 'https://meta.example/x.json')
  assert.equal(e.status, 500)
})
