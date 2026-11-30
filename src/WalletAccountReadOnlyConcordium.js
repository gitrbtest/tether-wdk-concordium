import {
  WalletAccountReadOnly, NotImplementedError, InvalidTokenError, NoSuchElementError, ProviderError, ProviderErrorReason,
  TransferError, TransferErrorReason, ValueError, WdkError
} from '@tetherto/wdk-wallet'
import * as sdk from '@concordium/web-sdk'
import * as plt from '@concordium/web-sdk/plt'
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs'
import { parseConfig } from './config.js'

/** @typedef {import('@tetherto/wdk-wallet').Transaction} Transaction */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferOptions} TransferOptions */
/** @typedef {import('@tetherto/wdk-wallet').TransferResult} TransferResult */
/** @typedef {typeof import('@concordium/web-sdk')} ConcordiumSdk */
/** @typedef {import('@concordium/web-sdk').AccountInfo} AccountInfo */
/** @typedef {import('@concordium/web-sdk').BlockItemStatus} BlockItemStatus */
/** @typedef {import('@concordium/web-sdk').BlockItemSummary} BlockItemSummary */
/** @typedef {import('@concordium/web-sdk').ConcordiumGRPCClient} ConcordiumGRPCClient */
/** @typedef {import('@concordium/web-sdk').CIS2Contract} CIS2Contract */
/** @typedef {import('@concordium/web-sdk').RejectReason} RejectReason */
/** @typedef {import('@concordium/web-sdk/plt').Token.Type} PltToken */
/** @typedef {import('./config.js').WalletManagerConcordiumConfig} WalletManagerConcordiumConfig */

/**
 * A CIS-2 token's metadata: the URL its contract publishes, and the JSON document found there.
 *
 * @typedef {Object} Cis2Metadata
 * @property {string} url - The metadata URL the token's contract publishes on chain.
 * @property {Record<string, unknown>} metadata - The JSON document at that URL (name, symbol, decimals …).
 */

/**
 * A node connection to share with an account, instead of opening its own.
 *
 * @typedef {Object} SharedNodeConnection
 * @property {() => Promise<ConcordiumGRPCClient>} [getClient] - Returns the Concordium node client to use (without it, the
 *   configuration's node is used).
 * @property {typeof fetch} [fetch] - The HTTP function for CIS-2 metadata documents (default: the global fetch).
 */

/**
 * A token identifier, read: a protocol-level token (PLT) by its symbol, or a CIS-2 token by its contract and token id.
 *
 * @typedef {Object} TokenRef
 * @property {'plt' | 'cis2'} kind - Whether the token is a protocol-level token or a CIS-2 contract token.
 * @property {string} [symbol] - The PLT's symbol, e.g. 'TN' (for a PLT).
 * @property {bigint} [index] - The CIS-2 contract's index (for a CIS-2 token).
 * @property {bigint} [subindex] - The CIS-2 contract's subindex (for a CIS-2 token).
 * @property {string} [tokenId] - The CIS-2 token id, as hex; empty for a single-token contract (for a CIS-2 token).
 */

/**
 * The error a Concordium account is reported with when it does not exist on chain yet.
 */
export class AccountNotCreatedError extends WdkError {
  /**
   * Creates a new account-not-created error.
   *
   * @param {string} [address] - The Base58 address of the account, when known.
   * @param {Object} [options] - Where the account was looked for.
   * @param {string} [options.path] - The account path ('provider/identity/account') that has no account on chain.
   */
  constructor (address, { path } = {}) {
    const account = path === undefined ? (address ?? '(derived)') : `at path "${path}"`
    super(`Concordium account ${account} does not exist on-chain yet. ` +
          'It must be created via identity + credential onboarding first.')
    this.name = 'AccountNotCreatedError'
    this.address = address
    this.path = path
  }
}

/**
 * The error a CIS-2 token's metadata is reported with when the document at its metadata URL cannot be used: the server
 * cannot be reached, answers with an HTTP error, or sends something that is not a JSON object. The URL comes from the
 * token's contract on chain, so it is on the error.
 */
export class Cis2MetadataError extends WdkError {
  /**
   * Creates a new CIS-2 metadata error.
   *
   * @param {string} message - The error's message.
   * @param {Object} options - The error's details.
   * @param {string} options.url - The metadata URL the token's contract publishes.
   * @param {number} [options.status] - The server's HTTP status, when it answered.
   * @param {unknown} [options.cause] - The underlying error, when there is one.
   */
  constructor (message, { url, status, cause }) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'Cis2MetadataError'
    this.url = url
    this.status = status
  }
}

/**
 * A token's rules, as the chain holds them. For a PLT: whether it is paused, and whether it keeps an allow list (only
 * accounts on it may send or receive) and a deny list (accounts on it may not). A CIS-2 token has no standard rules (its
 * contract decides when transferring), so every rule is null.
 *
 * @typedef {Object} TokenRules
 * @property {'plt' | 'cis2'} kind - Whether the token is a protocol-level token or a CIS-2 contract token.
 * @property {string} token - The token's identifier, e.g. 'UPEU' (as the chain spells it) or 'cis2:12754:0:01'.
 * @property {string | null} name - The token's name.
 * @property {number | null} decimals - The token's number of decimals.
 * @property {bigint | null} totalSupply - The token's total supply, in base units.
 * @property {boolean | null} paused - Whether the token is paused: no transfers until its issuer resumes it.
 * @property {boolean | null} allowList - Whether the token keeps an allow list.
 * @property {boolean | null} denyList - Whether the token keeps a deny list.
 * @property {boolean | null} mintable - Whether more of the token can be made.
 * @property {boolean | null} burnable - Whether the token can be destroyed.
 * @property {string | null} governanceAccount - The account that manages the token (its lists, pausing).
 * @property {string | null} metadataUrl - The URL of the token's metadata.
 */

