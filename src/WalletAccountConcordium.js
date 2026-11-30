import { DisposalError, NotImplementedError, ProviderRequiredError, TransactionError, TransactionErrorReason, WdkError } from '@tetherto/wdk-wallet'
import * as plt from '@concordium/web-sdk/plt'
import WalletAccountReadOnlyConcordium, {
  AccountNotCreatedError, CIS2_REFUSALS, ConcordiumTransferError, ConcordiumTransferErrorReason, parseTokenRef, tokenDecimals, units
} from './WalletAccountReadOnlyConcordium.js'

/** @typedef {import('@tetherto/wdk-wallet').Transaction} Transaction */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferOptions} TransferOptions */
/** @typedef {import('@tetherto/wdk-wallet').TransferResult} TransferResult */
/** @typedef {import('@tetherto/wdk-wallet').KeyPair} KeyPair */
/** @typedef {import('@concordium/web-sdk').ConcordiumHdWallet} ConcordiumHdWallet */
/** @typedef {import('@concordium/web-sdk').ConcordiumGRPCClient} ConcordiumGRPCClient */
/** @typedef {import('@concordium/web-sdk').CryptographicParameters} CryptographicParameters */
/** @typedef {import('@concordium/web-sdk').RejectReason} RejectReason */
/** @typedef {import('@concordium/web-sdk').Transaction.Finalized} SignedTransaction */
/** @typedef {import('@concordium/web-sdk').Transaction.JSON} SponsoredTransactionJSON */
/** @typedef {import('./WalletAccountReadOnlyConcordium.js').TransferCheck} TransferCheck */

/**
 * The options to build a sponsorable PLT transfer.
 *
 * @typedef {Object} BuildSponsorableTransferOptions
 * @property {string} token - The PLT to transfer, by its symbol ('TN' or 'plt:TN'); sponsored transfers support PLTs
 *   only.
 * @property {string} recipient - The recipient's Base58 address.
 * @property {number | bigint} amount - The amount, in the token's base units.
 * @property {string} sponsorAddress - The Base58 address of the sponsor, the account that co-signs and pays the fee.
 */

// Kept importable from here, where they were before the read-only class existed.
export { AccountNotCreatedError, ConcordiumTransferError, ConcordiumTransferErrorReason, parseTokenRef }

/**
 * The error a transaction is reported with when it was sent and finalized, but refused on chain (e.g. not enough
 * funds). The transaction was included in a block and its fee was paid.
 */
export class TransactionRejectedError extends WdkError {
  /**
   * Creates a new transaction-rejected error.
   *
   * @param {string} hash - The finalized transaction's hash.
   * @param {RejectReason} [reason] - Why the chain refused it, as Concordium's SDK reports it (with its `tag`).
   * @param {bigint} [fee] - The fee paid, in microCCD, when known.
   */
  constructor (hash, reason, fee) {
    super(`Transaction ${hash} finalized but was rejected (${reason?.tag ?? 'unknown reason'}).`)
    this.name = 'TransactionRejectedError'
    this.hash = hash
    this.rejectReason = reason ?? null
    this.fee = fee
  }
}

/**
 * The error a transaction is reported with when it may be on chain, but its result is not known: sending it failed without
 * the node refusing it, the node could not be asked while waiting for it, its answer had no outcome, or the fee of a
 * successful transaction could not be read. Look it up by its hash (`getTransaction`) before sending it again.
 */
export class TransactionResultUnknownError extends WdkError {
  /**
   * Creates a new transaction-result-unknown error.
   *
   * @param {string} message - The error's message.
   * @param {Object} options - The error's details.
   * @param {string} options.hash - The sent transaction's hash.
   * @param {unknown} [options.cause] - The underlying error, when there is one.
   */
  constructor (message, { hash, cause }) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'TransactionResultUnknownError'
    this.hash = hash
  }
}

// The node's answers that mean it refused the transaction, so nothing was sent. Any other failure (a dropped connection, a
// timeout, or the node already having it: ALREADY_EXISTS) leaves it open whether the transaction arrived.
const REFUSED = new Set(['INVALID_ARGUMENT', 'FAILED_PRECONDITION', 3, 9])

/**
 * Returns the error for a transfer the check found problems with: the first problem says it, all are on `reasons`.
 *
 * @param {TransferCheck} check - What the check found.
 * @returns {ConcordiumTransferError} The error.
 */
