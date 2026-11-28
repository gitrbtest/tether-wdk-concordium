/**
 * getTransactionReceipt (a transaction's status, as the node reports it) and listTokens (the PLT ids on the network).
 * No external services: the node is a fake.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as sdk from '@concordium/web-sdk'
import * as plt from '@concordium/web-sdk/plt'
import { makeManager, ACCOUNT_PATH } from '../helpers.mjs'

const HASH = 'e6c45ba82c9633ccaa4940288cc4a82e97e4f72eda7d676ce2b1dd5af59be1de'

async function accountWithStatus (getBlockItemStatus) {
  const manager = makeManager()
  const account = await manager.getAccountByPath(ACCOUNT_PATH)
  account._getClient = async () => ({ getBlockItemStatus })
  return { account, dispose: () => manager.dispose() }
}

test('getTransactionReceipt returns the node\'s status for the transaction, asked by its hash', async () => {
  const status = { status: 'finalized', outcome: { blockHash: 'cd'.repeat(32) } }
  let asked
  const { account, dispose } = await accountWithStatus(async (hash) => { asked = hash; return status })
  try {
    assert.equal(await account.getTransactionReceipt(HASH), status)
    assert.equal(sdk.TransactionHash.toHexString(asked), HASH)
  } finally {
    dispose()
  }
})

test('getTransactionReceipt returns null when the node does not know the hash (NOT_FOUND)', async () => {
  const { account, dispose } = await accountWithStatus(async () => { throw new sdk.RpcError('transaction not found.', 'NOT_FOUND') })
  try {
    assert.equal(await account.getTransactionReceipt(HASH), null)
  } finally {
    dispose()
  }
})

test('getTransactionReceipt returns null when the node gives no status', async () => {
  const { account, dispose } = await accountWithStatus(async () => undefined)
  try {
    assert.equal(await account.getTransactionReceipt(HASH), null)
  } finally {
    dispose()
  }
})

test('getTransactionReceipt throws the node\'s error when the node cannot be asked (not null)', async () => {
  const unavailable = new sdk.RpcError('Received HTTP status code 502', 'UNAVAILABLE')
  const { account, dispose } = await accountWithStatus(async () => { throw unavailable })
  try {
    await assert.rejects(account.getTransactionReceipt(HASH), (e) => e === unavailable)
  } finally {
    dispose()
  }
})

test('the read-only account reads receipts too', async () => {
  const status = { status: 'committed' }
  const { account, dispose } = await accountWithStatus(async () => status)
  try {
    assert.equal(await (await account.toReadOnlyAccount()).getTransactionReceipt(HASH), status)
  } finally {
    dispose()
  }
})

/** A manager whose node lists these token ids, as Concordium's SDK yields them (PLT TokenId objects). */
function managerWithTokens (ids) {
  const manager = makeManager()
  manager._getClient = async () => ({
    async * getTokenList () { for (const id of ids) yield plt.TokenId.fromString(id) }
  })
  return manager
}

test('listTokens returns the PLT ids the node lists', async () => {
  const manager = managerWithTokens(['TN', 'EURR', 'USDR'])
  try {
    assert.deepEqual(await manager.listTokens(), ['TN', 'EURR', 'USDR'])
  } finally {
    manager.dispose()
  }
})

test('listTokens stops at the limit', async () => {
  const manager = managerWithTokens(['A', 'B', 'C', 'D'])
  try {
    assert.deepEqual(await manager.listTokens(2), ['A', 'B'])
  } finally {
    manager.dispose()
  }
})
