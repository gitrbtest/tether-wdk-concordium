/**
 * What sendTransaction reports at each step after signing (Tether's rule M4: never lose a transaction). Every send
 * path (CCD, PLT, CIS-2, sponsored) ends in the same wait for finalization, tested here through sendTransaction.
 *
 *   check ─── too little CCD ────────► TransactionError           (nothing sent, so no hash)
 *   submit ──┬─ node refuses ─────────► the node's error            (nothing sent, so no hash)
 *            ├─ fails otherwise ──────► TransactionResultUnknownError (hash, cause: it may have arrived)
 *            └─ accepted: hash ─► wait ─┬─ node fails / timeout ─► TransactionResultUnknownError (hash, cause)
 *                                       ├─ no outcome ───────────► TransactionResultUnknownError (hash)
 *                                       ├─ refused on chain ─────► TransactionRejectedError (hash, reason, fee), or, for
 *                                       │                          too little CCD, TransactionError (hash, fee)
 *                                       └─ success ─┬─ fee read ─► { hash, fee }
 *                                                   └─ no fee ───► TransactionResultUnknownError (hash)
 *
 * No external services: the fake node takes the signed transaction and reports what each test gives. The finalized
 * summary has the shape the real node gives (read on testnet: `cost` is a bigint, in microCCD).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as sdk from '@concordium/web-sdk'
import { TransactionError } from '@tetherto/wdk-wallet'
import { TransactionRejectedError, TransactionResultUnknownError } from '../../index.js'
import { makeManager, ACCOUNT_PATH } from '../helpers.mjs'
import { tokenChain } from '../token-chain.mjs'

const HASH = '2da89db8f88da3d356f99a75ded52dc2bb550ccee7e147c269cb2415590d41ed'
const RECIPIENT = '4kJZHvmLwMJjPp58ie7ZZirRkSZL1WLfcKbcrCdBAzweSj9fTU'

/** An account whose node takes the transaction with `submit` and then answers the wait with `wait`. */
async function accountWithNode ({ submit, wait, ccd = 10n ** 16n }) {
  const manager = makeManager()
  const account = await manager.getAccountByPath(ACCOUNT_PATH)
  const sent = []
  const fees = tokenChain() // the recorded fee rates, for the check before sending
  account._getClient = async () => ({
    getAccountInfo: async () => ({ accountAmount: sdk.CcdAmount.fromMicroCcd(ccd) }),
    getBlockChainParameters: () => fees.getBlockChainParameters(),
    getNextAccountNonce: async () => ({ nonce: sdk.SequenceNumber.create(3n), allFinal: true }),
    sendTransaction: async (signed) => { sent.push(signed); return submit() },
    waitForTransactionFinalization: async () => wait()
  })
  return { account, sent, dispose: () => manager.dispose() }
}

const accepted = () => sdk.TransactionHash.fromHexString(HASH)
const outcome = (summary) => ({ account: accountWithNode({ submit: accepted, wait: async () => ({ summary }) }) })

const finalized = (transactionType, extra = {}) => ({
  type: sdk.TransactionSummaryType.AccountTransaction,
  transactionType,
  cost: 1234n,
  ...extra
})

/** Checks that `promise` rejects with exactly this class and these fields. */
async function assertRejects (promise, ErrorClass, fields) {
  let thrown
  try { await promise } catch (e) { thrown = e }
  assert.equal(thrown?.constructor, ErrorClass, `expected ${ErrorClass.name}, got ${thrown?.name}: ${thrown?.message}`)
  for (const [key, value] of Object.entries(fields)) assert.deepEqual(thrown[key], value, key)
}

test('a transfer that succeeds on chain returns its hash and the fee paid', async () => {
  const { account, sent, dispose } = await outcome(finalized(sdk.TransactionKindString.Transfer)).account
  try {
    const result = await account.sendTransaction({ to: RECIPIENT, value: 1500n })
    assert.equal(sent.length, 1, 'sent once, signed')
    assert.deepEqual(result, { hash: HASH, fee: 1234n })
  } finally {
    dispose()
  }
})

test('a transfer refused on chain throws TransactionRejectedError, with the hash, the reason and the fee paid', async () => {
  const rejectReason = { tag: sdk.RejectReasonTag.SerializationFailure }
  const { account, dispose } = await outcome(finalized(sdk.TransactionKindString.Failed, { rejectReason })).account
  try {
    await assertRejects(account.sendTransaction({ to: RECIPIENT, value: 1500n }), TransactionRejectedError, {
      name: 'TransactionRejectedError',
      hash: HASH,
      rejectReason: { tag: sdk.RejectReasonTag.SerializationFailure },
      fee: 1234n,
      message: `Transaction ${HASH} finalized but was rejected (SerializationFailure).`
    })
  } finally {
    dispose()
  }
})

