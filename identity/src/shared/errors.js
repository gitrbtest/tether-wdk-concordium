import { IdentityError, IdentityErrorReason } from '@tetherto/wdk-wallet/identity'

// The package's errors. Each is the proposed `IdentityError`: its `reason` is the proposed interface's (`IdentityErrorReason`, the same for
// every chain), and `concordiumReason` says more precisely what happened on Concordium (e.g. 'max-accounts').

/**
 * What an `IdentityIssuanceError` carries besides its message.
 *
 * @typedef {Object} IdentityIssuanceErrorInfo
 * @property {'provider-error' | 'rejected' | 'timeout' | 'cancelled' | 'not-genuine' | 'not-yours'} concordiumReason - What
 *   happened on Concordium.
 * @property {string} [code] - The provider's error code, when it gave one.
 * @property {string} [detail] - What the provider said, when it said anything.
 * @property {unknown} [cause] - The underlying error, when there is one.
 */

/**
 * What an `IdentityRecoveryError` carries besides its message.
 *
 * @typedef {Object} IdentityRecoveryErrorInfo
 * @property {'provider-error' | 'not-yours' | 'not-genuine' | 'network' | 'node' | 'cancelled'} concordiumReason - What
 *   happened on Concordium.
 * @property {number} [status] - The provider's HTTP status, when it answered.
 * @property {string} [detail] - What the provider or the node said, when anything.
 * @property {unknown} [cause] - The underlying error, when there is one.
 */

/**
 * What a `ProofError` carries besides its message.
 *
 * @typedef {Object} ProofErrorInfo
 * @property {'invalid-request' | 'unknown-attribute' | 'not-held' | 'identity-expired' | 'provider-not-accepted'
 *   | 'cannot-prove' | 'node' | 'account-only' | 'identity-only' | 'anchor-not-found' | 'anchor-mismatch' | 'anchor-failed'
 *   | 'outcome-unknown'} concordiumReason - What happened on Concordium.
 * @property {string} [detail] - More detail, e.g. the attribute named or the node's words.
 * @property {string} [transactionHash] - The anchor's transaction hash (hex), once it may be on chain.
 * @property {unknown} [cause] - The underlying error, when there is one.
 */

/**
 * What an `AccountCreationError` carries besides its message.
 *
 * @typedef {Object} AccountCreationErrorInfo
 * @property {'identity-expired' | 'max-accounts' | 'unknown-attribute' | 'rejected' | 'expired' | 'timeout' | 'cancelled'
 *   | 'outcome-unknown' | 'node'} concordiumReason - What happened on Concordium.
 * @property {string} [address] - The new account's address, when known.
 * @property {string} [transactionHash] - The credential's transaction hash (hex), known before it is sent.
 * @property {string} [detail] - More detail, e.g. the node's words or the unknown attribute's name.
 * @property {unknown} [cause] - The underlying error, when there is one.
 */

/**
 * What an `IdentityStorageError` carries besides its message.
 *
 * @typedef {Object} IdentityStorageErrorInfo
 * @property {'unreadable' | 'not-yours' | 'not-genuine'} concordiumReason - Why the exported identity is not taken back.
 * @property {unknown} [cause] - The underlying error, when there is one.
 */

/**
 * The proposed identity error reasons, by name.
 *
 * @type {typeof IdentityErrorReason}
 */
const R = IdentityErrorReason

/** The proposed reason for a Concordium reason: `map[concordiumReason]`, or `map['*']`. */
const wdkReason = (map, concordiumReason) => map[concordiumReason] ?? map['*']

/** The proposed reason for each of IdentityIssuanceError's Concordium reasons. */
const IDENTITY_ISSUANCE_ERROR_REASONS = {
  rejected: R.VERIFICATION_REJECTED, 'not-genuine': R.VERIFICATION_REJECTED, 'not-yours': R.VERIFICATION_REJECTED, '*': R.PROVIDER_ERROR
}

/** The proposed reason for each of IdentityRecoveryError's Concordium reasons. */
const IDENTITY_RECOVERY_ERROR_REASONS = { 'not-yours': R.IDENTITY_NOT_FOUND, node: R.CHAIN_ERROR, '*': R.PROVIDER_ERROR }

/** The proposed reason for each of ProofError's Concordium reasons. */
const PROOF_ERROR_REASONS = {
  'invalid-request': R.INVALID_REQUEST,
  'unknown-attribute': R.INVALID_REQUEST,
  'anchor-not-found': R.INVALID_REQUEST,
  'anchor-mismatch': R.INVALID_REQUEST,
  'anchor-failed': R.INVALID_REQUEST,
  'outcome-unknown': R.CHAIN_ERROR,
  'not-held': R.IDENTITY_NOT_FOUND,
  'identity-expired': R.IDENTITY_EXPIRED,
  node: R.CHAIN_ERROR,
  '*': R.CANNOT_PROVE
}