function blockedTransfer (check) {
  const [first, ...more] = check.reasons
  const message = more.length ? `${first.message} (and ${more.length} more: see reasons)` : first.message
  return new ConcordiumTransferError(message, { reason: first.reason, reasons: check.reasons })
}

/**
 * A Concordium account with its keys: everything a read-only account reads, plus signing messages, sending CCD,
 * transferring PLT and CIS-2 tokens, and sponsored PLT transfers (a sponsor pays the fee). Accounts are got from
 * `WalletManagerConcordium` by their path, 'provider/identity/account'.
 *
 * @example
 * const account = await wallet.getAccountByPath('0/0/0')
 * const { hash, fee } = await account.sendTransaction({ to: recipient, value: 1_000_000n })   // 1 CCD
 */
export default class WalletAccountConcordium extends WalletAccountReadOnlyConcordium {
  /**
   * Creates a new wallet account. Accounts are made by `WalletManagerConcordium` (`getAccountByPath`), which passes its
   * key derivation and node connection.
   *
   * @param {Object} options - What the account is made from.
   * @param {ConcordiumHdWallet} options.wallet - The wallet's key derivation (from its seed).
   * @param {() => Promise<ConcordiumGRPCClient>} [options.getClient] - Returns the node client to use; without it, every
   *   call that needs the node fails, saying so (`ProviderRequiredError`).
   * @param {() => Promise<CryptographicParameters>} options.getGlobal - Returns the network's cryptographic parameters
   *   (to work out the address).
   * @param {typeof fetch} [options.fetch] - The HTTP function for CIS-2 metadata documents (default: the global fetch).
   * @param {'Mainnet' | 'Testnet'} options.network - The network whose keys are derived.
   * @param {number} options.providerIndex - The identity provider's number.
   * @param {number} options.identityIndex - The identity's number with that provider.
   * @param {number} options.credNumber - The account's number under the identity.
   * @param {string} [options.address] - The account's Base58 address, when already known.
   */
  constructor ({
    wallet, getClient, getGlobal, fetch: fetchFn = (url, options) => fetch(url, options),
    network, providerIndex, identityIndex, credNumber, address
  }) {
    // The read-only part shares the wallet manager's node connection (and HTTP for CIS-2 metadata).
    super(address, {}, {
      getClient: getClient ?? (async () => { throw new ProviderRequiredError('No node connection: get accounts from WalletManagerConcordium.') }),
      fetch: fetchFn
    })
    /** @private */
    this._wallet = wallet
    /** @private */
    this._getGlobal = getGlobal
    /** @private */
    this._network = network
    /** @private */
    this._providerIndex = providerIndex
    /** @private */
    this._identityIndex = identityIndex
    /** @private */
    this._credNumber = credNumber
  }

  /**
   * True if the account has been disposed.
   *
   * @type {boolean}
   */
  get disposed () { return this._disposed === true }

  /**
   * The derivation path of this account: its identity provider, identity and account numbers, as
   * 'provider/identity/account' (Concordium's keys are derived from these three numbers, not a BIP-44 path).
   *
   * @type {string}
   */
  get path () { return `${this._providerIndex}/${this._identityIndex}/${this._credNumber}` }

  /**
   * The account's key pair (Ed25519). After `dispose()`, the public key is kept and the private key is null.
   *
   * @type {KeyPair}
   */
  get keyPair () {
    if (this._disposed) return { publicKey: this._disposedPublicKey, privateKey: null }
    return {
      publicKey: this._wallet.getAccountPublicKey(this._providerIndex, this._identityIndex, this._credNumber),
      privateKey: this._wallet.getAccountSigningKey(this._providerIndex, this._identityIndex, this._credNumber)
    }
  }

  /**
   * Returns the account's address, worked out from its keys and the network's cryptographic parameters when not
   * already known.
   *
   * @returns {Promise<string>} The account's Base58 address.
   * @throws {Error} If the address has to be worked out and the node cannot be asked for the network's parameters.
   */
  async getAddress () {
    if (this._addr) return this._addr
    const global = await this._getGlobal()
    const onChainCommitmentKey = global?.onChainCommitmentKey ?? global?.value?.onChainCommitmentKey
    const credId = this._wallet.getCredentialId(
      this._providerIndex, this._identityIndex, this._credNumber, { onChainCommitmentKey }
    )
    // getCredentialId returns a Buffer; getAccountAddress takes the hex string.
    this._addr = this._sdk.getAccountAddress(credId.toString('hex')).toString()
    return this._addr
  }