/**
 * One account's standing with a token.
 *
 * @typedef {Object} TokenAccountStatus
 * @property {string} token - The token's identifier.
 * @property {string} address - The account's Base58 address.
 * @property {boolean} exists - Whether the account is on chain.
 * @property {bigint} balance - The account's balance, in the token's base units (0 for an account not on chain).
 * @property {boolean | null} onAllowList - Whether the account is on the allow list; null if the token keeps none.
 * @property {boolean | null} onDenyList - Whether the account is on the deny list; null if the token keeps none.
 */

/**
 * The options to check a token transfer.
 *
 * @typedef {Object} CheckTransferOptions
 * @property {string} token - The token: a PLT symbol, or 'cis2:<index>:<subindex>:<tokenIdHex>'.
 * @property {string} recipient - The recipient's Base58 address.
 * @property {number | bigint | string} amount - The amount, in the token's base units.
 * @property {string} [sponsorAddress] - For a sponsored transfer: the sponsor, who pays the fee.
 */

/**
 * One reason a token transfer cannot happen.
 *
 * @typedef {Object} TransferProblem
 * @property {string} reason - The reason (a ConcordiumTransferErrorReason value).
 * @property {string} message - The reason in plain words.
 * @property {string} [account] - The Base58 address of the account it concerns.
 */

/**
 * What a transfer check found.
 *
 * @typedef {Object} TransferCheck
 * @property {boolean} ok - True if nothing was found that would refuse the transfer.
 * @property {TransferProblem[]} reasons - Every problem found.
 * @property {bigint | null} fee - The fee, in microCCD, when it could be worked out (for a sponsored transfer, what the
 *   sponsor would pay).
 */

/**
 * WDK's standard transaction receipt, with Concordium's block reference.
 *
 * @typedef {Object} ConcordiumTransactionReceipt
 * @property {string} hash - The transaction's hash.
 * @property {'pending' | 'final'} finality - 'pending' (received, or in a block not yet final) or 'final'.
 * @property {boolean} [success] - Once final: false if the chain rejected the transaction (its fee was still charged).
 * @property {number} [block] - Once final: the block's height.
 * @property {bigint} [fee] - Once final: the fee, in microCCD; for a sponsored transaction, what the sponsor paid.
 * @property {string} [blockHash] - Once final: the block's hash.
 */

/**
 * Why a token transfer cannot happen: WDK's own transfer reasons, plus Concordium's token rules.
 *
 *   INSUFFICIENT_BALANCE        the account that pays the fee (this one, or the sponsor) holds too little CCD for it
 *   INSUFFICIENT_TOKEN_BALANCE  this account holds too little of the token
 *   INVALID_AMOUNT              the amount is not a whole number of base units above 0
 *   TOKEN_PAUSED                the token is paused: no transfers until its issuer resumes it
 *   SENDER_NOT_FOUND            this account is not on chain yet
 *   RECIPIENT_NOT_FOUND         there is no account at the recipient's address
 *   SPONSOR_NOT_FOUND           there is no account at the sponsor's address
 *   SENDER_NOT_ON_ALLOW_LIST    the token keeps an allow list, and this account is not on it
 *   RECIPIENT_NOT_ON_ALLOW_LIST the token keeps an allow list, and the recipient is not on it
 *   SENDER_ON_DENY_LIST         this account is on the token's deny list
 *   RECIPIENT_ON_DENY_LIST      the recipient is on the token's deny list
 *   CONTRACT_REFUSED            a CIS-2 token's contract would refuse the transfer (its own rules)
 *
 * And, only when the chain itself refused a transfer that was sent (`transfer`, `submitSponsored`):
 *
 *   OPERATION_NOT_PERMITTED     the token refused it, and its rules as they are now do not say why (the chain's own
 *                               words are in the message; e.g. the issuer changed a rule and changed it back)
 *   REJECTED                    the chain refused it for another reason (its reject reason is on the error)
 *
 * @type {Readonly<Record<string, string>>}
 */
export const ConcordiumTransferErrorReason = Object.freeze({
  ...TransferErrorReason,
  INVALID_AMOUNT: 'INVALID_AMOUNT',
  TOKEN_PAUSED: 'TOKEN_PAUSED',
  SENDER_NOT_FOUND: 'SENDER_NOT_FOUND',
  RECIPIENT_NOT_FOUND: 'RECIPIENT_NOT_FOUND',
  SPONSOR_NOT_FOUND: 'SPONSOR_NOT_FOUND',
  SENDER_NOT_ON_ALLOW_LIST: 'SENDER_NOT_ON_ALLOW_LIST',
  RECIPIENT_NOT_ON_ALLOW_LIST: 'RECIPIENT_NOT_ON_ALLOW_LIST',
  SENDER_ON_DENY_LIST: 'SENDER_ON_DENY_LIST',
  RECIPIENT_ON_DENY_LIST: 'RECIPIENT_ON_DENY_LIST',
  CONTRACT_REFUSED: 'CONTRACT_REFUSED',
  OPERATION_NOT_PERMITTED: 'OPERATION_NOT_PERMITTED',
  REJECTED: 'REJECTED'
})

/**
 * The error a token transfer is reported with when it cannot happen (nothing was sent), or when the chain refused it
 * (`hash` is set, and its fee was charged).
 */
export class ConcordiumTransferError extends TransferError {
  /**
   * Creates a new Concordium transfer error.
   *
   * @param {string} message - The error's message.
   * @param {Object} options - The error's details.
   * @param {string} options.reason - The first reason (a ConcordiumTransferErrorReason value).
   * @param {TransferProblem[]} [options.reasons] - Every reason found.
   * @param {string} [options.hash] - The transaction's hash, when it was sent and the chain refused it.
   * @param {RejectReason} [options.rejectReason] - The chain's own reject reason, when it refused it.
   * @param {bigint} [options.fee] - The fee charged, in microCCD, when the chain refused it and it is known.
   * @param {unknown} [options.cause] - The underlying error, when there is one.
   */
  constructor (message, { reason, reasons, hash, rejectReason, fee, cause } = {}) {
    super(message, { reason, cause })
    this.name = 'ConcordiumTransferError'
    this.reasons = reasons ?? [{ reason, message }]
    this.hash = hash ?? null
    this.rejectReason = rejectReason ?? null
    this.fee = fee
  }
}

