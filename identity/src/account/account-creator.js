/**
 * Creating an account on chain from an identity: the checks made before anything is sent, "does it exist
 * already?", building the credential and sending it until the account is final.
 * Internal: IdentityManagerConcordium.createAccount hands each call on to this.
 *
 *   checks ─► address ─► exists? ──yes──► { created: false }  (nothing sent)
 *                           └─no──► build credential ─► send + wait ─► { created: true }
 */
import { ValueError } from '@tetherto/wdk-wallet'
import { AccountCreationError } from '../shared/errors.js'
import { requireIndex, requirePositive, IDENTITY_INDEX_HINT, CRED_NUMBER_HINT, MAX_CRED_NUMBER } from '../shared/inputs.js'
import { identityContent, hasExpired } from '../issuance/identity-object.js'
import { buildAccountCredential, accountAddressOf, ATTRIBUTE_NAMES } from './credential.js'
import { submitAndWait, DEFAULT_ACCOUNT_TIMEOUT_MS, DEFAULT_ACCOUNT_INTERVAL_MS } from './submission.js'

/**
 * The credential stays valid for the whole wait plus this margin, so it cannot expire while createAccount
 * is still waiting for it.
 */
const ACCOUNT_CREDENTIAL_MARGIN_MS = 2 * 60 * 1000

/**
 * createAccount's options, checked, with their defaults filled in. Throws a plain Error for invalid input.
 * @returns {{ providerIndex: number, identityIndex: number, credNumber: number, revealAttributes: string[],
 *   timeoutMs: number, intervalMs: number, signal?: AbortSignal }}
 */
export function readAccountOptions ({
  providerIndex, identityIndex, credNumber, revealAttributes = [],
  timeoutMs = DEFAULT_ACCOUNT_TIMEOUT_MS, intervalMs = DEFAULT_ACCOUNT_INTERVAL_MS, signal
} = {}) {
  requireIndex(providerIndex, 'providerIndex')
  requireIndex(identityIndex, 'identityIndex', IDENTITY_INDEX_HINT)
  requireIndex(credNumber, 'credNumber', CRED_NUMBER_HINT, MAX_CRED_NUMBER)
  requirePositive(timeoutMs, 'timeoutMs')
  requirePositive(intervalMs, 'intervalMs')
  if (!Array.isArray(revealAttributes) || !revealAttributes.every((name) => typeof name === 'string')) {
    throw new ValueError('revealAttributes must be an array of attribute names.')
  }
  return { providerIndex, identityIndex, credNumber, revealAttributes: [...new Set(revealAttributes)], timeoutMs, intervalMs, signal }
}

/** @typedef {import('../providers/identity-providers.js').default} IdentityProviders */
/** @typedef {import('../chain/chain-node.js').default} ChainNode */
/** @typedef {import('../shared/cryptography.js').ConcordiumKeyDerivation} ConcordiumKeyDerivation */
/** @typedef {import('../shared/cryptography.js').ConcordiumCryptography} ConcordiumCryptography */

/**
 * What an AccountCreator works with.
 *
 * @typedef {Object} AccountCreatorCollaborators
 * @property {IdentityProviders} providers - The identity provider list, checked against the chain.
 * @property {ChainNode} node - The wallet's node connection.
 * @property {() => ConcordiumKeyDerivation | Promise<ConcordiumKeyDerivation>} hdWallet - Returns the key derivation for the wallet's
 *   seed (throws DisposalError once the seed is disposed).
 * @property {ConcordiumCryptography} cryptography - The cryptography steps in use (Concordium's SDK, or a plug-in's).
 */

/**
 * Creates accounts from held identities: the checks made before anything is sent, then the credential built,
 * signed, sent, and followed until the account is final. Internal: IdentityManagerConcordium.createAccount uses it.
 */
export default class AccountCreator {
  #providers
  #node
  #hdWallet
  #cryptography // the cryptography steps in use (src/shared/cryptography.js)

  /**
   * Creates a new account creator.
   *
   * @param {AccountCreatorCollaborators} collaborators - What it works with.
   */
  constructor ({ providers, node, hdWallet, cryptography }) {
    this.#providers = providers
    this.#node = node
    this.#hdWallet = hdWallet
    this.#cryptography = cryptography
  }

  /**
   * Create account `request.credNumber` from `identityObject`. See IdentityManagerConcordium.createAccount.
   * @param {object} identityObject - the issued identity (as held)
   * @param {ReturnType<typeof readAccountOptions>} request - The checked options: the identity, the account number,
   *   the attributes to reveal, and how long and how often to wait.
   */
  async create (identityObject, request) {
    const { providerIndex, identityIndex, credNumber, revealAttributes, timeoutMs, intervalMs, signal } = request
    const identity = identityContent(identityObject, 'The identity held is in an unexpected format.')
    checkBeforeSending(identity, request)

    const provider = await this.#providers.get(providerIndex)
    const globalContext = await this.#node.globalContext()
    const hdWallet = await this.#hdWallet()
    const address = await accountAddressOf({ provider, globalContext, hdWallet, identityIndex, credNumber })
    // path: how the wallet package asks for this account, getAccountByPath('provider/identity/credNumber').
    const result = { providerIndex, identityIndex, credNumber, path: `${providerIndex}/${identityIndex}/${credNumber}`, address }

    // Already on chain (e.g. created before a restart): return it, send nothing.
    if (await this.#exists(address, signal)) return { ...result, created: false }

    const credential = await buildAccountCredential({
      provider,
      globalContext,
      hdWallet,
      idObject: identity,
      identityIndex,
      credNumber,
      revealAttributes,
      cryptography: this.#cryptography,
      expiry: new Date(Date.now() + timeoutMs + ACCOUNT_CREDENTIAL_MARGIN_MS)
    })
    const { transactionHash, blockHash } = await submitAndWait({
      node: this.#node, credential, timeoutMs, intervalMs, signal
    })
    return { ...result, created: true, transactionHash, blockHash }
  }

  /** Whether the account exists on chain; a node failure is an AccountCreationError (concordiumReason 'node'). */
  async #exists (address, signal) {
    try {
      if (signal?.aborted) throw new Error('cancelled')
      return await this.#node.accountExists(address)
    } catch (e) {
      if (signal?.aborted) {
        throw new AccountCreationError('Creating the account was cancelled before anything was sent.', { concordiumReason: 'cancelled', address })
      }
      throw new AccountCreationError(`The node could not say whether account ${address} exists: ${e.message}`,
        { concordiumReason: 'node', address, detail: e.message })
    }
  }
}

/** The checks made before anything is sent: each gives its own reason. */
function checkBeforeSending (identity, { credNumber, revealAttributes }) {
  const { validTo, maxAccounts, chosenAttributes } = identity.attributeList
  if (hasExpired(identity)) {
    throw new AccountCreationError(`The identity expired at the end of ${validTo.slice(0, 4)}-${validTo.slice(4)}: ` +
      'verify again for a new identity to create accounts.', { concordiumReason: 'identity-expired' })
  }
  if (credNumber >= maxAccounts) {
    throw new AccountCreationError(`This identity allows ${maxAccounts} accounts (credNumber 0 to ${maxAccounts - 1}); ` +
      `credNumber ${credNumber} is not one of them.`, { concordiumReason: 'max-accounts' })
  }
  const unknown = revealAttributes.find((name) => !ATTRIBUTE_NAMES.includes(name) || !(name in chosenAttributes))
  if (unknown !== undefined) {
    throw new AccountCreationError(`"${unknown}" is not an attribute this identity holds, so it cannot be revealed.`,
      { concordiumReason: 'unknown-attribute', detail: unknown })
  }
}
