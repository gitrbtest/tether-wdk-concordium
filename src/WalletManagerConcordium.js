import WalletManager, { DisposalError, NotImplementedError, ValueError } from '@tetherto/wdk-wallet'
import * as sdk from '@concordium/web-sdk'
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs'
import WalletAccountConcordium, { AccountNotCreatedError } from './WalletAccountConcordium.js'
import { parseConfig } from './config.js'

import { validateIdentityCoordinates, validateCredNumber } from './identity-coordinates.js'

/** @typedef {import('./config.js').WalletManagerConcordiumConfig} WalletManagerConcordiumConfig */

/**
 * Which identity's accounts to recover, and how far to look.
 *
 * @typedef {Object} RecoverAccountsForIdentityOptions
 * @property {number} providerIndex - The identity provider's number.
 * @property {number} identityIndex - The identity's number with that provider.
 * @property {number} [startIndex] - The first account number to look for (default: 0).
 * @property {number} [gapLimit] - Stop after this many account numbers in a row have no account (default: 3).
 * @property {number} [maxIndex] - The last account number to look for (default: 50; at most 255).
 */

/**
 * The length of the seed Concordium's key derivation takes, in bytes: what a BIP-39 seed phrase becomes.
 *
 * @type {number}
 */
const SEED_BYTES = 64

/**
 * Concordium's wallet manager: Concordium accounts from a wallet's seed. An account is got by its path,
 * 'provider/identity/account' (Concordium's keys come from an identity provider's number, an identity's number and an
 * account number), and only once it exists on chain; the accounts of one identity can also be recovered from the seed.
 *
 * @example
 * const wallet = new WalletManagerConcordium(seedPhrase, CONCORDIUM_TESTNET_CONFIG)
 * const account = await wallet.getAccountByPath('0/0/0')
 */
export default class WalletManagerConcordium extends WalletManager {
  /**
   * Creates a new wallet manager from a seed.
   *
   * @param {string | Uint8Array} seed - A BIP-39 seed phrase, or the 64-byte seed it becomes.
   * @param {WalletManagerConcordiumConfig} config - The wallet configuration, e.g. CONCORDIUM_TESTNET_CONFIG.
   * @throws {ValueError} If the seed phrase is not valid, or a seed is not 64 bytes long (the message does not repeat
   *   the seed).
   * @throws {ValueError} If the configuration is missing or not valid (see `parseConfig`).
   */
  constructor (seed, config) {
    // The base accepts raw seeds of 16 to 64 bytes, but Concordium's SDK needs exactly 64, and its error
    // for any other length repeats the whole seed. Refuse it here, without the seed in the message.
    if (seed instanceof Uint8Array && seed.length !== SEED_BYTES) {
      throw new ValueError('The seed must be a BIP-39 seed phrase or a 64-byte seed.')
    }
    const parsed = parseConfig(config)
    super(seed, config) // base stores the seed + config
    /** @private */
    this._ccd = parsed
    /** @private */
    this._client = null // shared gRPC client (lazy)
    /** @private */
    this._global = null // cached cryptographic parameters
  }

  /** @private */
  get _seedHex () {
    if (!this.seed) throw new DisposalError('The wallet manager has been disposed.')
    return Buffer.from(this.seed).toString('hex')
  }

  /** @private */
  async _getClient () {
    if (!this._client) {
      const { host, port, secure } = this._ccd.grpcEndpoint
      this._client = new ConcordiumGRPCNodeClient(
        host, port, secure ? credentials.createSsl() : credentials.createInsecure()
      )
    }
    return this._client
  }

  /** @private */
  async _getGlobal () {
    if (!this._global) this._global = await (await this._getClient()).getCryptographicParameters()
    return this._global
  }

  /** @private */
  async _lookupAccountInfo (providerIndex, identityIndex, credNumber) {
    // The seed first: a disposed manager fails here, before any node is contacted.
    const seedHex = this._seedHex
    const global = await this._getGlobal()
    const onChainCommitmentKey = global?.onChainCommitmentKey ?? global?.value?.onChainCommitmentKey
    const wallet = sdk.ConcordiumHdWallet.fromHex(seedHex, this._ccd.derivationNetwork)
    const credentialId = sdk.CredentialRegistrationId.fromHexString(
      wallet.getCredentialId(providerIndex, identityIndex, credNumber, { onChainCommitmentKey }).toString('hex')
    )
    const client = await this._getClient()
    try {
      return await client.getAccountInfo(credentialId)
    } catch (error) {
      if (sdk.isRpcError(error) && error.code === 'NOT_FOUND') return undefined
      throw error
    }
  }

  /**
   * Returns the wallet account at a specific index. Not supported on Concordium: an account needs three numbers (its
   * identity provider, identity and account), so use `getAccountByPath`. It always throws.
   *
   * @param {number | string} [_index] - The account's index, or a signer's name (not used).
   * @param {Object} [_options] - Account options (not used).
   * @returns {Promise<never>} Never returns.
   * @throws {NotImplementedError} Always, as it is not supported on Concordium.
   */
  async getAccount (_index, _options) {
    throw new NotImplementedError('getAccount is not supported. Use getAccountByPath("provider/identity/credentialCounter").')
  }

