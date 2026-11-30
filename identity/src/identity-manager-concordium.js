import { bytesToHex } from '@noble/hashes/utils'
import { DisposalError, ValueError } from '@tetherto/wdk-wallet'
import IdentityManager, { IdentityError, IdentityErrorReason } from '@tetherto/wdk-wallet/identity'
import { parseIdentityConfig } from './shared/config.js'
import { requireIndex, requireRedirectUri, toSeedBytes } from './shared/inputs.js'
import HeldIdentities from './shared/held-identities.js'
import IdentityProviders from './providers/identity-providers.js'
import ChainNode from './chain/chain-node.js'
import IdentityIssuance from './issuance/identity-issuance.js'
import IdentityRecovery from './recovery/identity-recovery.js'
import IdentityProofs from './proofs/identity-proofs.js'
import { identityContent, summaryOf } from './issuance/identity-object.js'
import { IdentityStorageError } from './shared/errors.js'
import { networkLabel, exportText, readExport } from './storage/identity-export.js'
import AccountCreator, { readAccountOptions } from './account/account-creator.js'
import { isSignedByProvider } from './issuance/identity-signature.js'
import { readCryptography } from './shared/cryptography.js'

/** @typedef {import('@tetherto/wdk-wallet/identity').VerificationStart} VerificationStart */
/** @typedef {import('@concordium/web-sdk').VerifiablePresentationV1} ConcordiumPresentation */
/** @typedef {import('./shared/cryptography.js').ConcordiumCryptography} ConcordiumCryptography */
/** @typedef {import('./proofs/proof-request.js').AnyProofRequest} AnyProofRequest */

/**
 * A Concordium identity, as the manager's methods refer to it.
 *
 * @typedef {Object} ConcordiumIdentityReference
 * @property {number} providerIndex - The identity provider's number on the network.
 * @property {number} identityIndex - The wallet's identity number with that provider (0, 1, 2 …).
 */

/**
 * A provider the user can verify with: the proposed `IdentityProvider`, plus whose identities it issues.
 *
 * @typedef {Object} ConcordiumIdentityProvider
 * @property {string} id - The provider's number on the network, as text (as `startVerification` takes it).
 * @property {string} name - The provider's display name.
 * @property {'person' | 'company'} kind - 'company' for a provider of company identities (Business ID), otherwise
 *   'person'.
 * @property {string} [description] - A short description, when the provider publishes one.
 * @property {string} [url] - The provider's website, when it publishes one.
 */

/**
 * An identity's summary: the proposed `IdentitySummary`, plus how many accounts the identity allows. No personal data.
 *
 * @typedef {Object} ConcordiumIdentitySummary
 * @property {ConcordiumIdentityReference} identity - The identity's reference.
 * @property {string} provider - The issuing provider's number, as `getProviders` gives its id.
 * @property {Date} [createdAt] - The start of the month the identity was issued in.
 * @property {Date} [validTo] - The end of the month the identity is valid to.
 * @property {number} maxAccounts - How many accounts can be created from the identity.
 * @property {ConcordiumAccountAddress[]} [accounts] - The identity's accounts on chain (from `recover`).
 */

/**
 * An account's path and address.
 *
 * @typedef {Object} ConcordiumAccountAddress
 * @property {string} path - The account's path, '<provider>/<identity>/<account>', as `getAccountByPath` takes it.
 * @property {string} address - The account's address on chain.
 */

/**
 * An account found on chain.
 *
 * @typedef {Object} FoundAccount
 * @property {number} credNumber - The account's number under the identity (0, 1, 2 …).
 * @property {string} address - The account's address on chain.
 * @property {string} path - The account's path, '<provider>/<identity>/<account>', as `getAccountByPath` takes it.
 */

/**
 * An account created (or found already there) from an identity.
 *
 * @typedef {Object} CreatedAccount
 * @property {number} providerIndex - The identity provider's number on the network.
 * @property {number} identityIndex - The wallet's identity number with that provider.
 * @property {number} credNumber - The account's number under the identity.
 * @property {string} path - The account's path, as `getAccountByPath` takes it.
 * @property {string} address - The account's address on chain; it exists when this returns.
 * @property {boolean} created - False if the account already existed (then nothing was sent).
 * @property {string} [transactionHash] - The transaction that created the account, when it was created.
 * @property {string} [blockHash] - The finalized block the account was created in, when it was created.
 */