/**
 * The standard CIS-2 refusals (the contract's reject codes), in plain words.
 *
 * @type {Record<number, string>}
 */
export const CIS2_REFUSALS = {
  [-42000001]: 'the token id is not known to the contract',
  [-42000002]: 'not enough of the token',
  [-42000003]: 'not authorised'
}

/**
 * A Concordium account that can only read: its address, CCD and token balances, fee quotes, transaction status,
 * CIS-2 metadata, token rules, transfer checks and message-signature checks. It holds no keys, so it cannot sign or send.
 *
 * @example
 * const readOnly = await account.toReadOnlyAccount()
 * const balance = await readOnly.getBalance()   // microCCD
 *
 * const any = new WalletAccountReadOnlyConcordium('3GEmZc57STNxVqWykUceXAeCVsDzaogq6wNZhDLAV8bRNYzUYd', CONCORDIUM_TESTNET_CONFIG)
 */
export default class WalletAccountReadOnlyConcordium extends WalletAccountReadOnly {
  /**
   * Creates a new read-only wallet account. On its own, it connects to the node in the configuration when it first
   * reads; a full account shares its node connection instead.
   *
   * @param {string} [address] - The account's Base58 address (a full account works it out from its keys instead).
   * @param {Partial<WalletManagerConcordiumConfig>} [config] - The wallet configuration, e.g. CONCORDIUM_TESTNET_CONFIG;
   *   needed when no connection is shared.
   * @param {SharedNodeConnection} [connection] - A node connection to share, as a full account does.
   * @throws {ValueError} If no connection is shared and the configuration is missing or not valid.
   */
  constructor (address, config = {}, { getClient, fetch: fetchFn = (url, options) => fetch(url, options) } = {}) {
    super(address, config)
    /**
     * Concordium's SDK.
     *
     * @protected
     * @type {ConcordiumSdk}
     */
    this._sdk = sdk
    /**
     * The HTTP function for CIS-2 metadata documents.
     *
     * @protected
     * @type {typeof fetch}
     */
    this._fetch = fetchFn
    /**
     * The account's Base58 address; null until a full account has worked it out from its keys.
     *
     * @protected
     * @type {string | null}
     */
    this._addr = address || null
    if (getClient) {
      /**
       * Returns the Concordium node client this account uses.
       *
       * @protected
       * @type {() => Promise<ConcordiumGRPCClient>}
       */
      this._getClient = getClient
    } else {
      const { grpcEndpoint } = parseConfig(config) // validated before any connection is made
      let client = null
      this._getClient = async () => {
        if (!client) {
          const { host, port, secure } = grpcEndpoint
          client = new ConcordiumGRPCNodeClient(host, port, secure ? credentials.createSsl() : credentials.createInsecure())
        }
        return client
      }
    }
  }

  /**
   * Returns the account's address.
   *
   * @returns {Promise<string>} The account's Base58 address.
   */
  async getAddress () {
    if (this._addr) return this._addr
    return super.getAddress()
  }

  /**
   * Returns the account's native token balance: its CCD, in microCCD (1 CCD = 1,000,000 microCCD).
   *
   * @returns {Promise<bigint>} The CCD balance, in microCCD.
   * @throws {AccountNotCreatedError} If the account does not exist on chain.
   * @throws {ProviderError} If the node's answer has no balance.
   * @throws {Error} If the node cannot be asked (the node client's error).
   */
  async getBalance () {
    return this.getBalanceForAddress(await this.getAddress())
  }

  /**
   * Returns the CCD balance of any account, by its address.
   *
   * @param {string} addressStr - The account's Base58 address.
   * @returns {Promise<bigint>} The CCD balance, in microCCD.
   * @throws {AccountNotCreatedError} If no account exists at that address.
   * @throws {ProviderError} If the node's answer has no balance.
   * @throws {Error} If the address is not a Base58 account address.
   * @throws {Error} If the node cannot be asked (the node client's error).
   */
  async getBalanceForAddress (addressStr) {
    const client = await this._getClient()
    const addr = this._sdk.AccountAddress.fromBase58(addressStr)
    let info
    try {
      info = await client.getAccountInfo(addr)
    } catch (e) {
      if (isNotFound(e)) throw new AccountNotCreatedError(addressStr)
      throw e
    }
    return ccdOf(info)
  }

  /**
   * Quotes the costs of a send transaction operation: the fee of a CCD transfer, worked out with Concordium's own cost
   * functions and the chain's current parameters. Nothing is sent.
   *
   * @param {Transaction} tx - The transfer: the recipient's Base58 address and the amount in microCCD.
   * @returns {Promise<Omit<TransactionResult, 'hash'>>} The transfer's fee, in microCCD.
   * @throws {Error} If the recipient is not a Base58 account address.
   * @throws {Error} If the node cannot be asked (the node client's error).
   */
  async quoteSendTransaction (tx) {
    const s = this._sdk
    const client = await this._getClient()
    const payload = {
      toAddress: s.AccountAddress.fromBase58(tx.to),
      amount: s.CcdAmount.fromMicroCcd(BigInt(tx.value))
    }
    const energy = s.getEnergyCost(s.AccountTransactionType.Transfer, payload, 1n)
    const chainParams = (await client.getBlockChainParameters())
    const feeAmount = s.convertEnergyToMicroCcd(energy, chainParams?.value ?? chainParams)
    const fee = BigInt(feeAmount?.microCcdAmount ?? feeAmount?.value ?? feeAmount)
    return { fee }
  }