  /**
   * Returns a read-only copy of the account: it reads (balances, quotes, receipts, metadata, signature checks) but holds
   * no keys, so it cannot sign or send. It shares this account's node connection; the same copy is returned each time.
   *
   * @returns {Promise<WalletAccountReadOnlyConcordium>} The read-only account.
   */
  async toReadOnlyAccount () {
    if (!this._readOnlyAccount) {
      this._readOnlyAccount = new WalletAccountReadOnlyConcordium(await this.getAddress(), {}, {
        getClient: () => this._getClient(),
        fetch: (url, options) => this._fetch(url, options)
      })
    }
    return this._readOnlyAccount
  }

  /**
   * Disposes the account: drops its key derivation, so the private key is no longer reachable. The public key stays
   * readable through `keyPair`. A second call does nothing.
   */
  dispose () {
    if (this._disposed) return
    this._disposedPublicKey = this._wallet?.getAccountPublicKey(
      this._providerIndex, this._identityIndex, this._credNumber) ?? null
    this._disposed = true
    this._wallet = null
  }

  /** @private */
  _requireNotDisposed () {
    if (this._disposed) throw new DisposalError('The account has been disposed.')
  }

  /** @private */
  _signer () {
    // Every signature goes through here: a disposed account has no key derivation left.
    this._requireNotDisposed()
    const keyHex = Buffer.from(
      this._wallet.getAccountSigningKey(this._providerIndex, this._identityIndex, this._credNumber)
    ).toString('hex')
    const s = this._sdk
    return s.buildBasicAccountSigner(keyHex)
  }

  /** @private */
  async _buildTransfer ({ to, value }) {
    const s = this._sdk
    const client = await this._getClient()
    const sender = s.AccountAddress.fromBase58(await this.getAddress())
    const toAddress = s.AccountAddress.fromBase58(to)
    const { nonce } = await client.getNextAccountNonce(sender)
    const amount = s.CcdAmount.fromMicroCcd(BigInt(value))
    const header = { sender, nonce, expiry: s.TransactionExpiry.futureMinutes(60) }
    return s.Transaction.transfer({ toAddress, amount }).addMetadata(header).build()
  }

  /**
   * Signs a transaction: builds a CCD transfer from this account, with the account's next nonce from the node and an
   * expiry one hour ahead, and signs it. Nothing is sent.
   *
   * @param {Transaction} tx - The transfer: the recipient's Base58 address and the amount in microCCD.
   * @returns {Promise<SignedTransaction>} The signed transaction, ready for `sendTransaction`.
   * @throws {Error} If the recipient is not a Base58 account address.
   * @throws {Error} If the node cannot be asked for the nonce.
   * @throws {DisposalError} If the account has been disposed (its keys are gone).
   */
  async signTransaction (tx) {
    const transaction = await this._buildTransfer(tx)
    return this._sdk.Transaction.signAndFinalize(transaction, this._signer())
  }

  // The node connection to send with. A transaction's hash is known before it is sent (sha256 of the block item), so if
  // sending fails without the node refusing it, the error still has the hash: it may have reached the node. Every sending
  // method sends through here (the SDK's PLT and CIS-2 transfers are given this connection).
  /** @private */
  async _sendingClient () {
    const s = this._sdk
    const client = await this._getClient()
    const sendTransaction = async (transaction) => {
      const id = s.sha256([s.Transaction.serializeBlockItem(transaction)]).toString('hex')
      try {
        return await client.sendTransaction(transaction)
      } catch (cause) {
        if (REFUSED.has(cause?.code)) throw cause
        throw new TransactionResultUnknownError(`Sending transaction ${id} failed (${cause?.message ?? cause}); it may still ` +
          'have reached the node. Check it with getTransaction before sending again.', { hash: id, cause })
      }
    }
    return new Proxy(client, {
      get: (target, name) => {
        if (name === 'sendTransaction') return sendTransaction
        const value = Reflect.get(target, name)
        return typeof value === 'function' ? value.bind(target) : value
      }
    })
  }

