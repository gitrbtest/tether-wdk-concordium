/**
 * What sendTransaction reports once the node has the transaction: success (the hash and the fee), a refusal on chain
 * (TransactionRejectedError, with the hash and the reason), or an outcome that cannot be read. No external services:
 * the fake node takes the signed transaction and reports the outcome given; nothing reaches a real node.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as sdk from '@concordium/web-sdk'
import { TransactionRejectedError } from '../../index.js'
import { makeManager, ACCOUNT_PATH } from '../helpers.mjs'

const HASH = '2da89db8f88da3d356f99a75ded52dc2bb550ccee7e147c269cb2415590d41ed'
const RECIPIENT = '4kJZHvmLwMJjPp58ie7ZZirRkSZL1WLfcKbcrCdBAzweSj9fTU'

/** An account whose node takes any transaction (answering HASH) and then reports this finalized summary. */
async function accountWithOutcome (summary) {
  const manager = makeManager()
  const account = await manager.getAccountByPath(ACCOUNT_PATH)
  const sent = []
  account._getClient = async () => ({
    getNextAccountNonce: async () => ({ nonce: sdk.SequenceNumber.create(3n), allFinal: true }),
    sendTransaction: async (signed) => { sent.push(signed); return sdk.TransactionHash.fromHexString(HASH) },
    waitForTransactionFinalization: async () => ({ summary })
  })
  return { account, sent, dispose: () => manager.dispose() }
}

const finalized = (transactionType, extra = {}) => ({
  type: sdk.TransactionSummaryType.AccountTransaction,
  transactionType,
  cost: sdk.CcdAmount.fromMicroCcd(1234n),
  ...extra
})

test('a transfer that succeeds on chain returns its hash and the fee paid', async () => {
  const { account, sent, dispose } = await accountWithOutcome(finalized(sdk.TransactionKindString.Transfer))
  try {
    const result = await account.sendTransaction({ to: RECIPIENT, value: 1500n })
    assert.equal(sent.length, 1, 'sent once, signed')
    assert.deepEqual(result, { hash: HASH, fee: 1234n })
  } finally {
    dispose()
  }
})

test('a transfer refused on chain throws TransactionRejectedError, with the hash and the reason', async () => {
  const rejectReason = { tag: sdk.RejectReasonTag.AmountTooLarge }
  const { account, dispose } = await accountWithOutcome(finalized(sdk.TransactionKindString.Failed, { rejectReason }))
  try {
    await assert.rejects(account.sendTransaction({ to: RECIPIENT, value: 10n ** 15n }), (e) => {
      assert.equal(e.constructor, TransactionRejectedError)
      assert.equal(e.name, 'TransactionRejectedError')
      assert.equal(e.hash, HASH)
      assert.deepEqual(e.rejectReason, { tag: sdk.RejectReasonTag.AmountTooLarge })
      assert.equal(e.message, `Transaction ${HASH} finalized but was rejected (AmountTooLarge).`)
      return true
    })
  } finally {
    dispose()
  }
})

test('a finalized outcome that cannot be read is an error naming the transaction', async () => {
  const { account, dispose } = await accountWithOutcome(undefined)
  try {
    await assert.rejects(account.sendTransaction({ to: RECIPIENT, value: 1n }), new RegExp(`outcome of transaction ${HASH}`))
  } finally {
    dispose()
  }
})