  /**
   * Verifies a message's signature, against the account's keys as the chain records them.
   *
   * @param {string} message - The original message.
   * @param {string} signature - The signature to verify, as `sign` returns it (JSON text).
   * @returns {Promise<boolean>} True if the signature is valid.
   * @throws {SyntaxError} If the signature is not JSON.
   * @throws {Error} If the node cannot be asked for the account's keys.
   */
  async verify (message, signature) {
    const s = this._sdk
    const sender = s.AccountAddress.fromBase58(await this.getAddress())
    const info = await (await this._getClient()).getAccountInfo(sender)
    return s.verifyMessageSignature(message, JSON.parse(signature), info)
  }

  // WDK describes every chain's transactions in the same words. The node says a transaction is received (waiting for a
  // block), committed (in a block, not final yet) or finalized (for good):
  //   received, committed  ->  'pending' (WDK's 'confirmed' means "reversible only under extreme conditions", which
  //                            committed is not; Concordium is final within seconds anyway)
  //   finalized            ->  'final', with success (false if the chain rejected it), fee and block
  //   not known            ->  NoSuchElementError, as WDK specifies for an unknown hash
  // WDK's 'dropped' has no Concordium counterpart: a transaction that never lands just stops being known, and
  // waitForTransaction then ends with WDK's TimeoutError.

  /**
   * The default poll cadence for `waitForTransaction`, in milliseconds, applied when the caller doesn't provide an
   * `interval`: Concordium makes a block about every 2 seconds.
   *
   * @type {number}
   */
  get defaultWaitInterval () { return 2000 }

  /**
   * Returns a normalized, finality-based receipt for a transaction. `waitForTransaction` builds on it.
   *
   * @param {string} hash - The transaction's hash, as hex.
   * @returns {Promise<ConcordiumTransactionReceipt>} The receipt.
   * @throws {NoSuchElementError} If the node does not know the transaction.
   * @throws {ProviderError} If the node cannot be asked.
   * @throws {ProviderError} If the node's answer cannot be read (an unexpected status, or no outcome or fee).
   * @throws {ProviderRequiredError} If the account has no node connection.
   * @throws {ValueError} If the hash is not a transaction hash.
   */
  async getTransaction (hash) {
    const s = this._sdk
    let transactionHash
    try { transactionHash = s.TransactionHash.fromHexString(hash) } catch {
      throw new ValueError('hash must be a transaction hash (64 hex characters).')
    }
    const client = await this._getClient()
    const couldNotAsk = (e) => new ProviderError(`The node could not be asked: ${e?.message ?? e}`, { reason: ProviderErrorReason.NETWORK_ERROR, cause: e })
    let status
    try {
      status = await client.getBlockItemStatus(transactionHash)
    } catch (e) {
      if (isNotFound(e)) throw new NoSuchElementError(`The node does not know transaction ${hash}.`)
      throw couldNotAsk(e)
    }
    if (status?.status === 'received' || status?.status === 'committed') return { hash, finality: 'pending' }
    if (status?.status !== 'finalized') {
      throw new ProviderError(`The node gave an unexpected status: ${JSON.stringify(status?.status)}.`, { reason: ProviderErrorReason.INTERNAL_SERVER_ERROR })
    }
    const { blockHash, summary } = status.outcome
    const fee = feePaid(summary)
    if (fee === undefined) {
      throw new ProviderError(`Transaction ${hash} is final, but the node's answer has no outcome or fee that can be read.`, { reason: ProviderErrorReason.INTERNAL_SERVER_ERROR })
    }
    let info
    try {
      info = await client.getBlockInfo(blockHash)
    } catch (e) {
      throw couldNotAsk(e) // also if the node does not know the block: the transaction itself is known, and final
    }
    return {
      hash,
      finality: 'final',
      success: !s.isRejectTransaction(summary),
      block: Number(info.blockHeight),
      fee,
      blockHash: s.BlockHash.toHexString(blockHash)
    }
  }

  /**
   * Returns a transaction's receipt: its status as the node reports it (received, committed or finalized, with the
   * outcome).
   *
   * @param {string} hash - The transaction's hash, as hex.
   * @returns {Promise<BlockItemStatus | null>} The node's status for the transaction, or null if the node does not know
   *   the hash.
   * @throws {Error} If the hash is not a transaction hash (hex).
   * @throws {Error} If the node cannot be asked (the node client's error; not null, so it is not mistaken for an
   *   unknown hash).
   */
  async getTransactionReceipt (hash) {
    const s = this._sdk
    const client = await this._getClient()
    const h = s.TransactionHash.fromHexString(hash)
    try {
      return (await client.getBlockItemStatus(h)) ?? null
    } catch (error) {
      // Only "not found" means the node does not know the hash; any other failure is the caller's to see.
      if (s.isRpcError(error) && error.code === 'NOT_FOUND') return null
      throw error
    }
  }

  // Token identifier convention (the WDK `tokenAddress` / `token` string):
  //   PLT:    "USDT"  or  "plt:USDT"            (a protocol-level token symbol)
  //   CIS-2:  "cis2:<index>:<subindex>:<tokenIdHex>"   e.g. "cis2:1234:0:" or
  //           "cis2:1234:0:01"  (tokenIdHex may be empty for single-token contracts)
  // All amounts are in the token's base units (integer bigint).

  /**
   * Returns the account balance for a specific token: a protocol-level token (PLT) or a CIS-2 token.
   *
   * @param {string} tokenAddress - The token: a PLT symbol ('TN' or 'plt:TN') or a CIS-2 token
   *   ('cis2:<index>:<subindex>:<tokenIdHex>').
   * @returns {Promise<bigint>} The token balance, in the token's base units.
   * @throws {SyntaxError} If the token is a CIS-2 identifier that cannot be read.
   * @throws {Error} If the token does not exist (the node client's error).
   * @throws {Error} If the node cannot be asked (the node client's error).
   */
  async getTokenBalance (tokenAddress) {
    const ref = parseTokenRef(tokenAddress)
    return ref.kind === 'cis2' ? this._cis2Balance(ref) : this._pltBalance(ref)
  }

