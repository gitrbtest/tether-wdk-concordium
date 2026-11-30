/**
 * Which error each failure is (Tether's rule M3: reuse WDK's errors where one fits, extend WdkError otherwise).
 * One test per place the module refuses, each checking the error's class and its exact message:
 *   - invalid input (configuration, identity numbers, account path) → ValueError
 *   - an account made without a node connection                     → ProviderRequiredError
 *   - a token or contract answer the module cannot use               → WdkError (no narrower WDK error fits)
 *   - the module's own errors (AccountNotCreatedError, TransactionRejectedError) extend WdkError
 * No external services: the node is a fake, or no node is needed.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as plt from '@concordium/web-sdk/plt'
import { WdkError, ValueError, ProviderRequiredError } from '@tetherto/wdk-wallet'
import WalletManagerConcordium, {
  WalletAccountConcordium, AccountNotCreatedError, ConcordiumTransferError, TransactionRejectedError, CONCORDIUM_TESTNET_CONFIG
} from '../../index.js'
import { makeManager, ACCOUNT_PATH, TEST_SEED, KNOWN_ADDRESS } from '../helpers.mjs'

const RECIPIENT = '4kJZHvmLwMJjPp58ie7ZZirRkSZL1WLfcKbcrCdBAzweSj9fTU'

/** Checks that `fn` throws (or rejects with) exactly this class and this message. */
async function assertError (fn, ErrorClass, message) {
  let thrown
  try { await fn() } catch (e) { thrown = e }
  assert.notEqual(thrown, undefined, 'it should throw')
  assert.equal(thrown.constructor, ErrorClass)
  assert.equal(thrown.message, message)
}

const config = (fields) => () => new WalletManagerConcordium(TEST_SEED, fields)

// ---- invalid configuration → ValueError ----

test('a missing configuration is a ValueError', () => assertError(config(undefined), ValueError,
  'A configuration with useMainnetKeyDerivation and grpcUrl is required.'))

test('the old configuration names are a ValueError', () => assertError(
  config({ ...CONCORDIUM_TESTNET_CONFIG, network: 'testnet' }), ValueError,
  'config.network and config.endpoint are no longer supported. Use useMainnetKeyDerivation and grpcUrl.'))

test('a missing useMainnetKeyDerivation is a ValueError', () => assertError(
  config({ grpcUrl: CONCORDIUM_TESTNET_CONFIG.grpcUrl }), ValueError,
  'config.useMainnetKeyDerivation is required and must be a boolean.'))

test('a grpcUrl that is not an HTTP(S) URL is a ValueError', () => assertError(
  config({ ...CONCORDIUM_TESTNET_CONFIG, grpcUrl: 'not a url' }), ValueError,
  'config.grpcUrl must be an absolute HTTP(S) URL.'))

test('a grpcUrl with credentials is a ValueError', () => assertError(
  config({ ...CONCORDIUM_TESTNET_CONFIG, grpcUrl: 'https://user:secret@node.example:20000' }), ValueError,
  'config.grpcUrl must not contain credentials, query parameters, fragments, or a non-root path.'))

test('a grpcUrl with port 0 is a ValueError', () => assertError(
  config({ ...CONCORDIUM_TESTNET_CONFIG, grpcUrl: 'http://node.example:0' }), ValueError,
  'config.grpcUrl port must be between 1 and 65535.'))

// ---- invalid identity numbers → ValueError ----

async function recover (options) {
  const manager = makeManager()
  try { return await manager.recoverAccountsForIdentity(options) } finally { manager.dispose() }
}

test('a negative provider number is a ValueError', () => assertError(
  () => recover({ providerIndex: -1, identityIndex: 0 }), ValueError,
  'providerIndex is required and must be a non-negative safe integer.'))

test('a provider number above Concordium\'s range is a ValueError', () => assertError(
  () => recover({ providerIndex: 2 ** 31, identityIndex: 0 }), ValueError,
  'providerIndex must be at most 2147483647 (the largest Concordium\'s key derivation supports).'))

test('an account number above 255 is a ValueError', () => assertError(
  () => recover({ providerIndex: 0, identityIndex: 0, startIndex: 256 }), ValueError,
  'startIndex must be an integer from 0 to 255 (Concordium\'s account numbers under an identity).'))

// ---- invalid account path → ValueError ----

async function byPath (path) {
  const manager = makeManager()
  try { return await manager.getAccountByPath(path) } finally { manager.dispose() }
}

test('a malformed path is a ValueError', () => assertError(() => byPath('not/a/path'), ValueError,
  'Invalid Concordium path "not/a/path". Use "provider/identity/cred", e.g. "0/0/3".'))

