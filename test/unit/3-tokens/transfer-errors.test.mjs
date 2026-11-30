/**
 * Transfers that fail say why: transfer, buildSponsorableTransfer, submitSponsored and sendTransaction throw WDK's own
 * errors with Concordium's reasons, offline. The pretend node (test/token-chain.mjs) replays recorded testnet tokens
 * and accounts, accepts transfers, and can refuse them as the chain would, or change a rule in the moment between
 * the wallet's check and the transfer (an issuer pausing the token, or changing a list).
 *
 * Who is who:
 *   SENDER        the test account (holds TN and CCD; on no UPEU list), unless a test changes it
 *   RECIPIENT     UPEU's governance account (on UPEU's allow list), or as a test sets it
 *   PRETEND NODE  the recorded tokens and accounts; it records what is sent
 *
 *   WALLET: transfer({ token, recipient, amount })                      PRETEND NODE
 *   ──────────────────────────────────────────────                     ────────────
 *   1. checkTransfer: any problem? → ConcordiumTransferError, every reason; nothing sent, no fee
 *   2. the SDK's own check just before sending: the rules changed? → the same error; nothing sent
 *   3. send ───────────────────────────────────────────────────────────► accepted
 *   4. wait until final ◄─────────────────────────────────────────────── final; or refused:
 *      refused → ConcordiumTransferError, with the hash, in the same reasons
 *        (operationNotPermitted: the token's rules as they are now say why)
 *   5. fine → { hash, fee }
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as sdk from '@concordium/web-sdk'
import { DisposalError, TransferError, TransactionError, TransactionErrorReason, WdkError } from '@tetherto/wdk-wallet'
import { ConcordiumTransferError, ConcordiumTransferErrorReason as R, TransactionResultUnknownError } from '../../../index.js'
import { tokenChain, testAccount, rejection, TEST_ACCOUNT, UPEU_GOVERNANCE } from '../../token-chain.mjs'

// The test account holding 5 UPEU and on UPEU's allow list.
const ALLOWED_HOLDER = { ccd: '50000000000', tokens: [{ id: 'UPEU', balance: '5000000', moduleState: { allowList: true, denyList: false } }] }
const UPEU_TRANSFER = { token: 'UPEU', recipient: UPEU_GOVERNANCE, amount: 1000000n }
const DENIED = { ccd: '1', tokens: [{ id: 'UPEU', balance: '1', moduleState: { allowList: true, denyList: true } }] }

/** transfer on a pretend node set up by `chain`; resolves to { result } or { error }, with the node. */
async function attempt (transfer, chain = {}, call = (account) => account.transfer(transfer)) {
  const node = tokenChain(chain)
  const { account, dispose } = await testAccount(node)
  try {
    return { result: await call(account), node }
  } catch (error) {
    return { error, node }
  } finally {
    dispose()
  }
}

/** Checks the error is a ConcordiumTransferError (and so WDK's TransferError) with `reason`. */
function isTransferError (error, reason) {
  assert.equal(error?.constructor, ConcordiumTransferError, `a ConcordiumTransferError, not ${error?.name}: ${error?.message}`)
  assert.equal(error instanceof TransferError, true, 'and WDK\'s own TransferError')
  assert.equal(error.reason, reason, error.message)
}

// Steps 1, 3-5: all is well.
test('transfer: a transfer that can happen is sent, and returns its hash and fee', async () => {
  const { result, node } = await attempt({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1000000n })
  assert.deepEqual(result, { hash: '5e'.repeat(32), fee: 4647253n })
  assert.equal(node.sent.length, 1)
})

// Step 1.
test('transfer: blocked before sending: every reason is on the error, nothing is sent', async () => {
  const { error, node } = await attempt(UPEU_TRANSFER)
  isTransferError(error, R.INSUFFICIENT_TOKEN_BALANCE)
  assert.deepEqual(error.reasons.map((r) => r.reason), [R.INSUFFICIENT_TOKEN_BALANCE, R.SENDER_NOT_ON_ALLOW_LIST])
  assert.equal(error.message, 'This account holds 0 UPEU; 1 is needed. (and 1 more: see reasons)')
  assert.equal(error.hash, null, 'not sent')
  assert.equal(node.sent.length, 0)
})

// Step 1: a paused token.
test('transfer: a paused token is refused before sending', async () => {
  const { error, node } = await attempt(UPEU_TRANSFER, { tokens: { UPEU: { paused: true } }, accounts: { [TEST_ACCOUNT]: ALLOWED_HOLDER } })
  isTransferError(error, R.TOKEN_PAUSED)
  assert.equal(node.sent.length, 0)
})

