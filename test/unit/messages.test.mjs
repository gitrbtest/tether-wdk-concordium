/**
 * Signing and verifying messages (sign, verify), each tested on its own. Ed25519 signatures are deterministic, so the
 * test account's signatures are written out below, and verify is given them directly (not sign's output). No external
 * services: for verify, the node is a fake that answers with the account's on-chain keys, in the shape Concordium's SDK
 * reads (accountCredentials → credentialPublicKeys).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as sdk from '@concordium/web-sdk'
import { makeManager, ACCOUNT_PATH, KNOWN_ADDRESS } from '../helpers.mjs'

/** The test account's public key (from the helpers' test seed, path ACCOUNT_PATH). */
const PUBLIC_KEY = '7812687e7168724f1939f7a8f26a6d3b413c0cbd1f2524b07e995f2a95b3c609'

/** The test account's signatures (credential 0, key 0) of these messages, as `sign` returns them. */
const SIGNED = {
  'I agree to the terms, 28 Nov 2026': '{"0":{"0":"d676046cfa62aa5069156ed9db60db9afaca7bb82d2a915bc6e66a97279f31b15a4deed298c6cc05cabe8c373c6d16399719726381a128575c1d01a026166907"}}',
  'pay 10 CCD': '{"0":{"0":"e85607ef590ea40e972aa2e3540eff68c23562e3ffa3d7f0b51ecd91b508a7a7c03115f18694275316a96f04d5d314d5dd90175bdc9adbdb5b14b7abf0e37901"}}',
  hello: '{"0":{"0":"a16640334e4f9eb0d56b55cb4c4df737a093e13b07d44e0f3d1593801af1b06ee01c73c9d46f277b4458384e2634441f0535adf7350501bee705cfcb3dac960a"}}'
}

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

/** The test account, with a fake node that reports `nodeKey` as the account's key on chain. */
async function accountWithNodeKey (nodeKey) {
  const manager = makeManager()
  const account = await manager.getAccountByPath(ACCOUNT_PATH)
  const asked = []
  account._getClient = async () => ({
    getAccountInfo: async (address) => { asked.push(address.toString()); return accountInfoWithKey(nodeKey) }
  })
  return { account, asked, dispose: () => manager.dispose() }
}

test('sign gives the account\'s signature of the message', async () => {
  const manager = makeManager()
  try {
    const account = await manager.getAccountByPath(ACCOUNT_PATH)
    assert.equal(await account.sign('I agree to the terms, 28 Nov 2026'), SIGNED['I agree to the terms, 28 Nov 2026'])
  } finally {
    manager.dispose()
  }
})

test('sign gives a different signature for a different message', async () => {
  const manager = makeManager()
  try {
    const account = await manager.getAccountByPath(ACCOUNT_PATH)
    assert.equal(await account.sign('pay 10 CCD'), SIGNED['pay 10 CCD'])
  } finally {
    manager.dispose()
  }
})

test('verify accepts the account\'s signature, checked against the account\'s key on chain', async () => {
  const { account, asked, dispose } = await accountWithNodeKey(PUBLIC_KEY)
  try {
    assert.equal(await account.verify('I agree to the terms, 28 Nov 2026', SIGNED['I agree to the terms, 28 Nov 2026']), true)
    assert.deepEqual(asked, [KNOWN_ADDRESS], 'the node is asked for this account\'s keys')
  } finally {
    dispose()
  }
})

test('verify refuses the signature for a different message', async () => {
  const { account, dispose } = await accountWithNodeKey(PUBLIC_KEY)
  try {
    assert.equal(await account.verify('pay 1000 CCD', SIGNED['pay 10 CCD']), false)
  } finally {
    dispose()
  }
})

test('verify refuses a signature when the account\'s key on chain is another key', async () => {
  const { account, dispose } = await accountWithNodeKey('ab'.repeat(32))
  try {
    assert.equal(await account.verify('hello', SIGNED.hello), false)
  } finally {
    dispose()
  }
})

test('the read-only account verifies too (it needs no key)', async () => {
  const { account, dispose } = await accountWithNodeKey(PUBLIC_KEY)
  try {
    const readOnly = await account.toReadOnlyAccount()
    assert.equal(await readOnly.verify('hello', SIGNED.hello), true)
  } finally {
    dispose()
  }
})

test('the read-only account cannot sign', async () => {
  const { account, dispose } = await accountWithNodeKey(PUBLIC_KEY)
  try {
    assert.equal((await account.toReadOnlyAccount()).sign, undefined)
  } finally {
    dispose()
  }
})
