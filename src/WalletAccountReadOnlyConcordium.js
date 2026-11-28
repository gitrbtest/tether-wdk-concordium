/**
 * WalletAccountReadOnlyConcordium
 * -------------------------------------------------------------------
 * A Concordium account that can only read: its address, CCD and token balances, fee quotes, transaction receipts,
 * CIS-2 metadata and message-signature checks. It holds no keys, so it cannot sign or send. Extends
 * `WalletAccountReadOnly` from `@tetherto/wdk-wallet`, as Tether's chain modules do (e.g. `WalletAccountReadOnlyEvm`);
 * `WalletAccountConcordium` extends this class and adds the keys.
 *
 * Get one from a full account (`await account.toReadOnlyAccount()`, sharing its node connection), or on its own for
 * any address: `new WalletAccountReadOnlyConcordium(address, CONCORDIUM_TESTNET_CONFIG)`.
 */

import { WalletAccountReadOnly, NotImplementedError } from '@tetherto/wdk-wallet';
import * as sdk from '@concordium/web-sdk';
import * as plt from '@concordium/web-sdk/plt';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';
import { parseConfig } from './config.js';

export class AccountNotCreatedError extends Error {
  constructor(address, { path } = {}) {
    const account = path === undefined ? (address ?? '(derived)') : `at path "${path}"`;
    super(`Concordium account ${account} does not exist on-chain yet. ` +
          `It must be created via identity + credential onboarding first.`);
    this.name = 'AccountNotCreatedError';
    this.address = address;
    this.path = path;
  }
}

export default class WalletAccountReadOnlyConcordium extends WalletAccountReadOnly {
  /**
   * @param {string} [address] The Base58 account address (a full account may derive it later).
   * @param {object} [config] The wallet configuration (`useMainnetKeyDerivation`, `grpcUrl`), e.g.
   *   CONCORDIUM_TESTNET_CONFIG, used to connect to the node when no connection is shared.
   * @param {{ getClient?: () => Promise<object>, fetch?: typeof fetch }} [shared] A node connection (and HTTP) to share,
   *   as a full account and its wallet manager do.
   */
  constructor(address, config = {}, { getClient, fetch: fetchFn = (url, options) => fetch(url, options) } = {}) {
    super(address, config);
    this._sdk = sdk;                // the statically-imported @concordium/web-sdk namespace
    this._fetch = fetchFn;          // HTTP for CIS-2 metadata; injectable like getClient
    this._addr = address || null;   // cache for the address (a full account derives it)
    if (getClient) {
      this._getClient = getClient;
    } else {
      const { grpcEndpoint } = parseConfig(config);   // validated before any connection is made
      let client = null;
      this._getClient = async () => {
        if (!client) {
          const { host, port, secure } = grpcEndpoint;
          client = new ConcordiumGRPCNodeClient(host, port, secure ? credentials.createSsl() : credentials.createInsecure());
        }
        return client;
      };
    }
  }

  // ---- read operations ----

  /** The Base58 account address. */
  async getAddress() {
    if (this._addr) return this._addr;
    return super.getAddress();
  }

  /** Native CCD balance (microCCD). Throws AccountNotCreatedError if not on-chain. */
  async getBalance() {
    return this.getBalanceForAddress(await this.getAddress());
  }

  /** Read the CCD balance of an explicit Base58 address. */
  async getBalanceForAddress(addressStr) {
    const client = await this._getClient();
    const addr = this._sdk.AccountAddress.fromBase58(addressStr);
    try {
      const info = await client.getAccountInfo(addr);
      const micro = info?.accountAmount?.microCcdAmount ?? info?.accountAmount ?? 0n;
      return BigInt(micro);
    } catch (e) {
      if (/not found/i.test(e.message || '')) throw new AccountNotCreatedError(addressStr);
      throw e;
    }
  }