// Step 2: the token paused in the moment after our check: the SDK's own check refuses it, nothing is sent.
test('transfer: the rules change right after the check: the SDK\'s own check refuses it, in our reasons', async () => {
  const { error, node } = await attempt(UPEU_TRANSFER, {
    accounts: { [TEST_ACCOUNT]: ALLOWED_HOLDER },
    later: { afterTokenReads: 1, tokens: { UPEU: { paused: true } } }
  })
  isTransferError(error, R.TOKEN_PAUSED)
  assert.equal(node.sent.length, 0)
})

// Step 2: the recipient put on the deny list in that moment.
test('transfer: the recipient put on the deny list right after the check: RECIPIENT_ON_DENY_LIST, nothing sent', async () => {
  const { error, node } = await attempt(UPEU_TRANSFER, {
    accounts: { [TEST_ACCOUNT]: ALLOWED_HOLDER },
    later: { afterTokenReads: 1, accounts: { [UPEU_GOVERNANCE]: DENIED } }
  })
  isTransferError(error, R.RECIPIENT_ON_DENY_LIST)
  assert.equal(error.reasons[0].account, UPEU_GOVERNANCE)
  assert.equal(node.sent.length, 0)
})

// Step 4: the chain refuses (operationNotPermitted), and the rules as they are now say why.
test('transfer: refused on chain (operationNotPermitted for the recipient): the reason, with the hash', async () => {
  const { error, node } = await attempt(UPEU_TRANSFER, {
    accounts: { [TEST_ACCOUNT]: ALLOWED_HOLDER },
    later: { afterSend: true, accounts: { [UPEU_GOVERNANCE]: DENIED } },
    outcome: rejection('UPEU', 'operationNotPermitted', { address: UPEU_GOVERNANCE, reason: 'recipient in deny list' })
  })
  isTransferError(error, R.RECIPIENT_ON_DENY_LIST)
  assert.equal(error.hash, '5e'.repeat(32), 'it was sent: its fee was charged')
  assert.equal(error.message, 'The chain refused the transfer: the recipient is on UPEU\'s deny list.')
  assert.equal(error.rejectReason.tag, 'TokenUpdateTransactionFailed', 'the chain\'s own reason is kept')
  assert.equal(node.sent.length, 1)
})

// Step 4: paused on chain.
test('transfer: refused on chain because the token was paused in that moment', async () => {
  const { error } = await attempt(UPEU_TRANSFER, {
    accounts: { [TEST_ACCOUNT]: ALLOWED_HOLDER },
    later: { afterSend: true, tokens: { UPEU: { paused: true } } },
    outcome: rejection('UPEU', 'operationNotPermitted', { reason: 'token operations paused' })
  })
  isTransferError(error, R.TOKEN_PAUSED)
  assert.equal(error.hash, '5e'.repeat(32))
})

// Step 4: the chain's other token refusals.
test('transfer: refused on chain for the balance, or a missing account', async () => {
  const balance = await attempt(UPEU_TRANSFER, {
    accounts: { [TEST_ACCOUNT]: ALLOWED_HOLDER },
    outcome: rejection('UPEU', 'tokenBalanceInsufficient', { availableBalance: 1, requiredBalance: 1000000 })
  })
  isTransferError(balance.error, R.INSUFFICIENT_TOKEN_BALANCE)
  const missing = await attempt(UPEU_TRANSFER, {
    accounts: { [TEST_ACCOUNT]: ALLOWED_HOLDER },
    outcome: rejection('UPEU', 'addressNotFound', { address: UPEU_GOVERNANCE })
  })
  isTransferError(missing.error, R.RECIPIENT_NOT_FOUND)
})

// Step 4: the rules as they are now do not say why: the chain's own words.
test('transfer: refused on chain, and the rules now do not say why: OPERATION_NOT_PERMITTED with the chain\'s words', async () => {
  const { error } = await attempt(UPEU_TRANSFER, {
    accounts: { [TEST_ACCOUNT]: ALLOWED_HOLDER },
    outcome: rejection('UPEU', 'operationNotPermitted', { address: UPEU_GOVERNANCE, reason: 'recipient in deny list' })
  })
  isTransferError(error, R.OPERATION_NOT_PERMITTED)
  assert.equal(error.message, `The chain refused the transfer: UPEU does not permit it for ${UPEU_GOVERNANCE} ("recipient in deny list").`)
})