/**
 * One identity `recoverAll` got back.
 *
 * @typedef {Object} RecoveredIdentity
 * @property {number} providerIndex - The identity provider's number on the network.
 * @property {number} identityIndex - The wallet's identity number with that provider.
 * @property {ConcordiumIdentitySummary} summary - The identity's summary.
 * @property {FoundAccount[] | null} accounts - Its accounts on chain, or null if they could not be looked up.
 */

/**
 * Something `recoverAll` could not do.
 *
 * @typedef {Object} RecoveryProblem
 * @property {number} providerIndex - The identity provider's number on the network.
 * @property {number | null} identityIndex - The identity number, or null when the provider itself could not be used.
 * @property {Error} error - What went wrong.
 */

/**
 * What `recoverAll` found.
 *
 * @typedef {Object} RecoverAllResult
 * @property {RecoveredIdentity[]} identities - Every identity got back, held and ready to export.
 * @property {RecoveryProblem[]} problems - What could not be done; the other providers were still asked.
 */

/**
 * The identity manager's configuration.
 *
 * @typedef {Object} ConcordiumIdentityManagerConfig
 * @property {boolean} useMainnetKeyDerivation - Derive keys as on mainnet (true) or testnet (false), as the Concordium
 *   wallet module does.
 * @property {Record<string, unknown>[]} identityProviders - The identity provider list, in the shape of the
 *   wallet-proxy's /v2/ip_info (the module never fetches it).
 * @property {Record<string, unknown>} node - The wallet's Concordium node client from `@concordium/web-sdk` (the module
 *   never opens a connection).
 * @property {typeof fetch} [fetch] - The HTTP implementation for the identity providers (default: the global fetch).
 * @property {Partial<ConcordiumCryptography>} [cryptography] - Cryptography steps to use instead of Concordium's
 *   JavaScript SDK, e.g. Concordium's native library on a phone (default: the SDK).
 */

const R = IdentityErrorReason

/**
 * Checks an identity reference.
 *
 * @param {ConcordiumIdentityReference} identity - The reference to check.
 * @returns {ConcordiumIdentityReference} The reference's two numbers.
 * @throws {ValueError} If it is not `{ providerIndex, identityIndex }` with two whole numbers.
 */
function readIdentity (identity) {
  const { providerIndex, identityIndex } = identity ?? {}
  if (!Number.isSafeInteger(providerIndex) || !Number.isSafeInteger(identityIndex)) {
    throw new ValueError('An identity is referred to as { providerIndex, identityIndex }.')
  }
  return { providerIndex, identityIndex }
}

/**
 * Reads a provider id, as `getProviders` gives it (its number on the network, as text or a number).
 *
 * @param {string | number} provider - The provider's id.
 * @returns {number} The provider's number.
 * @throws {ValueError} If it is not a provider id.
 */
function readProvider (provider) {
  if (!/^\d+$/.test(String(provider ?? ''))) {
    throw new ValueError(`The provider must be one of getProviders()' ids, e.g. '0' (got ${JSON.stringify(provider)}).`)
  }
  return Number(provider)
}

/**
 * The two numbers of an identity reference, checked by the step that uses them.
 *
 * @param {ConcordiumIdentityReference} identity - The identity's reference.
 * @returns {{ providerIndex: number, identityIndex: number }} Its provider and identity numbers.
 */
function numbersOf (identity) {
  const { providerIndex, identityIndex } = identity ?? {}
  return { providerIndex, identityIndex }
}

/**
 * The options that were given (undefined ones left out).
 *
 * @param {Record<string, unknown>} options - The options.
 * @returns {Record<string, unknown>} The ones that are not undefined.
 */
const defined = (options) => Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined))

/**
 * Turns a Concordium month ('202609', YYYYMM) into the first or the last moment of that month (UTC).
 *
 * @param {string} yyyymm - The month, as Concordium identities give it.
 * @param {boolean} [end] - The last moment of the month instead of the first (default: false).
 * @returns {Date | undefined} The moment, or undefined if the month is not given.
 */
function monthDate (yyyymm, end = false) {
  if (typeof yyyymm !== 'string' || !/^\d{6}$/.test(yyyymm)) return undefined
  const year = Number(yyyymm.slice(0, 4))
  const month = Number(yyyymm.slice(4, 6))
  return end ? new Date(Date.UTC(year, month, 1) - 1) : new Date(Date.UTC(year, month - 1, 1))
}

