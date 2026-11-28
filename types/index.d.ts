/// <reference lib="es2022.error" />

// Type definitions for @concordium/wdk-wallet-concordium
//
// Built on the Tether base package: the manager extends WalletManager, the
// read-only account extends WalletAccountReadOnly, and the account extends the
// read-only account and implements IWalletAccount, plus
// Concordium-specific extras (tokens, sponsored transactions, account recovery).

import WalletManager, {
  WalletAccountReadOnly,
  IWalletAccount,
  WalletConfig,
  Transaction,
  TransactionResult,
  TransferOptions,
  TransferResult,
  KeyPair,
  WdkError,
} from '@tetherto/wdk-wallet';
import type {
  BlockItemStatus,
  ConcordiumGRPCClient,
  RejectReason,
  Transaction as ConcordiumTransaction,
} from '@concordium/web-sdk';

// The base package's types this module's API uses, so consumers need not depend on it directly.
export type { WalletConfig, Transaction, TransactionResult, TransferOptions, TransferResult, KeyPair };

/**
 * The wallet manager's configuration: WDK's wallet configuration plus the Concordium node to use and which network's
 * keys to derive. `transactionMaxFee` and `transferMaxFee` are accepted, but not applied by this module: fees are not
 * capped.
 */
export interface WalletManagerConcordiumConfig extends WalletConfig {
  /** Derive mainnet keys (true) or testnet keys (false). It does not check which chain the node is on. */
  useMainnetKeyDerivation: boolean;
  /**
   * The Concordium node's gRPC address: an absolute HTTP(S) URL with no credentials, path, query or fragment; HTTPS
   * uses TLS (default ports: 443 for HTTPS, 80 for HTTP).
   */
  grpcUrl: string;
}

/** The configuration for Concordium's mainnet: mainnet key derivation and Concordium's public mainnet node. */
export const CONCORDIUM_MAINNET_CONFIG: Pick<WalletManagerConcordiumConfig, 'useMainnetKeyDerivation' | 'grpcUrl'>;
/** The configuration for Concordium's testnet: testnet key derivation and Concordium's public testnet node. */
export const CONCORDIUM_TESTNET_CONFIG: Pick<WalletManagerConcordiumConfig, 'useMainnetKeyDerivation' | 'grpcUrl'>;

/** Which identity's accounts to recover, and how far to look. */
export interface RecoverAccountsForIdentityOptions {
  /** The identity provider's number. */
  providerIndex: number;
  /** The identity's number with that provider. */
  identityIndex: number;
  /** The first account number to look for (default: 0). */
  startIndex?: number;
  /** Stop after this many account numbers in a row have no account (default: 3). */
  gapLimit?: number;
  /** The last account number to look for (default: 50; at most 255). */
  maxIndex?: number;
}

/** A native CCD transfer: the base package's `Transaction` (the recipient's Base58 address, the amount in microCCD). */
export type TransactionRequest = Transaction;

/** A fee quote, in microCCD, returned without sending: the base package's `Omit<TransactionResult, 'hash'>`. */
export type FeeQuote = Omit<TransactionResult, 'hash'>;

/** A CIS-2 token's metadata: the URL its contract publishes on chain, and the JSON document there. */
export interface Cis2Metadata {
  /** The metadata URL the token's contract publishes on chain. */
  url: string;
  /** The JSON document at that URL (name, symbol, decimals …). */
  metadata: Record<string, unknown>;
}

/** A node connection a read-only account can share, as a full account's `toReadOnlyAccount` does. */
export interface SharedNodeConnection {
  /** Returns the Concordium node client to use (without it, the configuration's node is used). */
  getClient?: () => Promise<ConcordiumGRPCClient>;
  /** The HTTP function for CIS-2 metadata documents (default: the global fetch). */
  fetch?: typeof fetch;
}

/** A signed native CCD transfer, not yet sent, as Concordium's SDK represents it. */
export type SignedTransaction = ConcordiumTransaction.Finalized;

/**
 * A sponsored transaction in Concordium's SDK's JSON form (`Transaction.JSON`), passed between the build, sign and
 * submit steps. Treat it as an opaque value.
 */