  /**
   * Quotes the costs of a transfer operation: the fee of a PLT or CIS-2 transfer, including the base cost. For CIS-2, the
   * contract's transfer is dry-run on the node first. Nothing is sent.
   *
   * @param {TransferOptions} options - The transfer's options: the token (as `getTokenBalance` takes it), the recipient's
   *   Base58 address and the amount in the token's base units.
   * @returns {Promise<Omit<TransferResult, 'hash'>>} The transfer's fee, in microCCD.
   * @throws {WdkError} If a PLT's decimals cannot be determined.
   * @throws {WdkError} If the CIS-2 dry run fails (the message has the contract's reason).
   * @throws {SyntaxError} If the token is a CIS-2 identifier that cannot be read.
   * @throws {Error} If the recipient is not a Base58 account address.
   * @throws {Error} If the CIS-2 transfer cannot be priced.
   * @throws {Error} If the node cannot be asked (the node client's error).
   */
  async quoteTransfer ({ token, recipient, amount }) {
    const ref = parseTokenRef(token)
    return ref.kind === 'cis2'
      ? this._cis2QuoteTransfer(ref, recipient, BigInt(amount))
      : this._pltQuoteTransfer(ref, recipient, BigInt(amount))
  }

  /**
   * Returns a CIS-2 token's metadata. The token's contract publishes only a metadata URL on chain; the descriptive
   * fields (name, symbol, decimals …) are in the JSON document at that URL, which is fetched from whatever host the
   * URL names.
   *
   * @see https://proposals.concordium.com/CIS/cis-2.html#token-metadata-json
   * @param {string} tokenAddress - The CIS-2 token ('cis2:<index>:<subindex>:<tokenIdHex>').
   * @returns {Promise<Cis2Metadata>} The metadata URL, and the document found there.
   * @throws {NotImplementedError} If the token is a PLT (PLTs have no metadata URL on chain).
   * @throws {Cis2MetadataError} If the metadata server cannot be reached, answers with an HTTP error, or sends
   *   something that is not a JSON object (the error has the URL, and the HTTP status when the server answered).
   * @throws {Error} If the contract is not a CIS-2 contract.
   * @throws {Error} If the node cannot be asked (the node client's error).
   */
  async getCis2Metadata (tokenAddress) {
    const ref = parseTokenRef(tokenAddress)
    if (ref.kind !== 'cis2') {
      throw new NotImplementedError('getCis2Metadata: only CIS-2 tokens carry an on-chain metadata URL.')
    }
    const contract = await this._cis2Contract(ref)
    const { url } = await contract.tokenMetadata(ref.tokenId)

    let response
    try {
      response = await this._fetch(url)
    } catch (cause) {
      throw new Cis2MetadataError(`The metadata of ${tokenAddress} could not be fetched from ${url}.`, { url, cause })
    }
    const { status } = response
    if (!response.ok) {
      // An HTTP error is not metadata, even when the server's error page is JSON.
      throw new Cis2MetadataError(`The metadata server for ${tokenAddress} answered HTTP ${status} (${url}).`,
        { url, status })
    }
    let metadata
    try {
      metadata = await response.json()
    } catch (cause) {
      throw new Cis2MetadataError(`The metadata of ${tokenAddress} at ${url} is not JSON.`, { url, status, cause })
    }
    if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) {
      throw new Cis2MetadataError(`The metadata of ${tokenAddress} at ${url} is not a JSON object.`, { url, status })
    }
    return { url, metadata }
  }

  // Protocol-level tokens (PLTs) can restrict who may hold or move them: a token may keep an allow list (only accounts on
  // it may send or receive), a deny list (accounts on it may not), and may be paused. These reads let a wallet see the
  // rules before it offers a transfer. CIS-2 tokens have no standard rules: their contract decides when a transfer is
  // made, so their rules read as null ("not known").

  /**
   * Returns a token's rules, as the chain holds them now.
   *
   * @param {string} tokenAddress - The token: a PLT symbol, or 'cis2:<index>:<subindex>:<tokenIdHex>'.
   * @returns {Promise<TokenRules>} The token's rules.
   * @throws {InvalidTokenError} If there is no such PLT on this network.
   * @throws {SyntaxError} If the token is a CIS-2 identifier that cannot be read.
   * @throws {Error} If the node cannot be asked (the node client's error).
   */
  async getTokenRules (tokenAddress) {
    const ref = parseTokenRef(tokenAddress)
    if (ref.kind === 'cis2') {
      return {
        kind: 'cis2',
        token: String(tokenAddress).trim(),
        name: null,
        decimals: null,
        totalSupply: null,
        paused: null,
        allowList: null,
        denyList: null,
        mintable: null,
        burnable: null,
        governanceAccount: null,
        metadataUrl: null
      }
    }
    const tok = await this._pltToken(ref)
    const m = tok.moduleState
    const governance = m.governanceAccount?.address ?? m.governanceAccount
    return {
      kind: 'plt',
      token: tok.info.id.value,
      name: m.name ?? null,
      decimals: tokenDecimals(tok) ?? null,
      totalSupply: tok.info.state?.totalSupply ? BigInt(tok.info.state.totalSupply.value) : null,
      paused: m.paused === true,
      allowList: m.allowList === true,
      denyList: m.denyList === true,
      mintable: m.mintable === true,
      burnable: m.burnable === true,
      governanceAccount: governance ? governance.toString() : null,
      metadataUrl: m.metadata?.url ?? null
    }
  }

  /**
   * Returns one account's standing with a token: whether it is on chain, its balance, and whether it is on the token's
   * allow list and deny list.
   *
   * @param {string} tokenAddress - The token, as `getTokenRules` takes it.
   * @param {string} [address] - The account's Base58 address (default: this account).
   * @returns {Promise<TokenAccountStatus>} The account's standing.
   * @throws {InvalidTokenError} If there is no such PLT on this network.
   * @throws {SyntaxError} If the token is a CIS-2 identifier that cannot be read.
   * @throws {Error} If the address is not a Base58 account address.
   * @throws {Error} If the node cannot be asked (the node client's error).
   */
  async getTokenAccountStatus (tokenAddress, address) {
    const s = this._sdk
    const who = address ?? await this.getAddress()
    const accountAddress = s.AccountAddress.fromBase58(who)
    const ref = parseTokenRef(tokenAddress)
    if (ref.kind === 'cis2') {
      const exists = await this._accountExists(accountAddress)
      const contract = await this._cis2Contract(ref)
      const balance = exists ? BigInt(await contract.balanceOf({ tokenId: ref.tokenId, address: accountAddress })) : 0n
      return { token: String(tokenAddress).trim(), address: who, exists, balance, onAllowList: null, onDenyList: null }
    }
    return this._pltStanding(await this._pltToken(ref), who)
  }

  // An account's standing with a PLT already read, plus its CCD balance (`ccd`, not enumerable).
  /** @private */
  async _pltStanding (tok, who) {
    const m = tok.moduleState
    const client = await this._getClient()
    let info
    try {
      info = await client.getAccountInfo(this._sdk.AccountAddress.fromBase58(who))
    } catch (e) {
      if (!isNotFound(e)) throw e
    }
    // The account's entry for this token (none if it never held it); its module state holds its list memberships.
    const entry = info?.accountTokens?.find((t) => t.id.value === tok.info.id.value)
    const memberships = entry?.state?.moduleState ? plt.Cbor.decode(entry.state.moduleState, 'TokenModuleAccountState') : {}
    const standing = {
      token: tok.info.id.value,
      address: who,
      exists: info !== undefined,
      balance: entry ? BigInt(entry.state.balance.value) : 0n,
      onAllowList: m.allowList === true ? memberships.allowList === true : null,
      onDenyList: m.denyList === true ? memberships.denyList === true : null
    }
    Object.defineProperty(standing, 'ccd', { value: info ? ccdOf(info) : 0n })
    return standing
  }

  /**
   * Checks a token transfer from this account before sending it: every reason it would be refused, with nothing sent and
   * no fee spent. For a PLT: the pause, the amount, both accounts, the balance, and the allow and deny lists. For a CIS-2
   * token: the accounts, the balance, and a dry run of the transfer. For both: the fee, and whether the account that pays
   * it holds enough CCD. The rules can change between this check and the transfer, which then fails on chain with a reason.
   *
   * @param {CheckTransferOptions} options - The transfer to check.
   * @returns {Promise<TransferCheck>} Every problem found, and the fee.
   * @throws {InvalidTokenError} If there is no such PLT on this network.
   * @throws {ValueError} If the recipient (or the sponsor) is not an account address.
   * @throws {WdkError} If a PLT's decimals cannot be determined.
   * @throws {ProviderError} If the node's answer has no CCD balance.
   * @throws {SyntaxError} If the token is a CIS-2 identifier that cannot be read.
   * @throws {Error} If the transfer cannot be priced.
   * @throws {Error} If the node cannot be asked (the node client's error).
   */
  async checkTransfer ({ token, recipient, amount, sponsorAddress } = {}) {
    const R = ConcordiumTransferErrorReason
    const reasons = []
    const add = (reason, message, account) => reasons.push({ reason, message, ...(account ? { account } : {}) })
    for (const [what, address] of [['recipient', recipient], ['sponsorAddress', sponsorAddress]]) {
      if (what === 'sponsorAddress' && address === undefined) continue
      try { this._sdk.AccountAddress.fromBase58(address) } catch { throw new ValueError(`${what} must be an account address (Base58).`) }
    }
    let value = null
    try { value = BigInt(amount) } catch { /* reported below */ }
    if (value === null || value <= 0n) add(R.INVALID_AMOUNT, 'The amount must be a whole number of the token\'s base units, above 0.')

    const sender = await this.getAddress()
    const ref = parseTokenRef(token)
    let payerCcd // the CCD of the account that pays the fee, when read on the way
    let canQuote = value !== null && value > 0n
    if (ref.kind === 'plt') {
      const tok = await this._pltToken(ref)
      const m = tok.moduleState
      const name = tok.info.id.value
      const decimals = tokenDecimals(tok)
      if (decimals == null) throw new WdkError('checkTransfer: could not determine PLT decimals.')
      if (m.paused === true) add(R.TOKEN_PAUSED, `${name} is paused: no transfers are possible until its issuer resumes it.`)
      const [from, to] = await Promise.all([this._pltStanding(tok, sender), this._pltStanding(tok, recipient)])
      if (!from.exists) {
        add(R.SENDER_NOT_FOUND, 'This account is not on chain yet.', sender)
        canQuote = false
      } else if (value !== null && value > 0n && from.balance < value) {
        add(R.INSUFFICIENT_TOKEN_BALANCE, `This account holds ${units(from.balance, decimals)} ${name}; ${units(value, decimals)} is needed.`, sender)
      }
      if (!to.exists) add(R.RECIPIENT_NOT_FOUND, 'There is no account at the recipient\'s address.', recipient)
      for (const [party, standing, address] of [['SENDER', from, sender], ['RECIPIENT', to, recipient]]) {
        if (!standing.exists) continue
        const who = party === 'SENDER' ? 'This account' : 'The recipient'
        if (standing.onDenyList === true) add(R[`${party}_ON_DENY_LIST`], `${who} is on ${name}'s deny list.`, address)
        if (standing.onAllowList === false) add(R[`${party}_NOT_ON_ALLOW_LIST`], `${who} is not on ${name}'s allow list.`, address)
      }
      if (!sponsorAddress) payerCcd = from.exists ? from.ccd : undefined
    } else {
      const s = this._sdk
      const [fromExists, toExists] = await Promise.all([
        this._accountExists(s.AccountAddress.fromBase58(sender)), this._accountExists(s.AccountAddress.fromBase58(recipient))])
      if (!fromExists) add(R.SENDER_NOT_FOUND, 'This account is not on chain yet.', sender)
      if (!toExists) add(R.RECIPIENT_NOT_FOUND, 'There is no account at the recipient\'s address.', recipient)
      canQuote = canQuote && fromExists && toExists
      if (canQuote) {
        const contract = await this._cis2Contract(ref)
        const balance = BigInt(await contract.balanceOf({ tokenId: ref.tokenId, address: s.AccountAddress.fromBase58(sender) }))
        if (balance < value) {
          add(R.INSUFFICIENT_TOKEN_BALANCE, `This account holds ${balance} of the token (base units); ${value} is needed.`, sender)
          canQuote = false
        } else {
          const transfer = { tokenId: ref.tokenId, tokenAmount: value, from: s.AccountAddress.fromBase58(sender), to: s.AccountAddress.fromBase58(recipient) }
          const dry = await contract.dryRun.transfer(transfer.from, transfer)
          if (dry?.tag !== 'success') {
            const code = dry?.reason?.rejectReason ?? dry?.returnValue
            const why = CIS2_REFUSALS[Number(code)] ?? dry?.reason?.tag ?? 'see the node'
            add(R.CONTRACT_REFUSED, `The token's contract would refuse this transfer: ${why}.`)
            canQuote = false
          }
        }
      }
    }

    // The fee, and whether the account that pays it holds enough CCD.
    let fee = null
    if (canQuote && !reasons.some((r) => r.reason === R.RECIPIENT_NOT_FOUND)) {
      ({ fee } = ref.kind === 'plt'
        ? await this._pltQuoteTransfer(ref, recipient, value, sponsorAddress)
        : await this.quoteTransfer({ token, recipient, amount: value }))
      const payer = sponsorAddress ?? sender
      if (payerCcd === undefined) {
        try {
          payerCcd = await this.getBalanceForAddress(payer)
        } catch (e) {
          if (!(e instanceof AccountNotCreatedError)) throw e
          if (sponsorAddress) add(R.SPONSOR_NOT_FOUND, 'There is no account at the sponsor\'s address.', sponsorAddress)
        }
      }
      if (payerCcd !== undefined && payerCcd < fee) {
        const who = sponsorAddress ? 'The sponsor' : 'This account'
        add(R.INSUFFICIENT_BALANCE, `${who} pays the fee of ${units(fee, 6)} CCD but holds ${units(payerCcd, 6)} CCD.`, payer)
      }
    }
    return { ok: reasons.length === 0, reasons, fee }
  }

  // The PLT a reference names, read from the chain.
  /** @private */
  async _pltToken (ref) {
    const client = await this._getClient()
    try {
      return await plt.Token.fromId(client, plt.TokenId.fromString(ref.symbol))
    } catch (e) {
      if (isNotFound(e)) throw new InvalidTokenError(`There is no protocol-level token "${ref.symbol}" on this network.`)
      throw e
    }
  }

  /** @private */
  async _accountExists (accountAddress) {
    try {
      await (await this._getClient()).getAccountInfo(accountAddress)
      return true
    } catch (e) {
      if (isNotFound(e)) return false
      throw e
    }
  }

  /** @private */
  async _pltBalance (ref) {
    const s = this._sdk
    const client = await this._getClient()
    const token = await plt.Token.fromId(client, plt.TokenId.fromString(ref.symbol))
    const addr = s.AccountAddress.fromBase58(await this.getAddress())
    const bal = await plt.Token.balanceOf(token, addr)
    return bal ? BigInt(bal.value) : 0n
  }

  /** @private */
  async _pltQuoteTransfer (ref, recipient, amount, sponsorAddress) {
    const s = this._sdk
    const client = await this._getClient()
    const tok = await plt.Token.fromId(client, plt.TokenId.fromString(ref.symbol))
    const decimals = tokenDecimals(tok)
    if (decimals == null) throw new WdkError('quoteTransfer: could not determine PLT decimals.')
    const amt = plt.TokenAmount.create(amount, decimals)
    const op = { transfer: { recipient: plt.CborAccountAddress.fromAccountAddress(s.AccountAddress.fromBase58(recipient)), amount: amt } }
    const payload = plt.createTokenUpdatePayload(plt.TokenId.fromString(ref.symbol), op)
    // A sponsored transfer has a second signature and the sponsor's address, so it costs more (the nonce and the expiry
    // do not change its cost).
    const energy = sponsorAddress
      ? s.Transaction.getEnergyCost(s.Transaction.tokenUpdate(payload)
        .addMetadata({ sender: s.AccountAddress.fromBase58(await this.getAddress()), nonce: s.SequenceNumber.create(1n), expiry: s.TransactionExpiry.futureMinutes(30) })
        .addSponsor(s.AccountAddress.fromBase58(sponsorAddress))
        .build())
      : s.getEnergyCost(s.AccountTransactionType.TokenUpdate, payload, 1n)
    const cp = await client.getBlockChainParameters()
    const feeAmount = s.convertEnergyToMicroCcd(energy, cp?.value ?? cp)
    return { fee: BigInt(feeAmount?.microCcdAmount ?? feeAmount?.value ?? feeAmount) }
  }

  /**
   * Returns a CIS-2 token's contract, as Concordium's SDK represents it.
   *
   * @protected
   * @param {TokenRef} ref - The token.
   * @param {ConcordiumGRPCClient} [connection] - The node client the contract uses (default: this account's).
   * @returns {Promise<CIS2Contract>} The contract.
   * @throws {Error} If the contract is not a CIS-2 contract.
   * @throws {Error} If the node cannot be asked (the node client's error).
   */
  async _cis2Contract (ref, connection) {
    const s = this._sdk
    const client = connection ?? await this._getClient()
    const addr = s.ContractAddress.create(ref.index, ref.subindex)
    // The main SDK re-exports CIS2Contract (export * from './pub/cis2.js'), so no
    // separate '@concordium/web-sdk/cis2' import is needed.
    return s.CIS2Contract.create(client, addr)
  }

  /** @private */
  async _cis2Balance (ref) {
    const s = this._sdk
    const contract = await this._cis2Contract(ref)
    const address = s.AccountAddress.fromBase58(await this.getAddress())
    const bal = await contract.balanceOf({ tokenId: ref.tokenId, address })
    return BigInt(bal)
  }

  /** @private */
  async _cis2QuoteTransfer (ref, recipient, amount) {
    const s = this._sdk
    const client = await this._getClient()
    const contract = await this._cis2Contract(ref)
    const from = s.AccountAddress.fromBase58(await this.getAddress())
    const to = s.AccountAddress.fromBase58(recipient)
    const transfer = { tokenId: ref.tokenId, tokenAmount: amount, from, to }

    // The dry-run reports only the contract EXECUTION energy — not the base
    // transaction cost (header + signature + payload size) that is also charged.
    const dry = await contract.dryRun.transfer(from, transfer)
    if (dry?.tag !== 'success') {
      throw new WdkError('CIS-2 quote dry-run failed: ' + (dry?.reason?.tag ?? 'see node'))
    }
    const cp = await client.getBlockChainParameters()

    // Build the same Update transaction (declared energy = the used energy) and
    // price it with getEnergyCost, which adds the base cost. This makes the quote
    // equal what the node actually charges (base + execution), matching the PLT
    // path. If the transfer cannot be priced, the error comes through: an execution-only estimate would be less than
    // the fee charged.
    const tx = contract.createTransfer({ energy: dry.usedEnergy }, transfer)
    const energy = s.getEnergyCost(s.AccountTransactionType.Update, tx.payload, 1n)

    const feeAmount = s.convertEnergyToMicroCcd(energy, cp?.value ?? cp)
    return { fee: BigInt(feeAmount?.microCcdAmount ?? feeAmount?.value ?? feeAmount) }
  }
}