/**
 * Turns the module's internal identity summary into the summary its methods return.
 *
 * @param {{ providerIndex: number, identityIndex: number, createdAt: string, validTo: string, maxAccounts: number }} summary -
 *   The internal summary.
 * @returns {ConcordiumIdentitySummary} The summary the methods return.
 */
function wdkSummary (summary) {
  return {
    identity: { providerIndex: summary.providerIndex, identityIndex: summary.identityIndex },
    provider: String(summary.providerIndex),
    createdAt: monthDate(summary.createdAt),
    validTo: monthDate(summary.validTo, true),
    maxAccounts: summary.maxAccounts
  }
}

// How the manager is built (internal):
//
//   IdentityManagerConcordium   seed (from WDK), dispose, the public methods
//     ├─ IdentityIssuance   request link, collect + ownership check        (issuance/)
//     ├─ IdentityRecovery   get an identity back with the seed alone        (recovery/)
//     ├─ IdentityProofs     answer a website's question with a proof        (proofs/)
//     ├─ HeldIdentities     the identities held in memory, as bytes        (shared/)
//     ├─ identity-export    the exported form (plain JSON, NOT encrypted)   (storage/)
//     └─ AccountCreator     checks, "exists?", build, send + wait           (account/)

/**
 * Concordium's identity manager: a wallet's Concordium identities, from the wallet's own seed. It verifies the user
 * with an identity provider, exports the identity for the wallet's secure storage (as plain text, NOT encrypted) and
 * imports it again, creates accounts from it, finds identities and accounts again from the seed alone, and proves facts
 * to websites. Besides the identity interface proposed for WDK, it has Concordium's own steps, each taking the identity
 * first as the interface's methods do: `recoverIdentity`, `recoverAll`, `findAccounts`, `nextIdentityIndex`, `nextCredNumber` and
 * `accountsThatCanAnswer`.
 *
 * @example
 * const wdk = new WDK(seedPhrase)
 *   .registerIdentity('concordium', IdentityManagerConcordium, { ...CONCORDIUM_TESTNET_IDENTITY_CONFIG, identityProviders, node })
 * const identities = wdk.getIdentity('concordium')
 */
export default class IdentityManagerConcordium extends IdentityManager {
  /**
   * Creates a new identity manager. WDK creates it with its own seed (`wdk.registerIdentity`).
   *
   * @param {string | Uint8Array} seed - The wallet's BIP-39 seed phrase, or its 64-byte seed.
   * @param {ConcordiumIdentityManagerConfig} config - The identity manager's configuration, e.g.
   *   `{ ...CONCORDIUM_TESTNET_IDENTITY_CONFIG, identityProviders, node }`.
   * @throws {ValueError} If the seed phrase is not valid, or the seed is not 64 bytes.
   * @throws {ValueError} If the configuration is missing a field or has one in the wrong shape.
   */
  constructor (seed, config) {
    const {
      fetch: fetchFn = (url, options) => fetch(url, options), cryptography, ...identityConfig
    } = config ?? {}
    if ('store' in identityConfig) {
      throw new ValueError('The store option is gone: the package no longer stores identities. Use exportIdentity to get ' +
        'the identity as text to keep your own way, and importIdentity to hold it again.')
    }
    const parsed = parseIdentityConfig(config === undefined ? undefined : identityConfig) // validated before the seed is touched
    const seedBytes = toSeedBytes(seed) // a phrase or a 64-byte seed
    super(seedBytes, parsed) // the base keeps its own copy of the seed, erased on dispose
    seedBytes.fill(0)

    /** @private */
    this._cryptography = readCryptography(cryptography) // the plug-in's steps, or Concordium's JavaScript SDK
    /** @private */
    this._fetch = fetchFn
    const fetchVia = (url, options) => this._fetch(url, options)
    const node = new ChainNode(this._config.node) // the wallet's own node connection
    const providers = new IdentityProviders(this._config.identityProviders, { node }) // checked against the chain on first use
    const hdWallet = () => this._hdWallet // the helpers never see the seed itself (the result may be a promise)
    const cryptographySteps = this._cryptography

    /** @private */
    this._providers = providers
    /** @private */
    this._published = new Map(this._config.identityProviders.map((entry) => [entry.ipInfo?.ipIdentity, entry.ipInfo?.ipDescription ?? {}]))
    /** @private */
    this._held = new HeldIdentities()
    const network = this._config.derivationNetwork
    const isSigned = (input) => this._isSignedByProvider(input)
    /** @private */
    this._issuance = new IdentityIssuance({ providers, node, fetch: fetchVia, hdWallet, held: this._held, network, isSigned, cryptography: cryptographySteps })
    /** @private */
    this._recovery = new IdentityRecovery({ providers, node, fetch: fetchVia, hdWallet, held: this._held, network, isSigned, cryptography: cryptographySteps })
    /** @private */
    this._proofs = new IdentityProofs({
      node,
      hdWallet,
      held: this._held,
      network: this._config.derivationNetwork,
      cryptography: cryptographySteps,
      findAccounts: (options) => this._recovery.findAccounts(options),
      providers
    })
    /** @private */
    this._accounts = new AccountCreator({ providers, node, hdWallet, cryptography: cryptographySteps })
  }