/** The proposed reason for each of AccountCreationError's Concordium reasons. */
const ACCOUNT_CREATION_ERROR_REASONS = {
  'identity-expired': R.IDENTITY_EXPIRED,
  'max-accounts': R.ACCOUNT_LIMIT_REACHED,
  'unknown-attribute': R.INVALID_REQUEST,
  '*': R.CHAIN_ERROR
}

/** The proposed reason for each of IdentityStorageError's Concordium reasons. */
const IDENTITY_STORAGE_ERROR_REASONS = { '*': R.IDENTITY_NOT_FOUND }

/**
 * Thrown when an identity provider cannot be used: it is not in the provider list, its published data is
 * incomplete, or its keys (or its anonymity revokers' keys) differ from the chain's record. Carries the index.
 */
export class IdentityProviderError extends IdentityError {
  /**
   * Creates a new identity provider error.
   *
   * @param {string} message - The error's message.
   * @param {number} [providerIndex] - The provider's index, when the error is about one provider.
   */
  constructor (message, providerIndex) {
    super(message, { reason: R.PROVIDER_ERROR })
    this.name = 'IdentityProviderError'
    this.providerIndex = providerIndex
  }
}

/**
 * Thrown when an identity is not issued: the provider reported an error,
 * rejected the verification, or the wait timed out or was cancelled; or the identity collected is not genuine
 * (`not-genuine`: its provider's signature does not fit it).
 * `concordiumReason` says which; `code` and `detail` carry what the provider said, if anything.
 */
export class IdentityIssuanceError extends IdentityError {
  /**
   * Creates a new identity issuance error.
   *
   * @param {string} message - The error's message.
   * @param {IdentityIssuanceErrorInfo} [info] - What happened, and what the provider said.
   */
  constructor (message, { concordiumReason, code, detail, cause } = {}) {
    super(message, { reason: wdkReason(IDENTITY_ISSUANCE_ERROR_REASONS, concordiumReason), ...(cause ? { cause } : {}) })
    this.name = 'IdentityIssuanceError'
    /** What happened on Concordium, more precisely than the proposed `reason`. */
    this.concordiumReason = concordiumReason
    this.code = code
    this.detail = detail
  }
}

/**
 * Thrown when an identity cannot be recovered from its provider. If the provider has no such identity,
 * recovery returns null instead of throwing. `concordiumReason` says what went wrong:
 * - provider-error: the provider answered with an error, or with something that is not an identity
 *   (`status` and `detail` carry what it said)
 * - not-yours: the provider returned an identity that does not belong to this wallet's seed
 * - not-genuine: the provider returned an identity its signature does not fit (not kept)
 * - network: the provider could not be reached (after a few tries)
 * - node: finding accounts, the Concordium node could not be asked (`detail` has what it said)
 * - cancelled: the wallet cancelled it (its AbortSignal)
 */
export class IdentityRecoveryError extends IdentityError {
  /**
   * Creates a new identity recovery error.
   *
   * @param {string} message - The error's message.
   * @param {IdentityRecoveryErrorInfo} [info] - What happened, and what the provider or the node said.
   */
  constructor (message, { concordiumReason, status, detail, cause } = {}) {
    super(message, { reason: wdkReason(IDENTITY_RECOVERY_ERROR_REASONS, concordiumReason), ...(cause ? { cause } : {}) })
    this.name = 'IdentityRecoveryError'
    /** What happened on Concordium, more precisely than the proposed `reason`. */
    this.concordiumReason = concordiumReason
    this.status = status
    this.detail = detail
  }
}

