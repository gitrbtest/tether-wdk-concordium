/**
 * WalletAccountConcordium
 * -------------------------------------------------------------------
 * Extends `WalletAccountReadOnlyConcordium` (the reads: balances, quotes,
 * receipts, metadata, signature checks) with the account's keys: message
 * signing, CCD and token transfers, and sponsored PLT transactions, as Tether's
 * chain modules do (`WalletAccountEvm` extends `WalletAccountReadOnlyEvm`).
 * Account paths identify provider, identity, and credential.
 *
 * Concordium-specific: an address only exists on-chain after identity +
 * credential onboarding, so getBalance throws AccountNotCreatedError for an
 * account that hasn't been created yet (rather than a misleading 0).
 */

import { NotImplementedError } from '@tetherto/wdk-wallet';
import * as plt from '@concordium/web-sdk/plt';
import WalletAccountReadOnlyConcordium, { AccountNotCreatedError, parseTokenRef, tokenDecimals } from './WalletAccountReadOnlyConcordium.js';

// Kept importable from here, where they were before the read-only class existed.
export { AccountNotCreatedError, parseTokenRef };

/**
 * Thrown when a transaction is submitted and FINALIZES, but its on-chain outcome
 * is a rejection (e.g. insufficient balance). The transaction still has a hash
 * and cost the fee — it just didn't do what was asked. Carries the hash and the
 * SDK reject reason so callers can inspect why rather than parse a string.
 */
export class TransactionRejectedError extends Error {
  /**
   * @param {string} hash    The finalized transaction hash.
   * @param {object} [reason] The SDK RejectReason (a tagged object with a `tag`).
   */
  constructor(hash, reason) {
    super(`Transaction ${hash} finalized but was rejected (${reason?.tag ?? 'unknown reason'}).`);
    this.name = 'TransactionRejectedError';
    this.hash = hash;
    this.rejectReason = reason ?? null;
  }
}

export default class WalletAccountConcordium extends WalletAccountReadOnlyConcordium {
  constructor({ wallet, getClient, getGlobal, fetch: fetchFn = (url, options) => fetch(url, options),
                network, providerIndex, identityIndex, credNumber, address }) {
    // The read-only part shares the wallet manager's node connection (and HTTP for CIS-2 metadata).
    super(address, {}, {
      getClient: getClient ?? (async () => { throw new Error('No node connection: get accounts from WalletManagerConcordium.'); }),
      fetch: fetchFn,
    });
    this._wallet = wallet;
    this._getGlobal = getGlobal;
    this._network = network;
    this._providerIndex = providerIndex;
    this._identityIndex = identityIndex;
    this._credNumber = credNumber;
  }

  // ---- IWalletAccount identity ----

  /** Whether this account has been disposed. */
  get disposed() { return this._disposed === true; }

  /** Concordium path "provider/identity/cred". */
  get path() { return `${this._providerIndex}/${this._identityIndex}/${this._credNumber}`; }

  /** The account's key pair (Ed25519). */
  get keyPair() {
    if (this._disposed) return { publicKey: this._disposedPublicKey, privateKey: null };
    return {
      publicKey: this._wallet.getAccountPublicKey(this._providerIndex, this._identityIndex, this._credNumber),
      privateKey: this._wallet.getAccountSigningKey(this._providerIndex, this._identityIndex, this._credNumber),
    };
  }

  // ---- read operations ----

  /** Derive and return the Base58 account address. Overrides the base. */
  async getAddress() {
    if (this._addr) return this._addr;
    const global = await this._getGlobal();
    const onChainCommitmentKey = global?.onChainCommitmentKey ?? global?.value?.onChainCommitmentKey;
    const credId = this._wallet.getCredentialId(
      this._providerIndex, this._identityIndex, this._credNumber, { onChainCommitmentKey }
    );
    // getCredentialId returns a Buffer; getAccountAddress takes the hex string.
    this._addr = this._sdk.getAccountAddress(credId.toString('hex')).toString();
    return this._addr;
  }