  /**
   * Returns the wallet account at a specific derivation path. On Concordium the path is 'provider/identity/account' (the
   * identity provider's number, the identity's number and the account number, e.g. '0/0/3'), not a BIP-44 path. The
   * node is asked each time whether the account exists on chain; it is returned only if it does.
   *
   * @param {string} path - The account's path, 'provider/identity/account', in whole numbers with no leading zeros.
   * @param {Object} [_options] - Account options (not used: named signers are not supported).
   * @returns {Promise<WalletAccountConcordium>} The account.
   * @throws {ValueError} If the path is not 'provider/identity/account', or a number is outside Concordium's ranges (an
   *   account number above 255; a provider or identity number above 2147483647).
   * @throws {AccountNotCreatedError} If no account exists on chain at that path.
   * @throws {DisposalError} If the wallet manager has been disposed.
   * @throws {Error} If the node cannot be asked.
   */
  async getAccountByPath (path, _options = {}) {
    const value = String(path)
    // Require a canonical "provider/identity/cred" of non-negative integers with
    // no leading zeros and nothing extra — parseInt would accept sloppy input
    // like "1x" or " 1 ", which we reject here.
    if (!/^(0|[1-9]\d*)\/(0|[1-9]\d*)\/(0|[1-9]\d*)$/.test(value)) {
      throw new ValueError(`Invalid Concordium path "${path}". Use "provider/identity/cred", e.g. "0/0/3".`)
    }
    const [p, id, cred] = value.split('/').map(Number)
    if (![p, id, cred].every(Number.isSafeInteger)) {
      throw new ValueError(`Concordium path "${path}" exceeds the supported integer range.`)
    }
    // Within Concordium's ranges: outside them the SDK would silently reduce the number to another account's.
    try {
      validateIdentityCoordinates(p, id)
      validateCredNumber(cred, 'the account number (the last part)')
    } catch (e) {
      throw new ValueError(`Concordium path "${path}": ${e.message}`, { cause: e })
    }
    const info = await this._lookupAccountInfo(p, id, cred)
    if (!info) throw new AccountNotCreatedError(undefined, { path: value })
    return this._makeAccount(p, id, cred, info.accountAddress.toString())
  }

  /**
   * Returns the current fee rates. Not supported on Concordium: fees depend on each transaction's energy, so use the
   * accounts' quote methods (`quoteSendTransaction`, `quoteTransfer`). It always throws.
   *
   * @returns {Promise<never>} Never returns.
   * @throws {NotImplementedError} Always, as it is not supported on Concordium.
   */
  async getFeeRates () {
    throw new NotImplementedError('getFeeRates is not supported. Concordium uses energy-based fees; use transaction-specific quote methods.')
  }

  /**
   * Returns the protocol-level tokens (PLTs) on the network, by their ids (symbols), as the node lists them.
   *
   * @param {number} [limit] - The most ids to return (default: 50).
   * @returns {Promise<string[]>} The token ids, e.g. 'TN'.
   * @throws {Error} If the node cannot be asked.
   */
  async listTokens (limit = 50) {
    const client = await this._getClient()
    const ids = []
    for await (const t of client.getTokenList()) {
      ids.push(t?.id?.toString?.() ?? t?.tokenId?.toString?.() ?? String(t))
      if (ids.length >= limit) break
    }
    return ids
  }

  /**
   * Returns the accounts of one identity that exist on chain, found from the seed alone: each account number's address
   * is worked out from the seed, and the node is asked whether it exists. The search stops after `gapLimit` missing
   * account numbers in a row, or at `maxIndex`. A node failure other than "not found" fails the whole search, and no
   * account is returned until every lookup has succeeded.
   *
   * @param {RecoverAccountsForIdentityOptions} options - Which identity, and how far to look.
   * @returns {Promise<WalletAccountConcordium[]>} The accounts found, in account-number order.
   * @throws {ValueError} If a provider, identity or account number is outside Concordium's ranges.
   * @throws {DisposalError} If the wallet manager has been disposed.
   * @throws {Error} If the node cannot be asked.
   */
  async recoverAccountsForIdentity ({
    providerIndex,
    identityIndex,
    startIndex = 0,
    gapLimit = 3,
    maxIndex = 50
  } = {}) {
    validateIdentityCoordinates(providerIndex, identityIndex)
    validateCredNumber(startIndex, 'startIndex')
    validateCredNumber(maxIndex, 'maxIndex')
    const found = []
    let gap = 0
    for (let i = startIndex; i <= maxIndex && gap < gapLimit; i++) {
      const info = await this._lookupAccountInfo(providerIndex, identityIndex, i)
      if (!info) {
        gap++
        continue
      }
      found.push({ credNumber: i, address: info.accountAddress.toString() })
      gap = 0
    }
    // Do not create or register accounts until every lookup has succeeded.
    return Promise.all(found.map(({ credNumber, address }) =>
      this._makeAccount(providerIndex, identityIndex, credNumber, address)
    ))
  }

  /**
   * Disposes all wallet accounts, clearing secret material from memory: the accounts' keys are dropped, and the
   * manager's seed is zeroed and dropped. Getting an account afterwards throws `DisposalError`.
   */
  dispose () {
    super.dispose() // disposes tracked accounts
    // The base keeps the seed after dispose(), so zero the bytes and drop the reference here.
    if (this._seed instanceof Uint8Array) this._seed.fill(0)
    this._seed = undefined
    this._client = null
    this._global = null
  }

  /** @private */
  async _makeAccount (providerIndex, identityIndex, credNumber, address) {
    const wallet = sdk.ConcordiumHdWallet.fromHex(this._seedHex, this._ccd.derivationNetwork)
    const account = new WalletAccountConcordium({
      wallet,
      getClient: () => this._getClient(),
      getGlobal: () => this._getGlobal(),
      network: this._ccd.derivationNetwork,
      providerIndex,
      identityIndex,
      credNumber,
      address
    })
    // Track it so the inherited dispose() cleans it up.
    this._accounts[account.path] = account
    return account
  }
}
