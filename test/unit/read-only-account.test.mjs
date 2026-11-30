/**
 * The read-only account (WalletAccountReadOnlyConcordium): what toReadOnlyAccount returns, and the class on its own.
 * As in Tether's modules, a read-only account can read but holds no keys, so it cannot sign or send. No external
 * services: the node is a fake.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as sdk from '@concordium/web-sdk'
import { WalletAccountReadOnly } from '@tetherto/wdk-wallet'
import { WalletAccountConcordium, WalletAccountReadOnlyConcordium, AccountNotCreatedError } from '../../index.js'
import { makeManager, CONFIG, ACCOUNT_PATH, KNOWN_ADDRESS, fakeClient } from '../helpers.mjs'

test('toReadOnlyAccount returns a read-only account for the same address, not the full account', async () => {
  const manager = makeManager()
  try {
    const account = await manager.getAccountByPath(ACCOUNT_PATH)
    const readOnly = await account.toReadOnlyAccount()
    assert.notEqual(readOnly, account)
    assert.ok(readOnly instanceof WalletAccountReadOnlyConcordium)
    assert.ok(readOnly instanceof WalletAccountReadOnly)
    assert.equal(readOnly instanceof WalletAccountConcordium, false)
    assert.equal(await readOnly.getAddress(), KNOWN_ADDRESS)
  } finally {
    manager.dispose()
  }
})

test('the read-only account cannot sign or send: it holds no keys', async () => {
  const manager = makeManager()
  try {
    const readOnly = await (await manager.getAccountByPath(ACCOUNT_PATH)).toReadOnlyAccount()
    for (const method of ['sign', 'signTransaction', 'sendTransaction', 'transfer', 'buildSponsorableTransfer',
      'signAsAccountToBeSponsored', 'signAsSponsorToBeSigned', 'submitSponsored']) {
      assert.equal(typeof readOnly[method], 'undefined', `no ${method}`)
    }
    assert.equal(readOnly.keyPair, undefined)
    assert.equal(readOnly._wallet, undefined)
  } finally {
    manager.dispose()
  }
})

test('the full account still reads and writes as before; it extends the read-only account', async () => {
  const manager = makeManager()
  try {
    const account = await manager.getAccountByPath(ACCOUNT_PATH)
    assert.ok(account instanceof WalletAccountReadOnlyConcordium)
    for (const method of ['getBalance', 'getTokenBalance', 'quoteSendTransaction', 'quoteTransfer', 'verify',
      'getTransactionReceipt', 'getCis2Metadata', 'sign', 'signTransaction', 'sendTransaction', 'transfer']) {
      assert.equal(typeof account[method], 'function', method)
    }
  } finally {
    manager.dispose()
  }
})

test('toReadOnlyAccount gives the same read-only account each time', async () => {
  const manager = makeManager()
  try {
    const account = await manager.getAccountByPath(ACCOUNT_PATH)
    assert.equal(await account.toReadOnlyAccount(), await account.toReadOnlyAccount())
  } finally {
    manager.dispose()
  }
})

test('the read-only account reads through the full account\'s node connection', async () => {
  const manager = makeManager()
  try {
    const account = await manager.getAccountByPath(ACCOUNT_PATH)
    const readOnly = await account.toReadOnlyAccount()
    account._getClient = async () => fakeClient({
      getAccountInfo: async () => ({ accountAmount: { microCcdAmount: 4200n } })
    })
    assert.equal(await readOnly.getBalance(), 4200n)
    account._getClient = async () => fakeClient({
      getAccountInfo: async () => { throw new sdk.RpcError('account or block not found.', 'NOT_FOUND') }
    })
    await assert.rejects(() => readOnly.getBalance(), AccountNotCreatedError)
  } finally {
    manager.dispose()
  }
})

test('on its own: a read-only account for any address, with a configuration (no connection until it reads)', async () => {
  const readOnly = new WalletAccountReadOnlyConcordium(KNOWN_ADDRESS, CONFIG)
  assert.equal(await readOnly.getAddress(), KNOWN_ADDRESS)
  assert.ok(readOnly instanceof WalletAccountReadOnly)
})

test('on its own: the configuration is checked before any connection is made', () => {
  assert.throws(() => new WalletAccountReadOnlyConcordium(KNOWN_ADDRESS, {}), /useMainnetKeyDerivation/)
  assert.throws(() => new WalletAccountReadOnlyConcordium(KNOWN_ADDRESS, { ...CONFIG, grpcUrl: 'not a url' }),
    /grpcUrl/)
})