  /**
   * A read-only account for the same address: it can read (balances, quotes, receipts, metadata, signature checks)
   * but holds no keys, so it cannot sign or send. It shares this account's node connection.
   * @returns {Promise<WalletAccountReadOnlyConcordium>}
   */
  async toReadOnlyAccount() {
    if (!this._readOnlyAccount) {
      this._readOnlyAccount = new WalletAccountReadOnlyConcordium(await this.getAddress(), {}, {
        getClient: () => this._getClient(),
        fetch: (url, options) => this._fetch(url, options),
      });
    }
    return this._readOnlyAccount;
  }

  /** Erase key references. The public key is kept: it is not secret, and keyPair stays readable. */
  dispose() {
    if (this._disposed) return;
    this._disposedPublicKey = this._wallet?.getAccountPublicKey(
      this._providerIndex, this._identityIndex, this._credNumber) ?? null;
    this._disposed = true;
    this._wallet = null;
  }

  // ---- native CCD transfers ----

  /** Build an AccountSigner for this single-credential, single-key account. */
  _signer() {
    const keyHex = Buffer.from(
      this._wallet.getAccountSigningKey(this._providerIndex, this._identityIndex, this._credNumber)
    ).toString('hex');
    const s = this._sdk;
    return s.buildBasicAccountSigner(keyHex);
  }

  /** Build an unsigned simple-transfer transaction for { to, value(microCCD) }. */
  async _buildTransfer({ to, value }) {
    const s = this._sdk;
    const client = await this._getClient();
    const sender = s.AccountAddress.fromBase58(await this.getAddress());
    const toAddress = s.AccountAddress.fromBase58(to);
    const { nonce } = await client.getNextAccountNonce(sender);
    const amount = s.CcdAmount.fromMicroCcd(BigInt(value));
    const header = { sender, nonce, expiry: s.TransactionExpiry.futureMinutes(60) };
    return s.Transaction.transfer({ toAddress, amount }).addMetadata(header).build();
  }

  /** Sign a transfer, returning the finalized signed transaction (not broadcast). */
  async signTransaction(tx) {
    const transaction = await this._buildTransfer(tx);
    return this._sdk.Transaction.signAndFinalize(transaction, this._signer());
  }

  /**
   * Wait for a submitted transaction to finalize, then turn a rejected on-chain
   * outcome into a thrown error. Shared by every submission method so they all
   * report success and failure the same way.
   * @param {import('@concordium/web-sdk').TransactionHash.Type} hash
   * @returns {Promise<{hash: string, fee: bigint}>} On success (finalized, not rejected).
   * @throws {TransactionRejectedError} If the transaction finalizes in a rejected state.
   * @throws {Error} If the finalized outcome cannot be read.
   */
  async _awaitFinalized(hash) {
    const s = this._sdk;
    const client = await this._getClient();
    const { summary } = await client.waitForTransactionFinalization(hash);
    if (!summary) {
      throw new Error(`Could not read the finalized outcome of transaction ${hash.toString()}.`);
    }
    if (s.isRejectTransaction(summary)) {
      throw new TransactionRejectedError(hash.toString(), s.getTransactionRejectReason(summary));
    }
    return { hash: hash.toString(), fee: extractFee({ summary }) };
  }

  /**
   * Send native CCD. Accepts either a { to, value } transaction (built + signed
   * here) or an already-signed transaction. Waits for finalization and reports a
   * rejected on-chain outcome as an error rather than a normal result.
   * @returns {Promise<{hash: string, fee: bigint}>} On success (finalized, not rejected).
   * @throws {AccountNotCreatedError} If this account does not exist on-chain yet.
   * @throws {TransactionRejectedError} If the transaction finalizes in a rejected state.
   * @throws {Error} If the node rejects the submission (e.g. verification/nonce failure).
   */
  async sendTransaction(tx) {
    const client = await this._getClient();
    const isRequest = tx && typeof tx === 'object' && 'to' in tx && 'value' in tx;
    const signed = isRequest ? await this.signTransaction(tx) : tx;

    const hash = await client.sendTransaction(signed);
    return this._awaitFinalized(hash);
  }