// Step 4: anything else the chain says.
test('transfer: refused on chain for another reason: REJECTED, with the chain\'s reason kept', async () => {
  const { error } = await attempt({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1n }, { outcome: { tag: 'OutOfEnergy' } })
  isTransferError(error, R.REJECTED)
  assert.equal(error.message, 'The chain refused the transfer: it was rejected (OutOfEnergy).')
  assert.deepEqual(error.rejectReason, { tag: 'OutOfEnergy' })
})

// Sponsored transfers: step 1 when building, step 4 when submitting.
test('buildSponsorableTransfer: checked first, with the sponsor paying the fee', async () => {
  const poorSponsor = { ccd: '1', tokens: [] }
  const SPONSOR = '4kJZHvmLwMJjPp58ie7ZZirRkSZL1WLfcKbcrCdBAzweSj9fTU'
  const { error } = await attempt({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1n, sponsorAddress: SPONSOR },
    { accounts: { [SPONSOR]: poorSponsor } }, (account) => account.buildSponsorableTransfer({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1n, sponsorAddress: SPONSOR }))
  isTransferError(error, R.INSUFFICIENT_BALANCE)
  assert.equal(error.reasons[0].account, SPONSOR)
  assert.equal(error.message, 'The sponsor pays the fee of 5.572434 CCD but holds 0.000001 CCD.')
})

test('submitSponsored: refused on chain: the reason, for the transaction\'s own sender', async () => {
  const SPONSOR = UPEU_GOVERNANCE
  const transfer = { token: 'UPEU', recipient: UPEU_GOVERNANCE, amount: 1000000n, sponsorAddress: SPONSOR }
  const { error, node } = await attempt(transfer, {
    accounts: { [TEST_ACCOUNT]: ALLOWED_HOLDER },
    later: { afterSend: true, accounts: { [TEST_ACCOUNT]: { ...ALLOWED_HOLDER, tokens: [{ ...ALLOWED_HOLDER.tokens[0], moduleState: { allowList: false, denyList: false } }] } } },
    outcome: rejection('UPEU', 'operationNotPermitted', { address: TEST_ACCOUNT })
  }, async (account) => {
    const built = await account.buildSponsorableTransfer(transfer)
    const signed = await account.signAsSponsorSigned(await account.signAsAccountToBeSponsored(built)) // this test signs both
    return account.submitSponsored(signed)
  })
  isTransferError(error, R.SENDER_NOT_ON_ALLOW_LIST)
  assert.equal(error.reasons[0].account, TEST_ACCOUNT)
  assert.equal(node.sent.length, 1)
})

// Native CCD: WDK's TransactionError with INSUFFICIENT_BALANCE.
test('sendTransaction: too little CCD for the amount and the fee: WDK\'s INSUFFICIENT_BALANCE, before sending', async () => {
  const poor = { ccd: '1000000', tokens: [] }
  const { error, node } = await attempt(null, { accounts: { [TEST_ACCOUNT]: poor } },
    (account) => account.sendTransaction({ to: UPEU_GOVERNANCE, value: 1000000n }))
  assert.equal(error?.constructor, TransactionError, `${error?.name}: ${error?.message}`)
  assert.equal(error.reason, TransactionErrorReason.INSUFFICIENT_BALANCE)
  assert.equal(error.message, 'This account holds 1 CCD; the transfer needs 4.565504 CCD (1 plus a fee of 3.565504).')
  assert.equal(node.sent.length, 0)
})

// ---- where the checks before sending meet "a sent transaction is never lost" (Tether's rule M4) ----

// Step 4: refused on chain. The error says why, and keeps the hash and the fee paid.
test('transfer: refused on chain, the error keeps the hash, the reject reason and the fee paid', async () => {
  const outcome = rejection('TN', 'tokenBalanceInsufficient', { availableBalance: 1n, requiredBalance: 2n })
  const { error, node } = await attempt({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1000000n }, { outcome })
  isTransferError(error, R.INSUFFICIENT_TOKEN_BALANCE)
  assert.equal(error.hash, '5e'.repeat(32))
  assert.equal(error.rejectReason, outcome)
  assert.equal(error.fee, 4647253n)
  assert.equal(node.sent.length, 1)
})

// Step 1: not sent. No hash and no fee.
test('transfer: refused by the check, the error has no hash and no fee', async () => {
  const { error, node } = await attempt({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 0n })
  isTransferError(error, R.INVALID_AMOUNT)
  assert.equal(error.hash, null)
  assert.equal(error.fee, undefined)
  assert.equal(node.sent.length, 0)
})