/**
 * Thrown when a proof cannot be asked for or made. `concordiumReason` says why:
 * - invalid-request: the website's request is not one the package understands (it says what is wrong)
 * - unknown-attribute: the request names an attribute an identity does not have
 * - not-held: no identity is held for that provider and identity number (verify, load or recover it first)
 * - identity-expired: the identity has expired; websites refuse its proofs (Concordium reports them as expired):
 *   the person verifies again for a new identity
 * - provider-not-accepted: the request does not accept identities from this account's provider
 * - cannot-prove: the identity's details do not satisfy the request (e.g. under the age asked for); nothing is
 *   built, so a wallet never produces a false proof
 * - node: the Concordium node could not be asked (`detail` has what it said): recording a question (requestFor, before
 *   the anchor is sent: nothing sent),
 *   checking an answer (checkPresentation), or answering a question (its anchor and the network's parameters are
 *   read from the node). A refused answer is not an error: checkPresentation returns ok: false with the reasons
 * - account-only: the question accepts answers from an account only, not from the identity itself; answer from one
 *   of the identity's accounts (prove's credNumber)
 * - identity-only: the question accepts answers from the identity itself only, not from an account; answer without
 *   a credNumber
 * - anchor-not-found: the question's anchor is not on chain, or not final yet (`detail`: 'absent',
 *   'received' or 'committed'); just after the website sent it, try again in a few seconds
 * - anchor-mismatch: the anchor is on chain but does not record this question (it was changed after
 *   the website recorded it, or the anchor is another transaction); do not answer
 * - anchor-failed (the website's side): recording the question on chain failed: the node refused the
 *   anchor (nothing sent), or it was rejected on chain (e.g. not enough CCD for the fee; `detail` says, and
 *   `transactionHash` names it: its fee was paid)
 * - outcome-unknown (the website's side): the anchor was sent, or sending it failed in a way that does not say
 *   whether it arrived, and whether it is final is not known (`transactionHash` names it): look it up before
 *   recording the question again
 * Carries the anchor's `transactionHash` once it may be on chain.
 */
export class ProofError extends IdentityError {
  /**
   * Creates a new proof error.
   *
   * @param {string} message - The error's message.
   * @param {ProofErrorInfo} [info] - What happened, and the anchor's hash when it may be on chain.
   */
  constructor (message, { concordiumReason, detail, transactionHash, cause } = {}) {
    super(message, { reason: wdkReason(PROOF_ERROR_REASONS, concordiumReason), ...(cause ? { cause } : {}) })
    this.name = 'ProofError'
    /** What happened on Concordium, more precisely than the proposed `reason`. */
    this.concordiumReason = concordiumReason
    this.detail = detail
    /** The anchor's transaction hash (hex), once it may be on chain ('anchor-failed' on chain, 'outcome-unknown'). */
    this.transactionHash = transactionHash
  }
}

/**
 * Thrown when an account is not created from an identity. `concordiumReason` says why. Found before anything is sent:
 * - 'identity-expired': the identity's validTo month has passed (verify again for a new identity)
 * - 'max-accounts': the account number is not below the identity's maxAccounts
 * - 'unknown-attribute': an attribute to reveal is not one the identity holds (`detail` names it)
 * While sending and waiting:
 * - rejected: the node refused the credential, or it was finalized without creating the account (`detail` says)
 * - expired: the credential was not included on chain before its expiry time
 * - timeout: the wait ended before the account was final; it may still be created (ask again)
 * - cancelled: the wait was cancelled; if the credential was sent, the account may still be created
 * - outcome-unknown: the credential was sent, or sending it failed in a way that does not say whether it arrived,
 *   and the node could then not be asked, or answered unexpectedly (`detail` has what it said); the account may
 *   still be created (ask again with the same account number)
 * Before anything is sent:
 * - node: the Concordium node could not be asked (`detail` has what it said); nothing was sent
 * Carries the new account's `address` and the `transactionHash` when they are known.
 */
export class AccountCreationError extends IdentityError {
  /**
   * Creates a new account creation error.
   *
   * @param {string} message - The error's message.
   * @param {AccountCreationErrorInfo} [info] - What happened, the account's address and the credential's hash.
   */
  constructor (message, { concordiumReason, address, transactionHash, detail, cause } = {}) {
    super(message, { reason: wdkReason(ACCOUNT_CREATION_ERROR_REASONS, concordiumReason), ...(cause ? { cause } : {}) })
    this.name = 'AccountCreationError'
    /** What happened on Concordium, more precisely than the proposed `reason`. */
    this.concordiumReason = concordiumReason
    this.address = address
    this.transactionHash = transactionHash
    this.detail = detail
  }
}

/**
 * Thrown when importIdentity cannot take an exported identity back. `concordiumReason` says why:
 * - unreadable: not an exported identity, for another network, changed or damaged, or an unknown format version
 * - not-yours: an exported identity that does not belong to this wallet's seed phrase
 * - not-genuine: its provider's signature does not fit it (changed since it was issued, or forged)
 */
export class IdentityStorageError extends IdentityError {
  /**
   * Creates a new identity storage error.
   *
   * @param {string} message - The error's message.
   * @param {IdentityStorageErrorInfo} [info] - Why the exported identity is not taken back.
   */
  constructor (message, { concordiumReason, cause } = {}) {
    super(message, { reason: wdkReason(IDENTITY_STORAGE_ERROR_REASONS, concordiumReason), ...(cause ? { cause } : {}) })
    this.name = 'IdentityStorageError'
    /** What happened on Concordium, more precisely than the proposed `reason`. */
    this.concordiumReason = concordiumReason
  }
}
