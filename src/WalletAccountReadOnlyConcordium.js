import { WalletAccountReadOnly, NotImplementedError, WdkError } from '@tetherto/wdk-wallet'
import * as sdk from '@concordium/web-sdk'
import * as plt from '@concordium/web-sdk/plt'
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs'
import { parseConfig } from './config.js'

/** @typedef {import('@tetherto/wdk-wallet').Transaction} Transaction */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferOptions} TransferOptions */
/** @typedef {import('@tetherto/wdk-wallet').TransferResult} TransferResult */
/** @typedef {import('@concordium/web-sdk').BlockItemStatus} BlockItemStatus */
/** @typedef {import('@concordium/web-sdk').ConcordiumGRPCClient} ConcordiumGRPCClient */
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
 * A Concordium account that can only read: its address, CCD and token balances, fee quotes, transaction receipts,
 * CIS-2 metadata and message-signature checks. It holds no keys, so it cannot sign or send.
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
    /** @protected */
    this._sdk = sdk
    /** @protected */
    this._fetch = fetchFn
    /** @protected */
    this._addr = address || null
    if (getClient) {
      /** @protected */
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
   * @throws {Error} If the address is not a Base58 account address, or the node cannot be asked.
   */
  async getBalanceForAddress (addressStr) {
    const client = await this._getClient()
    const addr = this._sdk.AccountAddress.fromBase58(addressStr)
    try {
      const info = await client.getAccountInfo(addr)
      const micro = info?.accountAmount?.microCcdAmount ?? info?.accountAmount ?? 0n
      return BigInt(micro)
    } catch (e) {
      if (/not found/i.test(e.message || '')) throw new AccountNotCreatedError(addressStr)
      throw e
    }
  }

  /**
   * Quotes the costs of a send transaction operation: the fee of a CCD transfer, worked out with Concordium's own cost
   * functions and the chain's current parameters. Nothing is sent.
   *
   * @param {Transaction} tx - The transfer: the recipient's Base58 address and the amount in microCCD.
   * @returns {Promise<Omit<TransactionResult, 'hash'>>} The transfer's fee, in microCCD.
   * @throws {Error} If the recipient is not a Base58 account address, or the node cannot be asked.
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
   * @throws {Error} If the signature is not JSON, or the node cannot be asked for the account's keys.
   */
  async verify (message, signature) {
    const s = this._sdk
    const sender = s.AccountAddress.fromBase58(await this.getAddress())
    const info = await (await this._getClient()).getAccountInfo(sender)
    return s.verifyMessageSignature(message, JSON.parse(signature), info)
  }

  /**
   * Returns a normalized, finality-based receipt for a transaction. Not supported by this module: it always throws; use
   * `getTransactionReceipt`.
   *
   * @param {string} _hash - The transaction's hash.
   * @returns {Promise<never>} Never returns.
   * @throws {NotImplementedError} Always.
   */
  async getTransaction (_hash) {
    throw new NotImplementedError('getTransaction is not supported. Use getTransactionReceipt.')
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
   * @throws {Error} If the token identifier cannot be read, the token does not exist, or the node cannot be asked.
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
   * @throws {Error} If the token identifier or the recipient cannot be read, the CIS-2 transfer cannot be priced, or the
   *   node cannot be asked.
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
   * @throws {Error} If the contract is not a CIS-2 contract, or the node cannot be asked.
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
  async _pltQuoteTransfer (ref, recipient, amount) {
    const s = this._sdk
    const client = await this._getClient()
    const tok = await plt.Token.fromId(client, plt.TokenId.fromString(ref.symbol))
    const decimals = tokenDecimals(tok)
    if (decimals == null) throw new WdkError('quoteTransfer: could not determine PLT decimals.')
    const amt = plt.TokenAmount.create(amount, decimals)
    const op = { transfer: { recipient: plt.CborAccountAddress.fromAccountAddress(s.AccountAddress.fromBase58(recipient)), amount: amt } }
    const payload = plt.createTokenUpdatePayload(plt.TokenId.fromString(ref.symbol), op)
    const energy = s.getEnergyCost(s.AccountTransactionType.TokenUpdate, payload, 1n)
    const cp = await client.getBlockChainParameters()
    const feeAmount = s.convertEnergyToMicroCcd(energy, cp?.value ?? cp)
    return { fee: BigInt(feeAmount?.microCcdAmount ?? feeAmount?.value ?? feeAmount) }
  }

  /** @protected */
  async _cis2Contract (ref) {
    const s = this._sdk
    const client = await this._getClient()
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
    if (dry?.tag && dry.tag !== 'success') {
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
