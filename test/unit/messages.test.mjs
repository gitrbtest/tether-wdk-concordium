/**
 * Signing and verifying messages (sign, verify): real Ed25519 signatures with the test account's key, checked against
 * the account's public key as a node reports it. No external services: the node is a fake that answers with the
 * account's on-chain keys, in the shape Concordium's SDK reads (accountCredentials → credentialPublicKeys).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as sdk from '@concordium/web-sdk'
import { makeManager, ACCOUNT_PATH, KNOWN_ADDRESS } from '../helpers.mjs'

/** What a node answers for an account whose single credential has this one public key. */
function accountInfoWithKey (publicKeyHex) {
  return {
    accountAddress: sdk.AccountAddress.fromBase58(KNOWN_ADDRESS),
    accountThreshold: 1,
    accountCredentials: {
      0: { value: { contents: { credentialPublicKeys: { threshold: 1, keys: { 0: { schemeId: 'Ed25519', verifyKey: publicKeyHex } } } } } }
    }
  }
}

async function accountWithNodeKey (keyFor) {
  const manager = makeManager()
  const account = await manager.getAccountByPath(ACCOUNT_PATH)
  const ownKey = Buffer.from(account.keyPair.publicKey).toString('hex')
  account._getClient = async () => ({ getAccountInfo: async () => accountInfoWithKey(keyFor(ownKey)) })
  return { account, dispose: () => manager.dispose() }
}

test('sign gives a signature that verify accepts, against the account\'s key on chain', async () => {
  const { account, dispose } = await accountWithNodeKey((ownKey) => ownKey)
  try {
    const signature = await account.sign('I agree to the terms, 28 Nov 2026')
    assert.equal(typeof signature, 'string')
    assert.deepEqual(Object.keys(JSON.parse(signature)), ['0'], 'one credential signed')
    assert.equal(await account.verify('I agree to the terms, 28 Nov 2026', signature), true)
  } finally {
    dispose()
  }
})

test('verify refuses the signature for a different message', async () => {
  const { account, dispose } = await accountWithNodeKey((ownKey) => ownKey)
  try {
    const signature = await account.sign('pay 10 CCD')
    assert.equal(await account.verify('pay 1000 CCD', signature), false)
  } finally {
    dispose()
  }
})

test('verify refuses a signature when the account\'s key on chain is another key', async () => {
  const otherKey = 'ab'.repeat(32)
  const { account, dispose } = await accountWithNodeKey(() => otherKey)
  try {
    const signature = await account.sign('hello')
    assert.equal(await account.verify('hello', signature), false)
  } finally {
    dispose()
  }
})

test('the read-only account verifies too (it needs no key), and cannot sign', async () => {
  const { account, dispose } = await accountWithNodeKey((ownKey) => ownKey)
  try {
    const signature = await account.sign('hello')
    const readOnly = await account.toReadOnlyAccount()
    assert.equal(await readOnly.verify('hello', signature), true)
    assert.equal(readOnly.sign, undefined)
  } finally {
    dispose()
  }
})