/**
 * Reads a token identifier: a PLT by its symbol ('TN' or 'plt:TN'), or a CIS-2 token as
 * 'cis2:<index>:<subindex>:<tokenIdHex>'.
 *
 * @param {string} ref - The token identifier.
 * @returns {TokenRef} What the identifier names.
 * @throws {SyntaxError} If a CIS-2 identifier's index or subindex is not a whole number.
 */
export function parseTokenRef (ref) {
  const str = String(ref).trim()
  if (str.toLowerCase().startsWith('cis2:')) {
    const parts = str.split(':') // ["cis2", index, subindex, ...idParts]
    return {
      kind: 'cis2',
      index: BigInt(parts[1]),
      subindex: BigInt(parts[2] ?? '0'),
      tokenId: parts.slice(3).join(':') // may be "" for single-token contracts
    }
  }
  const symbol = str.toLowerCase().startsWith('plt:') ? str.slice(4) : str
  return { kind: 'plt', symbol }
}

/**
 * Returns a PLT's number of decimals, from the token's information as Concordium's SDK gives it.
 *
 * @param {PltToken} tok - The token, as Concordium's SDK returns it (`Token.fromId`).
 * @returns {number | undefined} The token's decimals, or undefined if its information has none.
 */
export function tokenDecimals (tok) {
  return tok?.info?.decimals ??
    tok?.info?.state?.decimals ??
    tok?.moduleState?.decimals ??
    tok?.info?.moduleState?.decimals
}