  // Waits for a sent transaction to be finalized. Every sending method ends here, once the node has accepted the
  // transaction, so from here on every result and every error carries its hash: a refusal on chain is
  // TransactionRejectedError, and a result that cannot be read is TransactionResultUnknownError.
  /** @private */
  async _awaitFinalized (hash) {
    const s = this._sdk
    const id = hash.toString()
    let summary
    try {
      const client = await this._getClient()
      ;({ summary } = await client.waitForTransactionFinalization(hash))
    } catch (cause) {
      throw new TransactionResultUnknownError(`Transaction ${id} was sent, but its outcome could not be read ` +
        `(${cause?.message ?? cause}). Check it with getTransactionReceipt before sending again.`, { hash: id, cause })
    }
    if (!summary) {
      throw new TransactionResultUnknownError(`Transaction ${id} was sent, but the node's answer has no outcome. ` +
        'Check it with getTransactionReceipt before sending again.', { hash: id })
    }
    // The node reports the fee as `cost`, in microCCD.
    const fee = typeof summary.cost === 'bigint' ? summary.cost : undefined
    if (s.isRejectTransaction(summary)) {
      throw new TransactionRejectedError(id, s.getTransactionRejectReason(summary), fee)
    }
    if (fee === undefined) {
      throw new TransactionResultUnknownError(`Transaction ${id} succeeded on chain, but its fee could not be read. ` +
        'Do not send it again.', { hash: id })
    }
    return { hash: id, fee }
  }

  /**
   * Sends a transaction: a CCD transfer, given as a request (built and signed here) or already signed
   * (`signTransaction`). Waits until it is finalized, so a transaction refused on chain is reported as an error, not
   * a result.
   *
   * @param {Transaction | SignedTransaction} tx - The transfer request, or a signed transaction.
   * @returns {Promise<TransactionResult>} The transaction's hash, and the fee paid, in microCCD.
   * @throws {AccountNotCreatedError} If the transfer is a request and this account does not exist on chain.
   * @throws {TransactionError} With reason INSUFFICIENT_BALANCE if there is too little CCD for the amount and the fee:
   *   found before sending (for a request), or refused on chain (then it has the `hash` and the `fee` paid).
   * @throws {TransactionRejectedError} If the transaction is finalized but refused on chain for another reason (its fee
   *   was paid).
   * @throws {TransactionResultUnknownError} If the transaction was sent, or may have been, but its result is not known
   *   (the error has the hash: look it up before sending again).
   * @throws {ProviderError} If the node's answer has no CCD balance (nothing is sent).
   * @throws {Error} If the recipient is not a Base58 account address (nothing is sent).
   * @throws {Error} If the node refuses the transaction (nothing is sent; e.g. a nonce or signature problem).
   * @throws {Error} If the node cannot be asked before the transaction is sent (nothing is sent).
   * @throws {DisposalError} If the account has been disposed and the transfer is a request (it needs the key to sign).
   */
  async sendTransaction (tx) {
    const isRequest = tx && typeof tx === 'object' && 'to' in tx && 'value' in tx
    if (isRequest) {
      this._requireNotDisposed() // before the checks, which would otherwise report something else first
      // Enough CCD for the amount and the fee? Said before anything is sent.
      const [balance, { fee }] = await Promise.all([this.getBalance(), this.quoteSendTransaction(tx)])
      const needed = BigInt(tx.value) + fee
      if (balance < needed) {
        throw new TransactionError(`This account holds ${units(balance, 6)} CCD; the transfer needs ${units(needed, 6)} CCD ` +
          `(${units(BigInt(tx.value), 6)} plus a fee of ${units(fee, 6)}).`, { reason: TransactionErrorReason.INSUFFICIENT_BALANCE })
      }
    }
    const client = await this._sendingClient()
    const signed = isRequest ? await this.signTransaction(tx) : tx

    const hash = await client.sendTransaction(signed)
    try {
      return await this._awaitFinalized(hash)
    } catch (e) {
      if (e instanceof TransactionRejectedError && e.rejectReason?.tag === 'AmountTooLarge') {
        // Sent and refused: the error keeps the hash and the fee paid.
        throw Object.assign(new TransactionError('The chain refused the transfer: this account holds too little CCD for it.',
          { reason: TransactionErrorReason.INSUFFICIENT_BALANCE, cause: e }), { hash: e.hash, fee: e.fee })
      }
      throw e
    }
  }

  /**
   * Signs a message with the account's key, as Concordium's wallets sign messages (the message is bound to the
   * account's address).
   *
   * @param {string} message - The message to sign.
   * @returns {Promise<string>} The message's signature, as JSON text (for `verify`).
   * @throws {DisposalError} If the account has been disposed (its keys are gone).
   */
  async sign (message) {
    const s = this._sdk
    const sender = s.AccountAddress.fromBase58(await this.getAddress())
    const sig = await s.signMessage(sender, message, this._signer())
    return JSON.stringify(sig)
  }