test('a transfer the chain refuses for too little CCD is a TransactionError that keeps the hash and the fee paid', async () => {
  const rejectReason = { tag: sdk.RejectReasonTag.AmountTooLarge }
  const { account, sent, dispose } = await outcome(finalized(sdk.TransactionKindString.Failed, { rejectReason })).account
  try {
    await assertRejects(account.sendTransaction({ to: RECIPIENT, value: 1500n }), TransactionError, {
      reason: 'INSUFFICIENT_BALANCE',
      hash: HASH,
      fee: 1234n,
      message: 'The chain refused the transfer: this account holds too little CCD for it.'
    })
    assert.equal(sent.length, 1)
  } finally {
    dispose()
  }
})

test('too little CCD for the amount and the fee is said before anything is sent', async () => {
  const { account, sent, dispose } = await accountWithNode({ submit: accepted, wait: async () => ({}), ccd: 1000n })
  try {
    await assertRejects(account.sendTransaction({ to: RECIPIENT, value: 1500n }), TransactionError, {
      reason: 'INSUFFICIENT_BALANCE', hash: undefined
    })
    assert.equal(sent.length, 0)
  } finally {
    dispose()
  }
})

test('a transaction the node refuses at submission is the node\'s error: nothing was sent, so there is no hash', async () => {
  const refused = new sdk.RpcError('Duplicate nonce', 'INVALID_ARGUMENT')
  const { account, dispose } = await accountWithNode({ submit: async () => { throw refused }, wait: async () => ({}) })
  try {
    await assert.rejects(account.sendTransaction({ to: RECIPIENT, value: 1n }), (e) => e === refused)
  } finally {
    dispose()
  }
})

/** The hash the chain gives a transaction: sha256 of its block item, kind byte included. */
const hashOf = (signed) => createHash('sha256').update(sdk.Transaction.serializeBlockItem(signed)).digest('hex')

for (const [what, failure] of [
  ['the connection drops', new sdk.RpcError('Connection dropped', 'UNAVAILABLE')],
  ['the node takes too long', new sdk.RpcError('Deadline exceeded', 'DEADLINE_EXCEEDED')],
  ['the node already has it', new sdk.RpcError('Duplicate transaction', 'ALREADY_EXISTS')],
  ['it fails in an unknown way', new Error('socket hang up')]
]) {
  test(`sending fails (${what}): TransactionResultUnknownError with the hash, as it may have arrived`, async () => {
    const { account, sent, dispose } = await accountWithNode({ submit: async () => { throw failure }, wait: async () => ({}) })
    try {
      let thrown
      await account.sendTransaction({ to: RECIPIENT, value: 1n }).catch((e) => { thrown = e })
      assert.equal(thrown?.constructor, TransactionResultUnknownError)
      assert.equal(thrown.hash, hashOf(sent[0]))
      assert.equal(thrown.cause, failure)
      assert.equal(thrown.message, `Sending transaction ${thrown.hash} failed (${failure.message}); it may still have reached the node. ` +
        'Check it with getTransaction before sending again.')
    } finally {
      dispose()
    }
  })
}

test('after sending, a node failure while waiting keeps the hash: TransactionResultUnknownError', async () => {
  const unavailable = new sdk.RpcError('Received HTTP status code 502', 'UNAVAILABLE')
  const { account, dispose } = await accountWithNode({ submit: accepted, wait: async () => { throw unavailable } })
  try {
    await assertRejects(account.sendTransaction({ to: RECIPIENT, value: 1n }), TransactionResultUnknownError, {
      name: 'TransactionResultUnknownError',
      hash: HASH,
      cause: unavailable,
      message: `Transaction ${HASH} was sent, but its outcome could not be read (Received HTTP status code 502). ` +
        'Check it with getTransactionReceipt before sending again.'
    })
  } finally {
    dispose()
  }
})

test('after sending, an answer with no outcome keeps the hash: TransactionResultUnknownError', async () => {
  const { account, dispose } = await outcome(undefined).account
  try {
    await assertRejects(account.sendTransaction({ to: RECIPIENT, value: 1n }), TransactionResultUnknownError, {
      hash: HASH,
      cause: undefined,
      message: `Transaction ${HASH} was sent, but the node's answer has no outcome. ` +
        'Check it with getTransactionReceipt before sending again.'
    })
  } finally {
    dispose()
  }
})

test('a success whose fee cannot be read is not reported as free: TransactionResultUnknownError with the hash', async () => {
  const { cost, ...noFee } = finalized(sdk.TransactionKindString.Transfer)
  const { account, dispose } = await outcome(noFee).account
  try {
    await assertRejects(account.sendTransaction({ to: RECIPIENT, value: 1n }), TransactionResultUnknownError, {
      hash: HASH,
      message: `Transaction ${HASH} succeeded on chain, but its fee could not be read. Do not send it again.`
    })
  } finally {
    dispose()
  }
})