export type SponsoredTransactionJSON = ConcordiumTransaction.JSON;

/** The options to build a sponsorable PLT transfer. */
export interface BuildSponsorableTransferOptions {
  /** The PLT to transfer, by its symbol ('TN' or 'plt:TN'); sponsored transfers support PLTs only. */
  token: string;
  /** The recipient's Base58 address. */
  recipient: string;
  /** The amount, in the token's base units. */
  amount: number | bigint;
  /** The Base58 address of the sponsor, the account that co-signs and pays the fee. */
  sponsorAddress: string;
}

/** The error an account is refused with when there is no account on chain at its address or path. */
export class AccountNotCreatedError extends WdkError {
  constructor(address?: string, options?: { path?: string });
  /** The Base58 address that has no account, when known. */
  address?: string;
  /** The account path ('provider/identity/account') that has no account on chain, when the account was looked for by its path. */
  path?: string;
}

/**
 * The error a transaction is reported with when it was sent and finalized, but refused on chain (e.g. not enough
 * funds). The transaction was included in a block and its fee was paid.
 */
export class TransactionRejectedError extends WdkError {
  constructor(hash: string, reason?: RejectReason, fee?: bigint);
  /** The finalized transaction's hash. */
  hash: string;
  /** Why the chain refused it, as Concordium's SDK reports it (with its `tag`), or null if not known. */
  rejectReason: RejectReason | null;
  /** The fee paid, in microCCD, when known. */
  fee?: bigint;
}

/**
 * The error a transaction is reported with when it was sent, but its result could not be read: the node could not be
 * asked while waiting for it, its answer had no outcome, or the fee of a successful transaction could not be read.
 * The transaction may well be on chain: look it up by its hash (`getTransactionReceipt`) before sending it again.
 */
export class TransactionResultUnknownError extends WdkError {
  constructor(message: string, options: { hash: string; cause?: unknown });
  /** The sent transaction's hash. */
  hash: string;
}

/**
 * The error a CIS-2 token's metadata is reported with when the document at its metadata URL cannot be used: the server
 * cannot be reached, answers with an HTTP error, or sends something that is not a JSON object.
 */
export class Cis2MetadataError extends WdkError {
  constructor(message: string, options: { url: string; status?: number; cause?: unknown });
  /** The metadata URL the token's contract publishes on chain. */
  url: string;
  /** The server's HTTP status, when it answered. */
  status?: number;
}

/**
 * A Concordium account that can only read: no keys, so it cannot sign or send. Get one from a full account
 * (toReadOnlyAccount, sharing its node connection), or for any address with a configuration such as
 * CONCORDIUM_TESTNET_CONFIG.
 */
export class WalletAccountReadOnlyConcordium extends WalletAccountReadOnly {
  constructor(address?: string, config?: Partial<WalletManagerConcordiumConfig>, connection?: SharedNodeConnection);

  // ---- reads ----
  getAddress(): Promise<string>;
  /** The account's CCD balance, in microCCD. */
  getBalance(): Promise<bigint>;
  /** The CCD balance of any account, by its Base58 address, in microCCD. */
  getBalanceForAddress(address: string): Promise<bigint>;
  /**
   * The node's status for a transaction, or null if the node does not know the hash; if the node cannot be asked, its
   * error is thrown.
   * @deprecated The base package deprecates this in favour of `getTransaction`.
   */
  getTransactionReceipt(hash: string): Promise<BlockItemStatus | null>;
  /** Not supported: rejects with NotImplementedError. */
  getTransaction(hash: string): Promise<never>;
  /** Whether a signature, as `sign` returns it (JSON text), is this account's signature of the message. */
  verify(message: string, signature: string): Promise<boolean>;
  /** The fee a native CCD transfer would cost, in microCCD, without sending it. */
  quoteSendTransaction(tx: Transaction): Promise<Omit<TransactionResult, 'hash'>>;

