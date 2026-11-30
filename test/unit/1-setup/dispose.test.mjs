/** Disposal removes key material; no external services. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DisposalError } from '@tetherto/wdk-wallet'
import WalletManagerConcordium from '../../../index.js'
import * as sdk from '@concordium/web-sdk'
import { makeManager, ACCOUNT_PATH, CONFIG, TEST_SEED } from '../../helpers.mjs'
import { tokenChain, testAccount, UPEU_GOVERNANCE } from '../../token-chain.mjs'

test('dispose zeroes the seed bytes and drops the seed', () => {
  const manager = makeManager()
  const seed = manager.seed
  assert.ok(seed.some((byte) => byte !== 0), 'the seed starts out non-zero')

  manager.dispose()
  assert.equal(manager.seed, undefined)
  assert.ok(seed.every((byte) => byte === 0), 'the bytes that held the seed are now zero')
})

test('a disposed account keeps its public key and loses its private key', async () => {
  const manager = makeManager()
  const account = await manager.getAccountByPath(ACCOUNT_PATH)
  const publicKey = Buffer.from(account.keyPair.publicKey).toString('hex')
  assert.ok(account.keyPair.privateKey, 'the private key is available before dispose')

  manager.dispose()
  assert.equal(account.disposed, true)
  assert.equal(Buffer.from(account.keyPair.publicKey).toString('hex'), publicKey)
  assert.equal(account.keyPair.privateKey, null)
})

test('disposing an account twice is harmless', async () => {
  const manager = makeManager()
  const account = await manager.getAccountByPath(ACCOUNT_PATH)
  account.dispose()
  account.dispose()
  assert.equal(account.keyPair.privateKey, null)
  manager.dispose()
})

test('accounts cannot be derived after dispose', async () => {
  const manager = makeManager()
  manager.dispose()
  await assert.rejects(() => manager.getAccountByPath(ACCOUNT_PATH), DisposalError)
})

test('a disposed manager refuses an account before contacting the node (the real lookup, not a stub)', async () => {
  const manager = new WalletManagerConcordium(TEST_SEED, CONFIG)
  const nodeCalls = []
  manager._getClient = async () => { nodeCalls.push('getClient'); throw new Error('the node must not be contacted') }
  manager.dispose()
  await assert.rejects(manager.getAccountByPath(ACCOUNT_PATH),
    { name: 'DisposalError', message: 'The wallet manager has been disposed.' })
  assert.deepEqual(nodeCalls, [])
})

test('a disposed account refuses to sign a message, with DisposalError', async () => {
  const manager = makeManager()
  const account = await manager.getAccountByPath(ACCOUNT_PATH)
  manager.dispose()
  await assert.rejects(account.sign('hello'), { name: 'DisposalError', message: 'The account has been disposed.' })
})

test('a disposed account refuses to sign a transaction, with DisposalError', async () => {
  const manager = makeManager()
  const account = await manager.getAccountByPath(ACCOUNT_PATH)
  account._getClient = async () => ({
    getNextAccountNonce: async () => ({ nonce: sdk.SequenceNumber.create(1n), allFinal: true })
  })
  manager.dispose()
  await assert.rejects(account.signTransaction({ to: '4kJZHvmLwMJjPp58ie7ZZirRkSZL1WLfcKbcrCdBAzweSj9fTU', value: 1n }),
    { name: 'DisposalError', message: 'The account has been disposed.' })
})

for (const method of ['signAsAccountToBeSponsored', 'signAsAccountPreSponsored', 'signAsSponsorToBeSigned', 'signAsSponsorSigned']) {
  test(`${method}: a disposed account is a DisposalError`, async () => {
    const node = tokenChain()
    const { account, dispose } = await testAccount(node)
    try {
      const built = await account.buildSponsorableTransfer({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1000000n, sponsorAddress: UPEU_GOVERNANCE })
      account.dispose()
      await assert.rejects(account[method](built), { name: 'DisposalError', message: 'The account has been disposed.' })
    } finally {
      dispose()
    }
  })
}