  /**
   * Transfers a token to another address: a PLT or a CIS-2 token. Checked first, as `checkTransfer` checks it: if anything
   * would refuse it, nothing is sent. Waits until the transfer is finalized. For CIS-2, the
   * contract's transfer is dry-run on the node first, and the energy allowed is 20 % above what the dry run used.
   *
   * @param {TransferOptions} options - The transfer's options: the token (a PLT symbol, or
   *   'cis2:<index>:<subindex>:<tokenIdHex>'), the recipient's Base58 address and the amount in the token's base units.
   * @returns {Promise<TransferResult>} The transfer's hash, and the fee paid, in microCCD.
   * @throws {ConcordiumTransferError} If the transfer cannot happen (nothing is sent; `reasons` lists every reason), or the
   *   chain refused it (then it has the `hash`, the `rejectReason` and the `fee` paid).
   * @throws {InvalidTokenError} If there is no such PLT on this network (nothing is sent).
   * @throws {ValueError} If the recipient is not an account address (nothing is sent).
   * @throws {WdkError} If a PLT's decimals cannot be determined (nothing is sent).
   * @throws {WdkError} If the CIS-2 dry run fails (nothing is sent; the message has the contract's reason).
   * @throws {ProviderError} If the node's answer has no CCD balance (nothing is sent).
   * @throws {SyntaxError} If the token is a CIS-2 identifier that cannot be read (nothing is sent).
   * @throws {Error} If the node refuses the transfer (nothing is sent).
   * @throws {Error} If the node cannot be asked before the transaction is sent (nothing is sent).
   * @throws {TransactionResultUnknownError} If the transaction was sent, or may have been, but its result is not known
   *   (the error has the hash: look it up before sending again).
   * @throws {DisposalError} If the account has been disposed (its keys are gone).
   */
  async transfer ({ token, recipient, amount }) {
    this._requireNotDisposed() // before the checks, which would otherwise report something else first
    const check = await this.checkTransfer({ token, recipient, amount })
    if (!check.ok) throw blockedTransfer(check)
    const ref = parseTokenRef(token)
    try {
      return ref.kind === 'cis2'
        ? await this._cis2Transfer(ref, recipient, BigInt(amount))
        : await this._pltTransfer(ref, recipient, BigInt(amount))
    } catch (e) {
      throw await this._explainRefusal(e, { sender: await this.getAddress(), token: ref.kind === 'plt' ? ref.symbol : undefined })
    }
  }

