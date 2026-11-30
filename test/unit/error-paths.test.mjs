/**
 * The error paths no other unit test reaches: old configuration names, an account without a node connection, a PLT
 * whose decimals cannot be determined, and a CIS-2 dry run that fails (for a transfer and for a quote). Each is refused
 * before anything is sent. No external services: the node is a fake; for CIS-2, the module's own contract helper is
 * replaced by a contract whose dry run fails (the SDK's contract setup needs binary answers a fake cannot give).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as plt from '@concordium/web-sdk/plt'
import WalletManagerConcordium, { WalletAccountConcordium, CONCORDIUM_TESTNET_CONFIG } from '../../index.js'
import { makeManager, ACCOUNT_PATH, TEST_SEED, KNOWN_ADDRESS } from '../helpers.mjs'

const RECIPIENT = '4kJZHvmLwMJjPp58ie7ZZirRkSZL1WLfcKbcrCdBAzweSj9fTU'

test('the old configuration names (network, endpoint) are refused with what to use instead', () => {
  assert.throws(() => new WalletManagerConcordium(TEST_SEED, { ...CONCORDIUM_TESTNET_CONFIG, network: 'testnet' }),
    /config\.network and config\.endpoint are no longer supported\. Use useMainnetKeyDerivation and grpcUrl/)
  assert.throws(() => new WalletManagerConcordium(TEST_SEED, { ...CONCORDIUM_TESTNET_CONFIG, endpoint: 'x' }),
    /no longer supported/)
})

test('an account made without a node connection says so when it needs the node', async () => {
  const account = new WalletAccountConcordium({ address: KNOWN_ADDRESS, providerIndex: 0, identityIndex: 0, credNumber: 0 })
  await assert.rejects(account.getBalance(), /No node connection: get accounts from WalletManagerConcordium/)
})

/** A fake node with one PLT whose information has no decimals (a valid token state otherwise). */
function nodeWithTokenWithoutDecimals () {
  const sent = []
  return {
    sent,
    client: {
      getTokenInfo: async (id) => ({
        id,
        state: { moduleState: plt.Cbor.encode({ name: 'Test token', metadata: { url: 'https://example.com/t.json' } }) }
      }),
      getNextAccountNonce: async () => { throw new Error('not reached: refused before building a transaction') },
      sendAccountTransaction: async (...args) => { sent.push(args); return 'not reached' }
    }
  }
}

test('a PLT quote is refused when the token\'s decimals cannot be determined', async () => {
  const manager = makeManager()
  try {
    const account = await manager.getAccountByPath(ACCOUNT_PATH)
    account._getClient = async () => nodeWithTokenWithoutDecimals().client
    await assert.rejects(account.quoteTransfer({ token: 'TN', recipient: RECIPIENT, amount: 1n }),
      /quoteTransfer: could not determine PLT decimals/)
  } finally {
    manager.dispose()
  }
})

test('a PLT transfer is refused, and nothing is sent, when the token\'s decimals cannot be determined', async () => {
  const manager = makeManager()
  try {
    const account = await manager.getAccountByPath(ACCOUNT_PATH)
    const node = nodeWithTokenWithoutDecimals()
    account._getClient = async () => node.client
    await assert.rejects(account.transfer({ token: 'TN', recipient: RECIPIENT, amount: 1n }),
      /^WdkError: checkTransfer: could not determine PLT decimals\.$/)
    assert.equal(node.sent.length, 0)
  } finally {
    manager.dispose()
  }
})

/** A CIS-2 contract whose dry run of the transfer fails with this reason; it has nothing to send with. */
const failingContract = (reasonTag) => async () => ({
  balanceOf: async () => 100n,
  dryRun: { transfer: async () => ({ tag: 'failure', reason: { tag: reasonTag } }) }
})

test('a CIS-2 transfer whose dry run fails is refused with the contract\'s reason, and nothing is sent', async () => {
  const manager = makeManager()
  try {
    const account = await manager.getAccountByPath(ACCOUNT_PATH)
    account._getClient = async () => ({ getAccountInfo: async () => ({}) })
    account._cis2Contract = failingContract('RejectedReceive')
    await assert.rejects(account.transfer({ token: 'cis2:12754:0:01', recipient: RECIPIENT, amount: 1n }),
      /The token's contract would refuse this transfer: RejectedReceive\./)
  } finally {
    manager.dispose()
  }
})

test('a CIS-2 quote whose dry run fails is refused with the contract\'s reason (the read-only account too)', async () => {
  const manager = makeManager()
  try {
    const account = await manager.getAccountByPath(ACCOUNT_PATH)
    account._getClient = async () => ({})
    account._cis2Contract = failingContract('RejectedReceive')
    await assert.rejects(account.quoteTransfer({ token: 'cis2:12754:0:01', recipient: RECIPIENT, amount: 1n }),
      /CIS-2 quote dry-run failed: RejectedReceive/)
    const readOnly = await account.toReadOnlyAccount()
    readOnly._cis2Contract = failingContract('OutOfEnergy')
    await assert.rejects(readOnly.quoteTransfer({ token: 'cis2:12754:0:01', recipient: RECIPIENT, amount: 1n }),
      /CIS-2 quote dry-run failed: OutOfEnergy/)
  } finally {
    manager.dispose()
  }
})

test('a CIS-2 quote fails, rather than quoting less than the fee, when the transfer cannot be priced', async () => {
  const manager = makeManager()
  try {
    const account = await manager.getAccountByPath(ACCOUNT_PATH)
    const cannotBuild = new Error('createTransfer is not available')
    account._getClient = async () => ({ getBlockChainParameters: async () => ({}) })
    account._cis2Contract = async () => ({
      dryRun: { transfer: async () => ({ tag: 'success', usedEnergy: 1000n }) },
      createTransfer: () => { throw cannotBuild }
    })
    await assert.rejects(account.quoteTransfer({ token: 'cis2:12754:0:01', recipient: RECIPIENT, amount: 1n }),
      (e) => e === cannotBuild)
  } finally {
    manager.dispose()
  }
})