  /**
   * Disposes the identity manager, erasing its copy of the seed and any identity it holds from memory. Later calls
   * throw `DisposalError`; a second `dispose()` does nothing.
   */
  dispose () {
    if (this.disposed) return
    super.dispose() // zeroes the seed; then the manager's own state, as Tether's guide asks
    this._held.zeroAll()
  }

  /**
   * Checks that an identity is genuine: its provider's signature fits it exactly as it is (nothing changed since it
   * was issued). Every identity collected, recovered or imported must pass it before it is held.
   *
   * @protected
   * @param {Record<string, unknown>} input - The identity's content, its provider, its identity number, and what the
   *   check needs to rebuild the identity's commitments (key derivation, the network's parameters, the cryptography).
   * @returns {Promise<boolean>} True if the provider's signature fits the identity.
   */
  async _isSignedByProvider (input) {
    return isSignedByProvider(input)
  }

  /** @private */
  _requireNotDisposed () {
    if (this.disposed) throw new DisposalError('The identity manager has been disposed.')
  }

  /** @private */
  get _hdWallet () {
    this._requireNotDisposed()
    return this._cryptography.deriveKeys(bytesToHex(this._seed), this._config.derivationNetwork)
  }

  /**
   * Returns the identity providers the user can verify with: those that publish a verification page. Each is checked
   * against the chain's record of providers first; a provider whose keys differ from it is left out.
   *
   * @returns {Promise<ConcordiumIdentityProvider[]>} The identity providers, each with its id (its number on the
   *   network), name, kind (a person's or a company's identities), and description and website when it publishes them.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {IdentityError} With reason CHAIN_ERROR if the chain's record of providers cannot be read from the node.
   */
  async getProviders () {
    this._requireNotDisposed()
    return (await this._providers.list())
      .filter((p) => p.issuanceStart) // a provider with no verification page cannot be verified with
      .map((p) => {
        const { description, url } = this._published.get(p.index) ?? {}
        return {
          id: String(p.index),
          name: p.display ?? p.name,
          kind: p.kind,
          ...(description ? { description } : {}),
          ...(url ? { url } : {})
        }
      })
  }

  /**
   * Starts the verification of a new identity with a provider: builds the identity request from the wallet's seed,
   * and the link to the provider's page. Nothing is sent to the provider until the user opens the page; the provider
   * sends the user back to `returnUrl` with its reply, for `completeVerification`.
   *
   * @param {Object} options - The verification's options.
   * @param {string | number} options.provider - The provider's id, from `getProviders` (its number on the network).
   * @param {string} options.returnUrl - Where the provider sends the user back to: an absolute URL, passed on exactly as
   *   given (an app's own scheme too).
   * @param {number} [options.identityIndex] - The identity number to use (default: the next free one with this
   *   provider, as `nextIdentityIndex` gives it).
   * @returns {Promise<VerificationStart>} The provider's page for the user to open, and the new identity's reference.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {ValueError} If the provider id, the return address or the identity number is missing or not valid.
   * @throws {IdentityProviderError} If the provider is not in the list, or publishes no verification page.
   * @throws {IdentityRecoveryError} If the next free identity number cannot be found (the provider cannot be asked).
   * @throws {IdentityError} With reason CHAIN_ERROR if the node could not be asked for the network's parameters.
   */
  async startVerification (options) {
    this._requireNotDisposed()
    const { provider, returnUrl, identityIndex } = options ?? {}
    const providerIndex = readProvider(provider)
    requireRedirectUri(returnUrl, 'returnUrl') // where the provider sends the user back to
    const index = identityIndex ?? await this.nextIdentityIndex(providerIndex)
    const { issuanceUrl } = await this._issuance.createRequest({ providerIndex, identityIndex: index, redirectUri: returnUrl })
    return { url: issuanceUrl, identity: { providerIndex, identityIndex: index } }
  }