test('a path number beyond the safe integer range is a ValueError', () => assertError(
  () => byPath('99999999999999999999/0/0'), ValueError,
  'Concordium path "99999999999999999999/0/0" exceeds the supported integer range.'))

test('a path outside Concordium\'s ranges is a ValueError', () => assertError(() => byPath('0/0/256'), ValueError,
  'Concordium path "0/0/256": the account number (the last part) must be an integer from 0 to 255 (Concordium\'s ' +
  'account numbers under an identity).'))

// ---- no node connection → ProviderRequiredError ----

test('an account made without a node connection is a ProviderRequiredError when it needs the node', () => {
  const account = new WalletAccountConcordium({ address: KNOWN_ADDRESS, providerIndex: 0, identityIndex: 0, credNumber: 0 })
  return assertError(() => account.getBalance(), ProviderRequiredError,
    'No node connection: get accounts from WalletManagerConcordium.')
})

// ---- a token or contract answer the module cannot use → WdkError ----

/** A fake node with one PLT whose information has no decimals (a valid token state otherwise). */
const nodeWithTokenWithoutDecimals = () => ({
  getTokenInfo: async (id) => ({
    id,
    state: { moduleState: plt.Cbor.encode({ name: 'Test token', metadata: { url: 'https://example.com/t.json' } }) }
  })
})

async function withAccount (setUp, act) {
  const manager = makeManager()
  try {
    const account = await manager.getAccountByPath(ACCOUNT_PATH)
    setUp(account)
    return await act(account)
  } finally {
    manager.dispose()
  }
}

const tokenWithoutDecimals = (account) => { account._getClient = async () => nodeWithTokenWithoutDecimals() }

test('a PLT quote without the token\'s decimals is a WdkError', () => assertError(
  () => withAccount(tokenWithoutDecimals, (a) => a.quoteTransfer({ token: 'TN', recipient: RECIPIENT, amount: 1n })),
  WdkError, 'quoteTransfer: could not determine PLT decimals.'))

test('a PLT transfer without the token\'s decimals is a WdkError', () => assertError(
  () => withAccount(tokenWithoutDecimals, (a) => a.transfer({ token: 'TN', recipient: RECIPIENT, amount: 1n })),
  WdkError, 'checkTransfer: could not determine PLT decimals.'))

test('a sponsorable PLT transfer without the token\'s decimals is a WdkError', () => assertError(
  () => withAccount(tokenWithoutDecimals, (a) => a.buildSponsorableTransfer({
    token: 'TN', recipient: RECIPIENT, amount: 1n, sponsorAddress: RECIPIENT
  })),
  WdkError, 'checkTransfer: could not determine PLT decimals.'))

/** A CIS-2 contract whose dry run of the transfer fails with this reason; both accounts exist and hold the token. */
const failingContract = (account) => {
  account._getClient = async () => ({ getAccountInfo: async () => ({}) })
  account._cis2Contract = async () => ({
    balanceOf: async () => 100n,
    dryRun: { transfer: async () => ({ tag: 'failure', reason: { tag: 'RejectedReceive' } }) }
  })
}

test('a CIS-2 transfer whose dry run fails is a ConcordiumTransferError (a WdkError), from the check before sending', async () => {
  let thrown
  await withAccount(failingContract, (a) => a.transfer({ token: 'cis2:12754:0:01', recipient: RECIPIENT, amount: 1n }))
    .catch((e) => { thrown = e })
  assert.equal(thrown?.constructor, ConcordiumTransferError)
  assert.equal(thrown instanceof WdkError, true)
  assert.equal(thrown.reason, 'CONTRACT_REFUSED')
  assert.equal(thrown.message, 'The token\'s contract would refuse this transfer: RejectedReceive.')
  assert.equal(thrown.hash, null)
})

test('a CIS-2 quote whose dry run fails is a WdkError', () => assertError(
  () => withAccount(failingContract, (a) => a.quoteTransfer({ token: 'cis2:12754:0:01', recipient: RECIPIENT, amount: 1n })),
  WdkError, 'CIS-2 quote dry-run failed: RejectedReceive'))

// ---- the module's own errors extend WdkError ----

test('AccountNotCreatedError is a WdkError', () => {
  const e = new AccountNotCreatedError(KNOWN_ADDRESS)
  assert.equal(Object.getPrototypeOf(AccountNotCreatedError), WdkError)
  assert.equal(e instanceof WdkError, true)
  assert.equal(e.name, 'AccountNotCreatedError')
})

test('TransactionRejectedError is a WdkError', () => {
  const e = new TransactionRejectedError('ab'.repeat(32), { tag: 'AmountTooLarge' })
  assert.equal(Object.getPrototypeOf(TransactionRejectedError), WdkError)
  assert.equal(e instanceof WdkError, true)
  assert.equal(e.name, 'TransactionRejectedError')
})