  // Turns a refusal into ConcordiumTransferError, in checkTransfer's reasons: the chain's (TransactionRejectedError, whose
  // hash and fee it keeps), or the SDK's own check just before sending (nothing was sent). Anything else is returned as it
  // is; above all TransactionResultUnknownError, whose transaction may be on chain. When the token "does not permit" it, the
  // token's rules as they are now say why: paused, or the account the chain names on its deny list or not on its allow list.
  /** @private */
  async _explainRefusal (e, { sender, token }) {
    const R = ConcordiumTransferErrorReason
    const refused = (reason, message, account, { hash, rejectReason, fee } = {}) => {
      const said = hash ? `The chain refused the transfer: ${message}` : message
      return new ConcordiumTransferError(said, { reason, reasons: [{ reason, message, ...(account ? { account } : {}) }], hash, rejectReason, fee, cause: e })
    }
    /** Why the token does not permit it, from its rules now; null if they do not say. */
    const whyNotPermitted = async (tokenName, named) => {
      try {
        if ((await this.getTokenRules(tokenName)).paused) return [R.TOKEN_PAUSED, `${tokenName} is paused.`, undefined]
        if (!named) return null
        const party = named === sender ? 'SENDER' : 'RECIPIENT'
        const who = party === 'SENDER' ? 'The sending account' : 'The recipient'
        const standing = await this.getTokenAccountStatus(tokenName, named)
        if (standing.onDenyList === true) return [R[`${party}_ON_DENY_LIST`], `${who} is on ${tokenName}'s deny list.`, named]
        if (standing.onAllowList === false) return [R[`${party}_NOT_ON_ALLOW_LIST`], `${who} is not on ${tokenName}'s allow list.`, named]
      } catch { /* the rules could not be read: say what the chain said */ }
      return null
    }

    // The SDK's own check just before sending (plt.Token.transfer validates): nothing was sent.
    if (e instanceof plt.Token.PausedError) return refused(R.TOKEN_PAUSED, `${e.tokenId} is paused: no transfers are possible until its issuer resumes it.`)
    if (e instanceof plt.Token.InsufficientFundsError) return refused(R.INSUFFICIENT_TOKEN_BALANCE, 'This account holds too little of the token.', sender)
    if (e instanceof plt.Token.NotAllowedError) {
      const named = e.receiver?.address ?? String(e.receiver)
      const why = token ? await whyNotPermitted(token, named) : null
      return why ? refused(...why) : refused(R.OPERATION_NOT_PERMITTED, e.message, named)
    }

    if (!(e instanceof TransactionRejectedError)) return e
    const chain = { hash: e.hash, rejectReason: e.rejectReason, fee: e.fee }
    const rr = e.rejectReason
    if (rr?.tag === 'TokenUpdateTransactionFailed') {
      const tokenName = rr.contents?.tokenId?.value ?? String(rr.contents?.tokenId ?? '')
      let decoded
      try { decoded = plt.parseTokenModuleRejectReason(rr.contents) } catch { decoded = rr.contents }
      const named = decoded?.details?.address ? String(decoded.details.address.address ?? decoded.details.address) : undefined
      switch (decoded?.type) {
        case 'tokenBalanceInsufficient':
          return refused(R.INSUFFICIENT_TOKEN_BALANCE, `the sending account holds too little ${tokenName}.`, sender, chain)
        case 'addressNotFound':
          return named === sender
            ? refused(R.SENDER_NOT_FOUND, 'the sending account is not on chain.', named, chain)
            : refused(R.RECIPIENT_NOT_FOUND, 'there is no account at the recipient\'s address.', named, chain)
        case 'operationNotPermitted': {
          const why = await whyNotPermitted(tokenName, named)
          if (why) return refused(why[0], why[1].replace(/^./, (c) => c.toLowerCase()), why[2], chain)
          return refused(R.OPERATION_NOT_PERMITTED, `${tokenName} does not permit it${named ? ` for ${named}` : ''}` +
            `${decoded.details?.reason ? ` ("${decoded.details.reason}")` : ''}.`, named, chain)
        }
        default:
          return refused(R.REJECTED, `${tokenName} refused it (${decoded?.type ?? 'unknown'}).`, undefined, chain)
      }
    }
    if (rr?.tag === 'RejectedReceive') {
      const why = CIS2_REFUSALS[Number(rr.rejectReason)] ?? `code ${rr.rejectReason}`
      return refused(R.CONTRACT_REFUSED, `the token's contract refused it: ${why}.`, undefined, chain)
    }
    if (rr?.tag === 'AmountTooLarge') return refused(R.INSUFFICIENT_BALANCE, 'the paying account holds too little CCD.', undefined, chain)
    return refused(R.REJECTED, `it was rejected (${rr?.tag ?? 'unknown reason'}).`, undefined, chain)
  }

  /** @private */
  async _pltTransfer (ref, recipient, amount) {
    const s = this._sdk
    const client = await this._sendingClient()
    const tok = await plt.Token.fromId(client, plt.TokenId.fromString(ref.symbol))
    const sender = s.AccountAddress.fromBase58(await this.getAddress())
    const recip = s.AccountAddress.fromBase58(recipient)
    const decimals = tokenDecimals(tok)
    if (decimals == null) {
      throw new WdkError('transfer: could not determine PLT decimals. token.info keys = [' +
        Object.keys(tok?.info || {}).join(', ') + ']')
    }
    const amt = plt.TokenAmount.create(amount, decimals) // base units, no scaling
    const hash = await plt.Token.transfer(
      tok, sender, { recipient: recip, amount: amt }, this._signer(),
      undefined, { autoScale: false, validate: true }
    )
    return this._awaitFinalized(hash)
  }

  /** @private */
  async _cis2Transfer (ref, recipient, amount) {
    const s = this._sdk
    const contract = await this._cis2Contract(ref, await this._sendingClient())
    const from = s.AccountAddress.fromBase58(await this.getAddress())
    const to = s.AccountAddress.fromBase58(recipient)
    const transfer = { tokenId: ref.tokenId, tokenAmount: amount, from, to }
    const energy = await this._cis2Energy(contract, from, transfer)
    const hash = await contract.transfer({ senderAddress: from, energy }, transfer, this._signer())
    return this._awaitFinalized(hash)
  }