  /**
   * Collects an identity once the provider has verified the user: reads the provider's reply, then waits until the
   * provider has issued (or refused) the identity. The identity is checked to belong to this seed and to be as its
   * provider issued it, and is then held, ready to export and to create accounts from. To carry on after an app
   * restart, keep the reference and the reply, and call this on a new manager from the same seed.
   *
   * @param {ConcordiumIdentityReference} identity - The identity's reference, from `startVerification`.
   * @param {string} reply - The address the provider sent the user back to, including its reply after '#'.
   * @param {Object} [options] - The wait's options.
   * @param {number} [options.timeoutMs] - How long to wait for the provider, in milliseconds (default: 900000, 15
   *   minutes).
   * @param {number} [options.intervalMs] - How long between asking the provider, in milliseconds (default: 3000).
   * @param {AbortSignal} [options.signal] - Cancels the wait.
   * @returns {Promise<ConcordiumIdentitySummary>} The identity's summary.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {ValueError} If the reference is not `{ providerIndex, identityIndex }`, or the reply holds neither the
   *   provider's answer nor its error.
   * @throws {IdentityIssuanceError} If the provider reported an error or refused, the wait timed out or was cancelled,
   *   or what came back is not a genuine identity for this seed.
   * @throws {IdentityError} With reason CHAIN_ERROR if the node could not be asked for the network's parameters or
   *   the chain's record of providers.
   */
  async completeVerification (identity, reply, { timeoutMs, intervalMs, signal } = {}) {
    this._requireNotDisposed()
    return wdkSummary(await this._issuance.collect(reply, { ...readIdentity(identity), ...defined({ timeoutMs, intervalMs, signal }) }))
  }

  /**
   * Finds the user's identities and their accounts again from the seed alone (e.g., on a new device). Every identity
   * found is held, ready to export. A provider that publishes no recovery address is skipped, an identity that is not
   * genuine is never held, and an identity whose accounts could not be looked up comes back without `accounts`.
   *
   * @returns {Promise<ConcordiumIdentitySummary[]>} The identities found, each with its accounts.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {IdentityError} With reason PROVIDER_ERROR if a provider could not be asked part way (the list would be
   *   incomplete); trying again may help.
   * @throws {IdentityError} With reason CHAIN_ERROR if the node could not be asked for the network's parameters or
   *   the chain's record of providers.
   */
  async recover () {
    this._requireNotDisposed()
    const { identities, problems } = await this.recoverAll()
    const found = new Set(identities.map((x) => `${x.providerIndex}/${x.identityIndex}`))
    const notAsked = problems.filter((p) => p.identityIndex !== null && p.error?.concordiumReason !== 'not-genuine' &&
      !found.has(`${p.providerIndex}/${p.identityIndex}`))
    if (notAsked.length) {
      const which = notAsked.map((p) => `provider ${p.providerIndex} (${p.error?.message ?? p.error})`).join('; ')
      throw new IdentityError(`Not every identity could be looked for: ${which}. Try again.`,
        { reason: R.PROVIDER_ERROR, cause: notAsked[0].error })
    }
    return identities.map(({ summary, accounts }) => ({
      ...summary, ...(accounts ? { accounts: accounts.map(({ path, address }) => ({ path, address })) } : {})
    }))
  }

  /**
   * Gets one identity back from its provider with the seed alone (e.g., on a new device), by its number: no
   * verification and no browser. The identity is checked to belong to this seed and to be genuine, and is then held.
   *
   * @param {ConcordiumIdentityReference} identity - The identity to get back.
   * @param {Object} [options] - The recovery's options.
   * @param {AbortSignal} [options.signal] - Cancels the request.
   * @returns {Promise<ConcordiumIdentitySummary | null>} The identity's summary, or null if the provider has none for it.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {ValueError} If a number is missing or out of range.
   * @throws {IdentityProviderError} If the provider is not in the list, or publishes no recovery address.
   * @throws {IdentityRecoveryError} If the provider answered with an error, could not be reached, returned an identity
   *   that is not this seed's or not genuine, or the request was cancelled.
   * @throws {IdentityError} With reason CHAIN_ERROR if the node could not be asked for the network's parameters or
   *   the chain's record of providers.
   */
  async recoverIdentity (identity, { signal } = {}) {
    this._requireNotDisposed()
    const summary = await this._recovery.recover({ ...numbersOf(identity), ...defined({ signal }) })
    return summary ? wdkSummary(summary) : null
  }

