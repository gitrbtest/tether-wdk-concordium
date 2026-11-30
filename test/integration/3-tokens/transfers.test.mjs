/**
 * Integration — money-moving transfers (WRITE tests). All gated behind WRITE=1
 * since each broadcasts a real transaction and spends testnet fees. Transfers
 * are to self, so token balances are unchanged.
 * Run with:  WRITE=1 npm run test:integration
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeManager, ACCOUNT_PATH, KNOWN_ADDRESS, PLT_TOKEN, CIS2_TOKEN, RUN_WRITE } from '../helpers.mjs'

/** The chain's own record of a sent transaction agrees with what the wallet returned. */
async function assertOnChain (account, { hash, fee }) {
  const receipt = await account.getTransaction(hash)
  assert.deepEqual([receipt.hash, receipt.finality, receipt.success, receipt.fee], [hash, 'final', true, fee])
}

test('native CCD transfer to self returns a hash and fee (WRITE=1)', { skip: !RUN_WRITE }, async () => {
  const m = makeManager()
  const a = await m.getAccountByPath(ACCOUNT_PATH)
  const r = await a.sendTransaction({ to: KNOWN_ADDRESS, value: 1n })
  const { fee } = await a.quoteSendTransaction({ to: KNOWN_ADDRESS, value: 1n })
  assert.equal(r.fee, fee, 'the quote should equal the actual fee')
  await assertOnChain(a, r)
  m.dispose()
})

test('PLT transfer: quote equals the actual fee (WRITE=1)', { skip: !RUN_WRITE }, async () => {
  const m = makeManager()
  const a = await m.getAccountByPath(ACCOUNT_PATH)
  const q = await a.quoteTransfer({ token: PLT_TOKEN, recipient: KNOWN_ADDRESS, amount: 1n })
  const r = await a.transfer({ token: PLT_TOKEN, recipient: KNOWN_ADDRESS, amount: 1n })
  await assertOnChain(a, r)
  assert.equal(q.fee, r.fee, 'PLT quote should equal the actual fee')
  m.dispose()
})

test('CIS-2 transfer: quote equals the actual fee (WRITE=1)', { skip: !RUN_WRITE }, async () => {
  const m = makeManager()
  const a = await m.getAccountByPath(ACCOUNT_PATH)
  const q = await a.quoteTransfer({ token: CIS2_TOKEN, recipient: KNOWN_ADDRESS, amount: 1n })
  const r = await a.transfer({ token: CIS2_TOKEN, recipient: KNOWN_ADDRESS, amount: 1n })
  await assertOnChain(a, r)
  assert.equal(q.fee, r.fee, 'CIS-2 quote should equal the actual fee')
  m.dispose()
})