/** A pretend node whose wait for finalization answers with `wait` instead. */
async function withWait (wait, call) {
  const node = tokenChain()
  node.waitForTransactionFinalization = wait
  const { account, dispose } = await testAccount(node)
  try {
    await call(account, node)
    return {}
  } catch (error) {
    return { error, node }
  } finally {
    dispose()
  }
}

// Step 4: the result cannot be read. The transfer may be on chain: it must not look like a refusal.
for (const [what, wait] of [
  ['the node fails while waiting', async () => { throw new Error('Received HTTP status code 502') }],
  ['the answer has no outcome', async () => ({})],
  ['a success has no fee', async () => ({ summary: { type: 'accountTransaction', transactionType: 'tokenUpdate' } })]
]) {
  test(`transfer: ${what}: TransactionResultUnknownError with the hash, not a transfer error`, async () => {
    const { error, node } = await withWait(wait, (a) => a.transfer({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1000000n }))
    assert.equal(error?.constructor, TransactionResultUnknownError)
    assert.equal(error.hash, '5e'.repeat(32))
    assert.equal(node.sent.length, 1)
  })
}

// A disposed account says so, whatever the checks would have found.
for (const [what, call] of [
  ['transfer', (a) => a.transfer({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 0n })],
  ['sendTransaction', (a) => a.sendTransaction({ to: UPEU_GOVERNANCE, value: 10n ** 18n })]
]) {
  test(`${what}: a disposed account is a DisposalError, before the node is asked`, async () => {
    const node = tokenChain()
    const { account, dispose } = await testAccount(node)
    account.dispose()
    try {
      await assert.rejects(call(account), (e) => e.constructor === DisposalError)
      assert.deepEqual(node.asked, [])
      assert.equal(node.sent.length, 0)
    } finally {
      dispose()
    }
  })
}

// The token's decimals gone between the check and the transfer (a node answering badly): nothing is sent or built.
for (const [what, message, call] of [
  ['transfer', /^transfer: could not determine PLT decimals/, (a) => a.transfer({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1000000n })],
  ['buildSponsorableTransfer', /^buildSponsorableTransfer: could not determine PLT decimals/, (a) => a.buildSponsorableTransfer({
    token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1000000n, sponsorAddress: UPEU_GOVERNANCE
  })]
]) {
  test(`${what}: decimals missing after the check are a WdkError, and nothing is sent`, async () => {
    const node = tokenChain({ accounts: { [UPEU_GOVERNANCE]: { ccd: '50000000000', tokens: [] } } })
    const getTokenInfo = node.getTokenInfo
    let reads = 0
    node.getTokenInfo = async (id) => {
      const info = await getTokenInfo(id)
      if (++reads > 2) delete info.state.decimals // the check reads the token twice: its rules, and its fee
      return info
    }
    const { account, dispose } = await testAccount(node)
    try {
      await assert.rejects(call(account), (e) => e.constructor === WdkError && message.test(e.message))
      assert.equal(node.sent.length, 0)
    } finally {
      dispose()
    }
  })
}

// Step 3: sending fails without the node refusing it. The transfer may have arrived: the error has its hash.
test('transfer: the connection drops while sending: TransactionResultUnknownError with the hash', async () => {
  const node = tokenChain()
  const dropped = new sdk.RpcError('Connection dropped', 'UNAVAILABLE')
  node.sendTransaction = async (signed) => { node.sent.push(signed); throw dropped }
  const { account, dispose } = await testAccount(node)
  try {
    let thrown
    await account.transfer({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1000000n }).catch((e) => { thrown = e })
    assert.equal(thrown?.constructor, TransactionResultUnknownError)
    assert.equal(thrown.hash, createHash('sha256').update(sdk.Transaction.serializeBlockItem(node.sent[0])).digest('hex'))
    assert.equal(thrown.cause, dropped)
  } finally {
    dispose()
  }
})

test('transfer: refused when sent: the node\'s own error, as nothing was sent', async () => {
  const node = tokenChain()
  const refused = new sdk.RpcError('Duplicate nonce', 'INVALID_ARGUMENT')
  node.sendTransaction = async () => { throw refused }
  const { account, dispose } = await testAccount(node)
  try {
    await assert.rejects(account.transfer({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1000000n }), (e) => e === refused)
  } finally {
    dispose()
  }
})

