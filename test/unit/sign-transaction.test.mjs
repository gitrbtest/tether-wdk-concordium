/**
 * signTransaction: a CCD transfer built and signed, NOT sent. The fake node answers only the next nonce; it has no
 * sendTransaction, so the test also shows nothing is broadcast. The signature is checked with Concordium's SDK against
 * the account's own key.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as sdk from '@concordium/web-sdk'
import { makeManager, ACCOUNT_PATH, KNOWN_ADDRESS } from '../helpers.mjs'

const RECIPIENT = '4kJZHvmLwMJjPp58ie7ZZirRkSZL1WLfcKbcrCdBAzweSj9fTU'

async function accountWithNonce (nonce) {
  const manager = makeManager()
  const account = await manager.getAccountByPath(ACCOUNT_PATH)
  const asked = []
  account._getClient = async () => ({
    getNextAccountNonce: async (address) => { asked.push(address.toString()); return { nonce: sdk.SequenceNumber.create(nonce), allFinal: true } }
  })
  return { account, asked, dispose: () => manager.dispose() }
}

test('signTransaction signs a CCD transfer from this account, with the node\'s next nonce, without sending it', async () => {
  const { account, asked, dispose } = await accountWithNonce(7n)
  try {
    const signed = await account.signTransaction({ to: RECIPIENT, value: 1500n })
    assert.deepEqual(asked, [KNOWN_ADDRESS], 'the nonce is asked for this account')
    assert.equal(signed.header.sender.toString(), KNOWN_ADDRESS)
    assert.equal(String(signed.header.nonce.value), '7')
    assert.equal(signed.payload.toAddress.toString(), RECIPIENT)
    assert.equal(String(signed.payload.amount.microCcdAmount), '1500')
    assert.deepEqual(Object.keys(signed.signature), ['0'], 'signed by the account\'s credential')
  } finally {
    dispose()
  }
})

test('the transaction\'s signature is the account\'s own (checked with Concordium\'s SDK)', async () => {
  const { account, dispose } = await accountWithNonce(1n)
  try {
    const signed = await account.signTransaction({ to: RECIPIENT, value: 1n })
    const digest = sdk.getAccountTransactionSignDigest({
      header: signed.header, payload: signed.payload, type: sdk.AccountTransactionType.Transfer
    })
    const withKey = (verifyKey) => ({
      accountThreshold: 1,
      accountCredentials: { 0: { value: { contents: { credentialPublicKeys: { threshold: 1, keys: { 0: { schemeId: 'Ed25519', verifyKey } } } } } } }
    })
    const publicKey = Buffer.from(account.keyPair.publicKey).toString('hex')
    assert.equal(await sdk.verifyAccountSignature(digest, signed.signature, withKey(publicKey)), true)
    assert.equal(await sdk.verifyAccountSignature(digest, signed.signature, withKey('ab'.repeat(32))), false,
      'and not another key\'s')
  } finally {
    dispose()
  }
})

test('signTransaction does not exist on the read-only account', async () => {
  const { account, dispose } = await accountWithNonce(1n)
  try {
    assert.equal((await account.toReadOnlyAccount()).signTransaction, undefined)
  } finally {
    dispose()
  }
})