  /** @private */
  async _cis2Energy (contract, from, transfer) {
    const s = this._sdk
    const dry = await contract.dryRun.transfer(from, transfer)
    if (dry?.tag !== 'success') {
      throw new WdkError('CIS-2 transfer dry-run failed: ' + (dry?.reason?.tag ?? 'see node'))
    }
    const buffered = (BigInt(dry.usedEnergy.value) * 12n) / 10n
    return s.Energy.create(buffered)
  }

  // Sponsored transactions (Concordium-specific, beyond WDK's interface) let a token holder spend WITHOUT holding
  // CCD: a sponsor account co-signs and pays the fee. A sponsored transaction carries TWO signatures, the account's
  // (the sender's) and the sponsor's, and EITHER may sign first. That gives FOUR signing scenarios, all supported
  // here, with signing separate from sending:
  //
  //   buildSponsorableTransfer(...)   -> unsigned signable (sender metadata + sponsor set)
  //   1. signAsAccountToBeSponsored() account signs first -> awaiting sponsor
  //   2. signAsAccountPreSponsored()  account signs after -> complete
  //   3. signAsSponsorToBeSigned()    sponsor signs first -> awaiting account
  //   4. signAsSponsorSigned()        sponsor signs after -> complete
  //   submitSponsored(...)            send a fully-signed transaction
  //
  //   Order "sponsor first":  build -> (3) -> (2) -> submit
  //   Order "account first":  build -> (1) -> (4) -> submit
  //
  // The sender builds (it owns the nonce and is told the sponsor address). Each sign method only ADDS a signature and
  // returns JSON; submit finalizes and sends.

  /**
   * Builds an unsigned, sponsorable PLT transfer from this account (the sender): the transfer, the sender's next nonce
   * and an expiry 30 minutes ahead, and the sponsor's address. Nothing is signed or sent.
   *
   * @param {BuildSponsorableTransferOptions} options - The transfer, and who sponsors it.
   * @returns {Promise<SponsoredTransactionJSON>} The unsigned transaction, as JSON to pass between the signers.
   * @throws {NotImplementedError} If the token is a CIS-2 token (sponsored transfers support PLTs only).
   * @throws {ConcordiumTransferError} If the transfer cannot happen (`reasons` lists every reason).
   * @throws {InvalidTokenError} If there is no such PLT on this network.
   * @throws {ValueError} If the recipient or sponsor is not an account address.
   * @throws {WdkError} If the PLT's decimals cannot be determined.
   * @throws {ProviderError} If the node's answer has no CCD balance.
   * @throws {Error} If the node cannot be asked (the node client's error).
   */
  async buildSponsorableTransfer ({ token, recipient, amount, sponsorAddress }) {
    const ref = parseTokenRef(token)
    if (ref.kind !== 'plt') {
      throw new NotImplementedError('Sponsored transfers currently target PLT tokens (the stablecoin case).')
    }
    // Checked first, with the sponsor as the payer of the fee: nothing is built for a transfer that cannot happen.
    const check = await this.checkTransfer({ token, recipient, amount, sponsorAddress })
    if (!check.ok) throw blockedTransfer(check)
    const s = this._sdk
    const client = await this._getClient()
    const tok = await plt.Token.fromId(client, plt.TokenId.fromString(ref.symbol))
    const decimals = tokenDecimals(tok)
    if (decimals == null) throw new WdkError('buildSponsorableTransfer: could not determine PLT decimals.')
    const amt = plt.TokenAmount.create(BigInt(amount), decimals)
    const op = { transfer: { recipient: plt.CborAccountAddress.fromAccountAddress(s.AccountAddress.fromBase58(recipient)), amount: amt } }
    const payload = plt.createTokenUpdatePayload(plt.TokenId.fromString(ref.symbol), op)
    const sender = s.AccountAddress.fromBase58(await this.getAddress())
    const { nonce } = await client.getNextAccountNonce(sender)
    const signable = s.Transaction.tokenUpdate(payload)
      .addMetadata({ sender, nonce, expiry: s.TransactionExpiry.futureMinutes(30) })
      .addSponsor(s.AccountAddress.fromBase58(sponsorAddress))
      .build()
    return s.Transaction.toJSON(signable)
  }