  /** Sign an arbitrary message (Ed25519). */
  async sign(message) {
    const s = this._sdk;
    const sender = s.AccountAddress.fromBase58(await this.getAddress());
    const sig = await s.signMessage(sender, message, this._signer());
    return JSON.stringify(sig);
  }

  /**
   * Transfer a PLT or CIS-2 token. amount is in base units.
   * @returns {Promise<{hash: string, fee: bigint}>} On success (finalized, not rejected).
   * @throws {TransactionRejectedError} If the transfer finalizes in a rejected state.
   * @throws {Error} If token decimals/energy can't be determined, or the node rejects the submission.
   */
  async transfer({ token, recipient, amount }) {
    const ref = parseTokenRef(token);
    return ref.kind === 'cis2'
      ? this._cis2Transfer(ref, recipient, BigInt(amount))
      : this._pltTransfer(ref, recipient, BigInt(amount));
  }

  // ---- PLT (protocol-level token) ----

  async _pltTransfer(ref, recipient, amount) {
    const s = this._sdk;
    const client = await this._getClient();
    const tok = await plt.Token.fromId(client, plt.TokenId.fromString(ref.symbol));
    const sender = s.AccountAddress.fromBase58(await this.getAddress());
    const recip = s.AccountAddress.fromBase58(recipient);
    const decimals = tokenDecimals(tok);
    if (decimals == null) {
      throw new Error('transfer: could not determine PLT decimals. token.info keys = [' +
        Object.keys(tok?.info || {}).join(', ') + ']');
    }
    const amt = plt.TokenAmount.create(amount, decimals);   // base units, no scaling
    const hash = await plt.Token.transfer(
      tok, sender, { recipient: recip, amount: amt }, this._signer(),
      undefined, { autoScale: false, validate: true }
    );
    return this._awaitFinalized(hash);
  }

  // ---- CIS-2 (smart-contract token) ----

  async _cis2Transfer(ref, recipient, amount) {
    const s = this._sdk;
    const contract = await this._cis2Contract(ref);
    const from = s.AccountAddress.fromBase58(await this.getAddress());
    const to = s.AccountAddress.fromBase58(recipient);
    const transfer = { tokenId: ref.tokenId, tokenAmount: amount, from, to };
    const energy = await this._cis2Energy(contract, from, transfer);
    const hash = await contract.transfer({ senderAddress: from, energy }, transfer, this._signer());
    return this._awaitFinalized(hash);
  }

  /** Dry-run a CIS-2 transfer to size the max execution energy (+20% headroom). */
  async _cis2Energy(contract, from, transfer) {
    const s = this._sdk;
    const dry = await contract.dryRun.transfer(from, transfer);
    if (dry?.tag && dry.tag !== 'success') {
      throw new Error('CIS-2 transfer dry-run failed: ' + (dry?.reason?.tag ?? JSON.stringify(dry).slice(0, 140)));
    }
    const usedVal = BigInt(dry?.usedEnergy?.value ?? dry?.usedEnergy ?? 0n);
    const buffered = (usedVal * 12n) / 10n;
    return s.Energy.create(buffered);
  }

  // ---- sponsored transactions ----
  //
  // Concordium-specific; beyond the standard WDK interface. Lets a token holder
  // spend WITHOUT holding CCD: a separate sponsor account co-signs and pays the
  // fee. A sponsored transaction carries TWO signatures — the account (sender)
  // and the sponsor — and EITHER may sign first. That gives FOUR signing
  // scenarios, all supported here, with signing SEPARATED from submission:
  //
  //   buildSponsorableTransfer(...)   -> unsigned signable (sender metadata + sponsor set)
  //   1. signAsAccountToBeSponsored() account signs first -> awaiting sponsor
  //   2. signAsAccountPreSponsored()  account signs after -> complete
  //   3. signAsSponsorToBeSigned()    sponsor signs first -> awaiting account
  //   4. signAsSponsorSigned()        sponsor signs after -> complete
  //   submitSponsored(...)            broadcast a fully-signed transaction
  //
  //   Order "sponsor first":  build -> (3) -> (2) -> submit
  //   Order "account first":  build -> (1) -> (4) -> submit
  //
  // The sender builds (it owns the nonce and is told the sponsor address). Each
  // sign method only ADDS a signature and returns JSON; submit finalizes + sends.