  // ---- tokens (generic over PLT and CIS-2) ----
  /** The balance of a PLT ('TN' or 'plt:TN') or CIS-2 token ('cis2:<index>:<subindex>:<tokenIdHex>'), in base units. */
  getTokenBalance(tokenAddress: string): Promise<bigint>;
  /** The fee a token transfer would cost, in microCCD, without sending it. */
  quoteTransfer(options: TransferOptions): Promise<Omit<TransferResult, 'hash'>>;
  /** A CIS-2 token's metadata: its URL, and the document found there; throws Cis2MetadataError if it cannot be used. */
  getCis2Metadata(tokenAddress: string): Promise<Cis2Metadata>;
}

export class WalletAccountConcordium extends WalletAccountReadOnlyConcordium implements IWalletAccount {
  get disposed(): boolean;
  /** The account's path, 'provider/identity/account'. */
  get path(): string;
  /** The account's key pair (the private key is null once the account is disposed). */
  get keyPair(): KeyPair;
  /** A read-only account for the same address (no keys), sharing this account's node connection. */
  toReadOnlyAccount(): Promise<WalletAccountReadOnlyConcordium>;
  dispose(): void;

  // ---- messages ----
  /** Signs a message with the account's key, returning the signature as JSON text. */
  sign(message: string): Promise<string>;

  // ---- native CCD ----
  /** Signs a native CCD transfer, without sending it. */
  signTransaction(tx: Transaction): Promise<SignedTransaction>;
  /** Sends native CCD: a { to, value } transfer, or one already signed by `signTransaction`. */
  sendTransaction(tx: Transaction | SignedTransaction): Promise<TransactionResult>;

  // ---- tokens (generic over PLT and CIS-2) ----
  transfer(options: TransferOptions): Promise<TransferResult>;

  // ---- sponsored transactions (Concordium extension) ----
  /** SENDER builds the unsigned sponsorable PLT transfer (sets sender metadata + sponsor). */
  buildSponsorableTransfer(options: BuildSponsorableTransferOptions): Promise<SponsoredTransactionJSON>;
  /** (1) account signs first — result still awaits the sponsor. */
  signAsAccountToBeSponsored(tx: SponsoredTransactionJSON): Promise<SponsoredTransactionJSON>;
  /** (2) account signs a sponsor-signed transaction — result is complete. */
  signAsAccountPreSponsored(tx: SponsoredTransactionJSON): Promise<SponsoredTransactionJSON>;
  /** (3) sponsor signs first — result still awaits the account. */
  signAsSponsorToBeSigned(tx: SponsoredTransactionJSON): Promise<SponsoredTransactionJSON>;
  /** (4) sponsor signs an account-signed transaction — result is complete. */
  signAsSponsorSigned(tx: SponsoredTransactionJSON): Promise<SponsoredTransactionJSON>;
  /** Broadcast a fully-signed sponsored transaction (both signatures present). */
  submitSponsored(tx: SponsoredTransactionJSON): Promise<TransactionResult>;
}

/**
 * Concordium's wallet manager: Concordium accounts from a wallet's seed, got by their path 'provider/identity/account'
 * once they exist on chain.
 */
export default class WalletManagerConcordium extends WalletManager {
  constructor(seed: string | Uint8Array, config: WalletManagerConcordiumConfig);
  /** Not supported: an account needs three numbers, so use getAccountByPath. Always rejects with NotImplementedError. */
  getAccount(index?: number, options?: { signerName?: string }): Promise<never>;
  getAccount(signerName: string): Promise<never>;
  /**
   * The account at a path, 'provider/identity/account' (e.g. '0/0/3'). The node is asked each time whether the account
   * exists on chain; rejects with AccountNotCreatedError if it does not.
   */
  getAccountByPath(path: string): Promise<WalletAccountConcordium>;
  /** Not supported (fees depend on each transaction's energy): always rejects. Use the accounts' quote methods. */
  getFeeRates(): Promise<never>;
  /** The protocol-level tokens (PLTs) on the network, by their ids (symbols). */
  listTokens(limit?: number): Promise<string[]>;

  // ---- account recovery ----
  /**
   * The accounts of one identity that exist on chain, found from the seed alone. "Not found" counts as a miss; any
   * other node failure fails the whole search, and no account is returned until every lookup has succeeded.
   */
  recoverAccountsForIdentity(options: RecoverAccountsForIdentityOptions): Promise<WalletAccountConcordium[]>;

  dispose(): void;
}

export { WalletManagerConcordium };