  /**
   * Signs a sponsorable transaction as its sender, first: the result still needs the sponsor's signature (scenario 1).
   *
   * @param {SponsoredTransactionJSON} transactionJson - The unsigned transaction, from `buildSponsorableTransfer`.
   * @returns {Promise<SponsoredTransactionJSON>} The transaction with the sender's signature added.
   * @throws {DisposalError} If the account has been disposed (its keys are gone).
   */
  async signAsAccountToBeSponsored (transactionJson) {
    return this._addAccountSignature(transactionJson)
  }

  /**
   * Signs a sponsorable transaction as its sender, after the sponsor: the result is complete, ready for
   * `submitSponsored` (scenario 2).
   *
   * @param {SponsoredTransactionJSON} sponsorSignedJson - The transaction, already signed by the sponsor.
   * @returns {Promise<SponsoredTransactionJSON>} The transaction with both signatures.
   * @throws {DisposalError} If the account has been disposed (its keys are gone).
   */
  async signAsAccountPreSponsored (sponsorSignedJson) {
    return this._addAccountSignature(sponsorSignedJson)
  }

  /**
   * Signs a sponsorable transaction as its sponsor, first: the result still needs the sender's signature (scenario 3).
   * This account is the sponsor.
   *
   * @param {SponsoredTransactionJSON} transactionJson - The unsigned transaction, from the sender's
   *   `buildSponsorableTransfer`.
   * @returns {Promise<SponsoredTransactionJSON>} The transaction with the sponsor's signature added.
   * @throws {DisposalError} If the account has been disposed (its keys are gone).
   */
  async signAsSponsorToBeSigned (transactionJson) {
    return this._addSponsorSignature(transactionJson)
  }

  /**
   * Signs a sponsorable transaction as its sponsor, after the sender: the result is complete, ready for
   * `submitSponsored` (scenario 4). This account is the sponsor.
   *
   * @param {SponsoredTransactionJSON} accountSignedJson - The transaction, already signed by the sender.
   * @returns {Promise<SponsoredTransactionJSON>} The transaction with both signatures.
   * @throws {DisposalError} If the account has been disposed (its keys are gone).
   */
  async signAsSponsorSigned (accountSignedJson) {
    return this._addSponsorSignature(accountSignedJson)
  }

  /**
   * Sends a fully signed sponsored transaction (both signatures present) and waits until it is finalized. The sponsor
   * pays the fee.
   *
   * @param {SponsoredTransactionJSON} fullySignedJson - The transaction, signed by the sender and the sponsor.
   * @returns {Promise<TransactionResult>} The transaction's hash, and the fee the sender paid, in microCCD: 0, as the sponsor
   *   pays (`getTransaction` gives what the sponsor paid).
   * @throws {ConcordiumTransferError} If the chain refused it (the sponsor paid the fee): it has the `hash`, the
   *   `rejectReason` and the `fee` the sender paid (0).
   * @throws {TransactionResultUnknownError} If the transaction was sent, or may have been, but its result is not known
   *   (the error has the hash: look it up before sending again).
   * @throws {Error} If a signature is missing (nothing is sent).
   * @throws {Error} If the node refuses the transaction (nothing is sent).
   * @throws {Error} If the node cannot be asked before the transaction is sent (nothing is sent).
   */
  async submitSponsored (fullySignedJson) {
    const s = this._sdk
    const client = await this._sendingClient()
    const signable = s.Transaction.signableFromJSON(fullySignedJson)
    const finalized = s.Transaction.finalize(signable)
    const hash = await client.sendTransaction(finalized)
    try {
      return await this._awaitFinalized(hash)
    } catch (e) {
      // The chain refused it: say why, in checkTransfer's reasons (the sender is the transaction's, not necessarily us).
      throw await this._explainRefusal(e, { sender: String(signable.header.sender.address ?? signable.header.sender) })
    }
  }

  /** @private */
  async _addAccountSignature (json) {
    const s = this._sdk
    const signed = await s.Transaction.sign(s.Transaction.signableFromJSON(json), this._signer())
    return s.Transaction.toJSON(signed)
  }

  /** @private */
  async _addSponsorSignature (json) {
    const s = this._sdk
    const sponsored = await s.Transaction.sponsor(s.Transaction.signableFromJSON(json), this._signer())
    return s.Transaction.toJSON(sponsored)
  }
}