  /**
   * SENDER builds the unsigned sponsorable PLT transfer: payload + sender
   * metadata (this account, nonce, expiry) + the sponsor address. No signatures.
   * @param {{token:string, recipient:string, amount:number|bigint, sponsorAddress:string}} o
   * @returns {Promise<object>} a Transaction.JSON signable object
   */
  async buildSponsorableTransfer({ token, recipient, amount, sponsorAddress }) {
    const ref = parseTokenRef(token);
    if (ref.kind !== 'plt') {
      throw new NotImplementedError('Sponsored transfers currently target PLT tokens (the stablecoin case).');
    }
    const s = this._sdk;
    const client = await this._getClient();
    const tok = await plt.Token.fromId(client, plt.TokenId.fromString(ref.symbol));
    const decimals = tokenDecimals(tok);
    if (decimals == null) throw new Error('buildSponsorableTransfer: could not determine PLT decimals.');
    const amt = plt.TokenAmount.create(BigInt(amount), decimals);
    const op = { transfer: { recipient: plt.CborAccountAddress.fromAccountAddress(s.AccountAddress.fromBase58(recipient)), amount: amt } };
    const payload = plt.createTokenUpdatePayload(plt.TokenId.fromString(ref.symbol), op);
    const sender = s.AccountAddress.fromBase58(await this.getAddress());
    const { nonce } = await client.getNextAccountNonce(sender);
    const signable = s.Transaction.tokenUpdate(payload)
      .addMetadata({ sender, nonce, expiry: s.TransactionExpiry.futureMinutes(30) })
      .addSponsor(s.AccountAddress.fromBase58(sponsorAddress))
      .build();
    return s.Transaction.toJSON(signable);
  }

  /** Scenario 1 — account signs first; result still awaits the sponsor. */
  async signAsAccountToBeSponsored(transactionJson) {
    return this._addAccountSignature(transactionJson);
  }

  /** Scenario 2 — account signs a sponsor-signed transaction; result is complete. */
  async signAsAccountPreSponsored(sponsorSignedJson) {
    return this._addAccountSignature(sponsorSignedJson);
  }

  /** Scenario 3 — sponsor signs first; result still awaits the account. */
  async signAsSponsorToBeSigned(transactionJson) {
    return this._addSponsorSignature(transactionJson);
  }

  /** Scenario 4 — sponsor signs an account-signed transaction; result is complete. */
  async signAsSponsorSigned(accountSignedJson) {
    return this._addSponsorSignature(accountSignedJson);
  }

  /**
   * Broadcast a fully-signed sponsored transaction (both signatures present).
   * @returns {Promise<{hash: string, fee: bigint}>} On success (finalized, not rejected).
   * @throws {TransactionRejectedError} If the transaction finalizes in a rejected state.
   * @throws {Error} If the node rejects the submission.
   */
  async submitSponsored(fullySignedJson) {
    const s = this._sdk;
    const client = await this._getClient();
    const finalized = s.Transaction.finalize(s.Transaction.signableFromJSON(fullySignedJson));
    const hash = await client.sendTransaction(finalized);
    return this._awaitFinalized(hash);
  }

  // -- internal: add one signature (account or sponsor) to a signable JSON --
  async _addAccountSignature(json) {
    const s = this._sdk;
    const signed = await s.Transaction.sign(s.Transaction.signableFromJSON(json), this._signer());
    return s.Transaction.toJSON(signed);
  }

  async _addSponsorSignature(json) {
    const s = this._sdk;
    const sponsored = await s.Transaction.sponsor(s.Transaction.signableFromJSON(json), this._signer());
    return s.Transaction.toJSON(sponsored);
  }
}

/** Pull the fee (microCCD bigint) out of a finalized transaction status. */
function extractFee(status) {
  const cost = status?.summary?.cost ?? status?.cost ?? status?.summary?.energyCost;
  try { return BigInt(cost?.microCcdAmount ?? cost ?? 0n); } catch { return 0n; }
}