test('submitSponsored: the connection drops while sending: TransactionResultUnknownError with the hash', async () => {
  const node = tokenChain({ accounts: { [UPEU_GOVERNANCE]: { ccd: '50000000000', tokens: [] } } })
  const dropped = new sdk.RpcError('Connection dropped', 'UNAVAILABLE')
  node.sendTransaction = async (signed) => { node.sent.push(signed); throw dropped }
  const { account, dispose } = await testAccount(node)
  try {
    const built = await account.buildSponsorableTransfer({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1000000n, sponsorAddress: UPEU_GOVERNANCE })
    const complete = await account.signAsSponsorSigned(await account.signAsAccountToBeSponsored(built))
    let thrown
    await account.submitSponsored(complete).catch((e) => { thrown = e })
    assert.equal(thrown?.constructor, TransactionResultUnknownError)
    assert.equal(thrown.hash, createHash('sha256').update(sdk.Transaction.serializeBlockItem(node.sent[0])).digest('hex'))
  } finally {
    dispose()
  }
})

// CIS-2: the contract refuses in the moment between the check and the transfer. Nothing is sent.
test('transfer: a CIS-2 dry run that fails after the check is a WdkError, and nothing is sent', async () => {
  for (const [later, message] of [
    [{ tag: 'failure', reason: { tag: 'RejectedReceive' } }, 'CIS-2 transfer dry-run failed: RejectedReceive'],
    [{ tag: 'failure' }, 'CIS-2 transfer dry-run failed: see node']
  ]) {
    const node = tokenChain()
    const { account, dispose } = await testAccount(node)
    let runs = 0
    account._cis2QuoteTransfer = async () => ({ fee: 1n }) // the quote itself is covered by the live tests
    account._cis2Contract = async () => ({
      balanceOf: async () => 100n,
      dryRun: { transfer: async () => (++runs === 1 ? { tag: 'success', usedEnergy: { value: 1000n } } : later) }
    })
    try {
      await assert.rejects(account.transfer({ token: 'cis2:12754:0:01', recipient: UPEU_GOVERNANCE, amount: 5n }),
        (e) => e.constructor === WdkError && e.message === message)
      assert.equal(node.sent.length, 0)
    } finally {
      dispose()
    }
  }
})

// Step 4: a CIS-2 contract's refusal on chain, and the paying account short of CCD.
for (const [what, outcome, reason, message] of [
  ['a standard CIS-2 refusal, in words', { tag: 'RejectedReceive', rejectReason: -42000002 }, R.CONTRACT_REFUSED, 'the token\'s contract refused it: not enough of the token.'],
  ['a contract\'s own refusal, with its code', { tag: 'RejectedReceive', rejectReason: -7 }, R.CONTRACT_REFUSED, 'the token\'s contract refused it: code -7.'],
  ['too little CCD', { tag: 'AmountTooLarge' }, R.INSUFFICIENT_BALANCE, 'the paying account holds too little CCD.'],
  ['a token reason the module does not know', rejection('TN', 'somethingNew'), R.REJECTED, 'TN refused it (somethingNew).']
]) {
  test(`transfer: refused on chain: ${what}`, async () => {
    const { error } = await attempt({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1n }, { outcome })
    isTransferError(error, reason)
    assert.equal(error.message, `The chain refused the transfer: ${message}`)
    assert.deepEqual([error.hash, error.fee, error.rejectReason], ['5e'.repeat(32), 4647253n, outcome])
  })
}

// Sponsored transfers, in both signing orders: the transaction sent carries both signatures, and the result its hash.
for (const [order, first, second] of [
  ['the sender first', 'signAsAccountToBeSponsored', 'signAsSponsorSigned'],
  ['the sponsor first', 'signAsSponsorToBeSigned', 'signAsAccountPreSponsored']
]) {
  test(`submitSponsored: signed by ${order}: sent once, with both signatures`, async () => {
    const node = tokenChain()
    const { account, dispose } = await testAccount(node) // this test signs both
    try {
      const built = await account.buildSponsorableTransfer({ token: 'TN', recipient: UPEU_GOVERNANCE, amount: 1000000n, sponsorAddress: TEST_ACCOUNT })
      const complete = await account[second](await account[first](built))
      assert.deepEqual(await account.submitSponsored(complete), { hash: '5e'.repeat(32), fee: 4647253n })
      assert.equal(node.sent.length, 1)
      assert.deepEqual(Object.keys(node.sent[0].signatures), ['sender', 'sponsor'])
    } finally {
      dispose()
    }
  })
}