  /**
   * Finds an identity's accounts on chain, read-only: each account's address comes from the seed (account 0, 1, 2 …)
   * and the node says whether it exists. The search stops after `gap` missing numbers in a row, or at the identity's
   * `maxAccounts` when it is held. Works without the identity itself.
   *
   * @param {ConcordiumIdentityReference} identity - The identity whose accounts to find.
   * @param {Object} [options] - The search's options.
   * @param {number} [options.gap] - How many missing account numbers in a row end the search (default: 3).
   * @param {AbortSignal} [options.signal] - Cancels the search.
   * @returns {Promise<FoundAccount[]>} The accounts found, in order.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {ValueError} If a number is missing or out of range.
   * @throws {IdentityProviderError} If the provider is not in the list.
   * @throws {IdentityRecoveryError} If the node could not be asked, or the search was cancelled.
   * @throws {IdentityError} With reason CHAIN_ERROR if the node could not be asked for the network's parameters or
   *   the chain's record of providers.
   */
  async findAccounts (identity, { gap, signal } = {}) {
    this._requireNotDisposed()
    return this._recovery.findAccounts({ ...numbersOf(identity), ...defined({ gap, signal }) })
  }

  /**
   * Returns the identity number for a new identity with a provider: one after the highest this wallet has with it, or
   * 0, found by asking the provider's recovery address for identity 0, 1, 2 … Nothing is kept or changed.
   *
   * @param {string | number} provider - The provider's id, from `getProviders` (its number on the network).
   * @param {Object} [options] - The search's options.
   * @param {number} [options.gap] - How many missing identity numbers in a row end the search (default: 3).
   * @param {AbortSignal} [options.signal] - Cancels the search.
   * @returns {Promise<number>} The identity number for a new identity.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {ValueError} If the provider id is missing or not valid.
   * @throws {IdentityProviderError} If the provider is not in the list, or publishes no recovery address.
   * @throws {IdentityRecoveryError} If the provider answered with an error, could not be reached, or the search was
   *   cancelled.
   * @throws {IdentityError} With reason CHAIN_ERROR if the node could not be asked for the network's parameters or
   *   the chain's record of providers.
   */
  async nextIdentityIndex (provider, { gap, signal } = {}) {
    this._requireNotDisposed()
    return this._recovery.nextIdentityIndex({ providerIndex: readProvider(provider), ...defined({ gap, signal }) })
  }

  /**
   * Returns the account number for a new account under an identity: one after the highest account it has on chain (as
   * `findAccounts` finds them), or 0. Read-only.
   *
   * @param {ConcordiumIdentityReference} identity - The identity the new account would be for.
   * @param {Object} [options] - The search's options.
   * @param {number} [options.gap] - How many missing account numbers in a row end the search (default: 3).
   * @param {AbortSignal} [options.signal] - Cancels the search.
   * @returns {Promise<number>} The account number for a new account.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {ValueError} If a number is missing or out of range.
   * @throws {IdentityProviderError} If the provider is not in the list.
   * @throws {IdentityRecoveryError} If the node could not be asked, or the search was cancelled.
   * @throws {IdentityError} With reason CHAIN_ERROR if the node could not be asked for the network's parameters or
   *   the chain's record of providers.
   */
  async nextCredNumber (identity, { gap, signal } = {}) {
    this._requireNotDisposed()
    return this._recovery.nextCredNumber({ ...numbersOf(identity), ...defined({ gap, signal }) })
  }