  /**
   * Estimate the fee of a transfer without sending, using the SDK's own cost
   * functions: getEnergyCost(type, payload) then convertEnergyToMicroCcd().
   * @returns {Promise<{fee: bigint}>} fee in microCCD
   */
  async quoteSendTransaction(tx) {
    const s = this._sdk;
    const client = await this._getClient();
    const payload = {
      toAddress: s.AccountAddress.fromBase58(tx.to),
      amount: s.CcdAmount.fromMicroCcd(BigInt(tx.value)),
    };
    const energy = s.getEnergyCost(s.AccountTransactionType.Transfer, payload, 1n);
    const chainParams = (await client.getBlockChainParameters());
    const feeAmount = s.convertEnergyToMicroCcd(energy, chainParams?.value ?? chainParams);
    const fee = BigInt(feeAmount?.microCcdAmount ?? feeAmount?.value ?? feeAmount);
    return { fee };
  }

  /** Verify a message signature produced by sign(). */
  async verify(message, signature) {
    const s = this._sdk;
    const sender = s.AccountAddress.fromBase58(await this.getAddress());
    const info = await (await this._getClient()).getAccountInfo(sender);
    return s.verifyMessageSignature(message, JSON.parse(signature), info);
  }

  /** Normalized receipts are unsupported; use getTransactionReceipt. */
  async getTransaction(_hash) {
    throw new NotImplementedError('getTransaction is not supported. Use getTransactionReceipt.');
  }

  async getTransactionReceipt(hash) {
    const s = this._sdk;
    const client = await this._getClient();
    const h = s.TransactionHash.fromHexString(hash);
    try { return (await client.getBlockItemStatus(h)) ?? null; }
    catch { return null; }
  }

  // ---- token operations (PLT and CIS-2) ----
  //
  // Token identifier convention (the WDK `tokenAddress` / `token` string):
  //   PLT:    "USDT"  or  "plt:USDT"            (a protocol-level token symbol)
  //   CIS-2:  "cis2:<index>:<subindex>:<tokenIdHex>"   e.g. "cis2:1234:0:" or
  //           "cis2:1234:0:01"  (tokenIdHex may be empty for single-token contracts)
  // All amounts are in the token's base units (integer bigint).

  /** Balance of a PLT or CIS-2 token for this account, in base units. */
  async getTokenBalance(tokenAddress) {
    const ref = parseTokenRef(tokenAddress);
    return ref.kind === 'cis2' ? this._cis2Balance(ref) : this._pltBalance(ref);
  }

  /** Estimate the fee of a PLT or CIS-2 token transfer. */
  async quoteTransfer({ token, recipient, amount }) {
    const ref = parseTokenRef(token);
    return ref.kind === 'cis2'
      ? this._cis2QuoteTransfer(ref, recipient, BigInt(amount))
      : this._pltQuoteTransfer(ref, recipient, BigInt(amount));
  }

  /**
   * Read a CIS-2 token's descriptive metadata (name, symbol, decimals, ...).
   * Per the CIS-2 standard the contract stores only a metadata *URL* on-chain;
   * the human-readable fields live in the JSON document at that URL. Tokens are
   * identified by (contract, tokenId), not by their potentially shared name or symbol.
   * @param {string} tokenAddress  a "cis2:<index>:<subindex>:<tokenIdHex>" ref
   * @returns {Promise<{url: string, metadata: object | null}>}
   */
  async getCis2Metadata(tokenAddress) {
    const ref = parseTokenRef(tokenAddress);
    if (ref.kind !== 'cis2') {
      throw new NotImplementedError('getCis2Metadata: only CIS-2 tokens carry an on-chain metadata URL.');
    }
    const contract = await this._cis2Contract(ref);
    const { url } = await contract.tokenMetadata(ref.tokenId);
    let metadata = null;
    try { metadata = await (await this._fetch(url)).json(); } catch { /* url unreachable / not JSON */ }
    return { url, metadata };
  }

  // ---- PLT (protocol-level token) ----

  async _pltBalance(ref) {
    const s = this._sdk;
    const client = await this._getClient();
    const token = await plt.Token.fromId(client, plt.TokenId.fromString(ref.symbol));
    const addr = s.AccountAddress.fromBase58(await this.getAddress());
    const bal = await plt.Token.balanceOf(token, addr);
    return bal ? BigInt(bal.value) : 0n;
  }