/**
 * Returns the fee a final transaction cost: for a sponsored one, what the sponsor paid (the sender pays 0). Only account
 * transactions cost a fee: creating an account, for example, is free.
 *
 * @param {BlockItemSummary | null | undefined} summary - The transaction's summary, as Concordium's SDK returns it.
 * @returns {bigint | undefined} The fee, in microCCD; undefined if the summary or its fee cannot be read.
 */
function feePaid (summary) {
  if (!summary) return undefined
  if (summary.type !== sdk.TransactionSummaryType.AccountTransaction) return 0n
  const fee = summary.sponsor ? summary.sponsor.cost?.microCcdAmount : summary.cost
  return typeof fee === 'bigint' ? fee : undefined
}

/**
 * Returns an account's CCD balance from the node's answer.
 *
 * @param {AccountInfo} info - The account's information, as Concordium's SDK returns it.
 * @returns {bigint} The balance, in microCCD.
 * @throws {ProviderError} If the answer has no balance.
 */
function ccdOf (info) {
  const micro = info?.accountAmount?.microCcdAmount
  if (typeof micro !== 'bigint') {
    throw new ProviderError("The node's answer has no CCD balance.", { reason: ProviderErrorReason.INTERNAL_SERVER_ERROR })
  }
  return micro
}

/**
 * Returns an amount in base units as a decimal number for people, e.g. `units(1500000n, 6)` is '1.5'.
 *
 * @param {bigint} value - The amount, in base units.
 * @param {number} decimals - The number of decimals.
 * @returns {string} The decimal number.
 */
export function units (value, decimals) {
  const negative = value < 0n
  const digits = (negative ? -value : value).toString().padStart(decimals + 1, '0')
  const whole = decimals ? digits.slice(0, -decimals) : digits
  const fraction = decimals ? digits.slice(-decimals).replace(/0+$/, '') : ''
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`
}

/**
 * Returns whether an error is the node's "not found" answer: no such account, token or transaction.
 *
 * @param {unknown} e - The error.
 * @returns {boolean} True if it is.
 */
function isNotFound (e) {
  return sdk.isRpcError(e) && e.code === 'NOT_FOUND'
}