  /**
   * Proves facts to a website from the identity itself, without naming an account (where the chain allows it), or,
   * with `credNumber`, from one of the identity's accounts. The answer is Concordium's version 1 proof, tied to the
   * question's anchor on chain. Nothing is built if the answer would not be true or not acceptable to the question.
   *
   * @param {ConcordiumIdentityReference} identity - The identity that answers, or whose account answers.
   * @param {AnyProofRequest} request - The website's question (Concordium's VerificationRequestV1), as it arrived.
   * @param {Object} [options] - The proof's options.
   * @param {number} [options.credNumber] - Answer from this account of the identity, instead of the identity itself.
   * @param {Record<string, string>} [options.context] - What the question asks the wallet to fill in besides the
   *   anchor's block, e.g. `{ ResourceID: 'shop.example' }`.
   * @returns {Promise<ConcordiumPresentation>} The answer, for the website to check; `JSON.stringify` it to send it.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {ValueError} If a number is missing or out of range, or `context` is not what the question asks for.
   * @throws {ProofError} If the question is not valid, its anchor is not on chain or does not record it, the identity
   *   is not held or has expired, its provider is not accepted, it cannot truly answer, the answer would come from
   *   where the question does not allow, or the node could not be asked.
   * @throws {IdentityError} With reason CHAIN_ERROR if the node could not be asked for the network's parameters or
   *   the chain's record of providers.
   */
  async prove (identity, request, { credNumber, context } = {}) {
    this._requireNotDisposed()
    return this._proofs.prove({ ...numbersOf(identity), request, ...defined({ credNumber, context }) })
  }

  /**
   * Returns the identity's accounts on chain that can answer a website's question: none if the question does not
   * accept answers from an account, or the identity cannot truly answer it. Read-only.
   *
   * @param {ConcordiumIdentityReference} identity - The identity whose accounts may answer.
   * @param {AnyProofRequest} request - The website's question, as `prove` takes it.
   * @param {Object} [options] - The search's options.
   * @param {number} [options.gap] - How many missing account numbers in a row end the search (default: 3).
   * @param {AbortSignal} [options.signal] - Cancels the search.
   * @returns {Promise<FoundAccount[]>} The accounts that can answer.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {ProofError} If the question is not valid, or the identity is not held.
   * @throws {ValueError} If a number is missing or out of range.
   * @throws {IdentityRecoveryError} If the node could not be asked about the accounts, or the search was cancelled.
   * @throws {IdentityError} With reason CHAIN_ERROR if the node could not be asked for the network's parameters or
   *   the chain's record of providers.
   */
  async accountsThatCanAnswer (identity, request, { gap, signal } = {}) {
    this._requireNotDisposed()
    return this._proofs.accountsThatCanAnswer({ ...numbersOf(identity), request, ...defined({ gap, signal }) })
  }

  /**
   * Gets every identity and its accounts back from the seed alone, in one call: for each provider with a recovery
   * address, identity 0, 1, 2 … until `identityGap` numbers in a row have none, each with its accounts. Every
   * identity found is held, expired ones too. A provider that cannot be asked is noted in `problems`, and the others
   * are still asked.
   *
   * @param {Object} [options] - The search's options.
   * @param {number[]} [options.providerIndexes] - Only these providers (default: every provider with a recovery address).
   * @param {number} [options.identityGap] - How many missing identity numbers in a row end the search, per provider
   *   (default: 3).
   * @param {number} [options.accountGap] - How many missing account numbers in a row end the search, per identity
   *   (default: 3).
   * @param {AbortSignal} [options.signal] - Cancels the whole search.
   * @returns {Promise<RecoverAllResult>} The identities found, and what could not be done.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {IdentityRecoveryError} If the search was cancelled.
   * @throws {IdentityError} With reason CHAIN_ERROR if the node could not be asked for the network's parameters or
   *   the chain's record of providers.
   */
  async recoverAll (options) {
    this._requireNotDisposed()
    const { identities, problems } = await this._recovery.recoverAll(options)
    return { identities: identities.map((found) => ({ ...found, summary: wdkSummary(found.summary) })), problems }
  }

  /**
   * Exports an identity, for the wallet to keep in its own secure storage. The result is sensitive: keep it like the
   * seed phrase. It is plain JSON text holding the person's verified details, NOT encrypted (it holds no keys).
   *
   * @param {ConcordiumIdentityReference} identity - The identity's reference.
   * @returns {Promise<string>} The exported identity (the format is in docs/storage-format.md).
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {ValueError} If a number is missing or out of range.
   * @throws {IdentityError} With reason IDENTITY_NOT_FOUND if no identity is held for these numbers.
   */
  async exportIdentity (identity) {
    this._requireNotDisposed()
    const { providerIndex, identityIndex } = numbersOf(identity)
    requireIndex(providerIndex, 'providerIndex')
    requireIndex(identityIndex, 'identityIndex')
    const identityObject = this._held.require(providerIndex, identityIndex)
    return exportText(this._config.derivationNetwork, { providerIndex, identityIndex, identityObject })
  }