  async _pltQuoteTransfer(ref, recipient, amount) {
    const s = this._sdk;
    const client = await this._getClient();
    const tok = await plt.Token.fromId(client, plt.TokenId.fromString(ref.symbol));
    const decimals = tokenDecimals(tok);
    if (decimals == null) throw new Error('quoteTransfer: could not determine PLT decimals.');
    const amt = plt.TokenAmount.create(amount, decimals);
    const op = { transfer: { recipient: plt.CborAccountAddress.fromAccountAddress(s.AccountAddress.fromBase58(recipient)), amount: amt } };
    const payload = plt.createTokenUpdatePayload(plt.TokenId.fromString(ref.symbol), op);
    const energy = s.getEnergyCost(s.AccountTransactionType.TokenUpdate, payload, 1n);
    const cp = await client.getBlockChainParameters();
    const feeAmount = s.convertEnergyToMicroCcd(energy, cp?.value ?? cp);
    return { fee: BigInt(feeAmount?.microCcdAmount ?? feeAmount?.value ?? feeAmount) };
  }

  // ---- CIS-2 (smart-contract token) ----

  async _cis2Contract(ref) {
    const s = this._sdk;
    const client = await this._getClient();
    const addr = s.ContractAddress.create(ref.index, ref.subindex);
    // The main SDK re-exports CIS2Contract (export * from './pub/cis2.js'), so no
    // separate '@concordium/web-sdk/cis2' import is needed.
    return s.CIS2Contract.create(client, addr);
  }

  async _cis2Balance(ref) {
    const s = this._sdk;
    const contract = await this._cis2Contract(ref);
    const address = s.AccountAddress.fromBase58(await this.getAddress());
    const bal = await contract.balanceOf({ tokenId: ref.tokenId, address });
    return BigInt(bal);
  }

  async _cis2QuoteTransfer(ref, recipient, amount) {
    const s = this._sdk;
    const client = await this._getClient();
    const contract = await this._cis2Contract(ref);
    const from = s.AccountAddress.fromBase58(await this.getAddress());
    const to = s.AccountAddress.fromBase58(recipient);
    const transfer = { tokenId: ref.tokenId, tokenAmount: amount, from, to };

    // The dry-run reports only the contract EXECUTION energy — not the base
    // transaction cost (header + signature + payload size) that is also charged.
    const dry = await contract.dryRun.transfer(from, transfer);
    if (dry?.tag && dry.tag !== 'success') {
      throw new Error('CIS-2 quote dry-run failed: ' + (dry?.reason?.tag ?? 'see node'));
    }
    const cp = await client.getBlockChainParameters();

    // Build the same Update transaction (declared energy = the used energy) and
    // price it with getEnergyCost, which adds the base cost. This makes the quote
    // equal what the node actually charges (base + execution), matching the PLT
    // path. Fall back to execution-only if this SDK build lacks the helpers.
    let energy = dry.usedEnergy;
    try {
      const tx = contract.createTransfer({ energy: dry.usedEnergy }, transfer);
      energy = s.getEnergyCost(s.AccountTransactionType.Update, tx.payload, 1n);
    } catch { /* older SDK: keep execution-only estimate */ }

    const feeAmount = s.convertEnergyToMicroCcd(energy, cp?.value ?? cp);
    return { fee: BigInt(feeAmount?.microCcdAmount ?? feeAmount?.value ?? feeAmount) };
  }
}

/** Classify a token identifier string as PLT or CIS-2 (see convention above). */
export function parseTokenRef(ref) {
  const str = String(ref).trim();
  if (str.toLowerCase().startsWith('cis2:')) {
    const parts = str.split(':');            // ["cis2", index, subindex, ...idParts]
    return {
      kind: 'cis2',
      index: BigInt(parts[1]),
      subindex: BigInt(parts[2] ?? '0'),
      tokenId: parts.slice(3).join(':'),     // may be "" for single-token contracts
    };
  }
  const symbol = str.toLowerCase().startsWith('plt:') ? str.slice(4) : str;
  return { kind: 'plt', symbol };
}

/** Best-effort lookup of a PLT's decimals from the Token instance. */
export function tokenDecimals(tok) {
  return tok?.info?.decimals
    ?? tok?.info?.state?.decimals
    ?? tok?.moduleState?.decimals
    ?? tok?.info?.moduleState?.decimals;
}