  /**
   * Imports an identity exported earlier, after checking it belongs to this seed (its public key is the one this seed
   * gives for that provider and identity number) and is genuine (its provider's signature fits it as it is).
   *
   * @param {string} exported - The exported identity.
   * @returns {Promise<ConcordiumIdentitySummary>} The identity's summary.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {IdentityStorageError} If the text cannot be read (concordiumReason 'unreadable'), belongs to another seed
   *   ('not-yours'), or was changed or forged ('not-genuine').
   * @throws {IdentityError} With reason CHAIN_ERROR if the node could not be asked for the network's parameters or
   *   the chain's record of providers.
   */
  async importIdentity (exported) {
    this._requireNotDisposed()
    const network = networkLabel(this._config.derivationNetwork)
    const record = readExport(exported)
    if (record.network !== network) {
      throw new IdentityStorageError(`This exported identity is for ${record.network}, not ${network}.`, { concordiumReason: 'unreadable' })
    }
    const content = identityContent(record.identityObject, 'This exported identity is in an unexpected format.',
      (message) => new IdentityStorageError(message, { concordiumReason: 'unreadable' }))
    const expected = await this._issuance.expectedIdCredPub(record.providerIndex, record.identityIndex)
    if (content.preIdentityObject.idCredPub !== expected) {
      throw new IdentityStorageError(`This identity does not belong to this wallet for provider ${record.providerIndex}, ` +
        `identity ${record.identityIndex}.`, { concordiumReason: 'not-yours' })
    }
    // And it is genuine: its provider's signature fits it exactly as it is (nothing changed since it was issued).
    if (!await this._issuance.isGenuine(content, record.providerIndex, record.identityIndex)) {
      throw new IdentityStorageError(`This identity (provider ${record.providerIndex}, identity ${record.identityIndex}) ` +
        'is not as its provider issued it: its signature does not fit (changed or damaged text, or a forged identity).', { concordiumReason: 'not-genuine' })
    }
    this._held.hold(record.providerIndex, record.identityIndex, record.identityObject)
    return wdkSummary(summaryOf(content, record.providerIndex, record.identityIndex))
  }

  /**
   * Creates an account from an identity, on chain, and returns once it is final. Nothing about the person is shown on
   * the account unless named in `revealAttributes`. If the account already exists, it is returned with
   * `created: false` and nothing is sent. Creating an account costs no fee.
   *
   * @param {ConcordiumIdentityReference} identity - The identity's reference.
   * @param {Object} [options] - The account's options.
   * @param {number} [options.index] - Which account of the identity to create (default: the next free one, as
   *   `nextCredNumber` gives it).
   * @param {string[]} [options.revealAttributes] - Attributes to show publicly on the account (default: none).
   * @param {number} [options.timeoutMs] - How long to wait for the account to be final, in milliseconds (default:
   *   300000); it may still be created after.
   * @param {number} [options.intervalMs] - How long between status checks, in milliseconds (default: 2000).
   * @param {AbortSignal} [options.signal] - Cancels the wait.
   * @returns {Promise<CreatedAccount>} The account's path and address, and how it was created.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {ValueError} If a number or an option is missing, out of range or of the wrong type.
   * @throws {IdentityError} With reason IDENTITY_NOT_FOUND if the identity is not held.
   * @throws {IdentityRecoveryError} Without `index`: if the node could not be asked for the next free account number.
   * @throws {AccountCreationError} If the identity has expired, has no accounts left, or does not hold an attribute
   *   to reveal (nothing is sent); or if the chain refused the account, it was not final in time, the wait was
   *   cancelled, or the node could not be asked.
   * @throws {IdentityError} With reason CHAIN_ERROR if the node could not be asked for the network's parameters or
   *   the chain's record of providers.
   */
  async createAccount (identity, { index, ...options } = {}) {
    this._requireNotDisposed()
    // In order, before anything is asked of the network: the inputs (an account number only if one is given), then
    // the identity; only then is the next free account number looked up, if none was given.
    const request = readAccountOptions({ ...options, ...numbersOf(identity), credNumber: index ?? 0 }) // defaults filled in
    const identityObject = this._held.require(request.providerIndex, request.identityIndex) // the identity it is for
    const credNumber = index ?? await this.nextCredNumber(numbersOf(identity))
    return this._accounts.create(identityObject, { ...request, credNumber }) // checks → exists? → build → send
  }
}
