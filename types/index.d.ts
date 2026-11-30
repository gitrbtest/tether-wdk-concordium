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
  TransferError,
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
 * A token's rules, from getTokenRules. For a protocol-level token (PLT): whether it is paused, and whether it keeps an
 * allow list (only accounts on it may send or receive) and a deny list (accounts on it may not). A CIS-2 token has no
 * standard rules (its contract decides when transferring): every rule is null.
 */
export interface TokenRules {
  kind: 'plt' | 'cis2';
  /** The token's identifier, e.g. 'UPEU' (as the chain spells it) or 'cis2:12754:0:01'. */
  token: string;
  name: string | null;
  decimals: number | null;
  totalSupply: bigint | null;
  paused: boolean | null;
  allowList: boolean | null;
  denyList: boolean | null;
  mintable: boolean | null;
  burnable: boolean | null;
  /** The account that manages the token (its lists, pausing). */
  governanceAccount: string | null;
  metadataUrl: string | null;
}

/** One account's standing with a token, from getTokenAccountStatus. */
export interface TokenAccountStatus {
  token: string;
  address: string;
  /** false for an address with no account on chain (its balance is then 0). */
  exists: boolean;
  /** In the token's base units. */
  balance: bigint;
  /** null when the token keeps no allow list (and for CIS-2 tokens). */
  onAllowList: boolean | null;
  /** null when the token keeps no deny list (and for CIS-2 tokens). */
  onDenyList: boolean | null;
}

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
/**
 * Why a token transfer cannot happen (checkTransfer's reasons): WDK's own TransferErrorReason values plus
 * Concordium's token rules.
 */
export const ConcordiumTransferErrorReason: {
  /** The account that pays the fee (this one, or the sponsor) holds too little CCD for it. */
  readonly INSUFFICIENT_BALANCE: 'INSUFFICIENT_BALANCE';
  /** This account holds too little of the token. */
  readonly INSUFFICIENT_TOKEN_BALANCE: 'INSUFFICIENT_TOKEN_BALANCE';
  /** The amount is not a whole number of base units above 0. */
  readonly INVALID_AMOUNT: 'INVALID_AMOUNT';
  /** The token is paused: no transfers until its issuer resumes it. */
  readonly TOKEN_PAUSED: 'TOKEN_PAUSED';
  readonly SENDER_NOT_FOUND: 'SENDER_NOT_FOUND';
  readonly RECIPIENT_NOT_FOUND: 'RECIPIENT_NOT_FOUND';
  readonly SPONSOR_NOT_FOUND: 'SPONSOR_NOT_FOUND';
  readonly SENDER_NOT_ON_ALLOW_LIST: 'SENDER_NOT_ON_ALLOW_LIST';
  readonly RECIPIENT_NOT_ON_ALLOW_LIST: 'RECIPIENT_NOT_ON_ALLOW_LIST';
  readonly SENDER_ON_DENY_LIST: 'SENDER_ON_DENY_LIST';
  readonly RECIPIENT_ON_DENY_LIST: 'RECIPIENT_ON_DENY_LIST';
  /** A CIS-2 token's contract would refuse the transfer (its own rules). */
  readonly CONTRACT_REFUSED: 'CONTRACT_REFUSED';
  /** Only when the chain refused a sent transfer: the token did not permit it, and its rules now do not say why. */
  readonly OPERATION_NOT_PERMITTED: 'OPERATION_NOT_PERMITTED';
  /** Only when the chain refused a sent transfer, for another reason (see rejectReason). */
  readonly REJECTED: 'REJECTED';
};

/**
 * A token transfer that cannot happen (nothing sent), or that the chain refused (`hash` set; the fee was charged):
 * WDK's TransferError with Concordium's reasons.
 */
export class ConcordiumTransferError extends TransferError {
  constructor(message: string, options: { reason: ConcordiumTransferErrorReason; reasons?: TransferProblem[]; hash?: string; rejectReason?: RejectReason; fee?: bigint; cause?: unknown });
  /** The first reason. */
  reason: ConcordiumTransferErrorReason;
  /** Every reason found, each with a plain message and the account it concerns. */
  reasons: TransferProblem[];
  /** The transaction's hash, only when it was sent and the chain refused it. */
  hash: string | null;
  /** The chain's own reject reason, when it refused it. */
  rejectReason: RejectReason | null;
  /** The fee charged, in microCCD, when the chain refused it and it is known. */
  fee?: bigint;
}
export type ConcordiumTransferErrorReason = typeof ConcordiumTransferErrorReason[keyof typeof ConcordiumTransferErrorReason];

/** WDK's standard receipt, from getTransaction, with Concordium's block reference. */
export interface ConcordiumTransactionReceipt {
  hash: string;
  /** 'pending': received, or in a block not yet final. 'final': for good. (Concordium has no 'dropped'.) */
  finality: 'pending' | 'final';
  /** Once final: false if the chain rejected the transaction (its fee was still charged). */
  success?: boolean;
  /** Once final: the block's height. */
  block?: number;
  /** Once final: the fee in microCCD; for a sponsored transaction, what the sponsor paid. */
  fee?: bigint;
  /** Once final: the block's hash (Concordium's own block reference). */
  blockHash?: string;
}

/** Options for checkTransfer: the transfer, and for a sponsored one, who pays the fee. */
export interface CheckTransferOptions {
  token: string;
  recipient: string;
  /** In the token's base units. */
  amount: number | bigint | string;
  /** For a sponsored transfer: the sponsor pays the fee. */
  sponsorAddress?: string;
}

/** One reason a token transfer cannot happen. */
export interface TransferProblem {
  reason: ConcordiumTransferErrorReason;
  /** The reason in plain words. */
  message: string;
  /** The Base58 address of the account it concerns. */
  account?: string;
}

/** What checkTransfer found. */
export interface TransferCheck {
  /** true: nothing found that would refuse the transfer. */
  ok: boolean;
  /** Every problem found, each with a plain message and the account it concerns. */
  reasons: TransferProblem[];
  /** The fee in microCCD, when it could be worked out (for a sponsored transfer, what the sponsor would pay). */
  fee: bigint | null;
}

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
 * The error a transaction is reported with when it may be on chain, but its result is not known: sending it failed without
 * the node refusing it, the node could not be asked while waiting for it, its answer had no outcome, or the fee of a
 * successful transaction could not be read. Look it up by its hash (`getTransaction`) before sending it again.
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
  /**
   * A transaction's status as WDK's standard receipt: 'pending' (received, or in a block not yet final) or 'final'
   * (with success, fee, block and Concordium's blockHash). WDK's waitForTransaction builds on it. Concordium has no
   * 'dropped': a transaction that never lands stops being known, and waitForTransaction ends with TimeoutError.
   * @throws {NoSuchElementError} If the node does not know the transaction.
   * @throws {ProviderError} If the node could not be asked, or its answer cannot be read.
   */
  getTransaction(hash: string): Promise<ConcordiumTransactionReceipt>;
  /** How often waitForTransaction asks, in ms: 2000 (Concordium makes a block about every 2 seconds). */
  get defaultWaitInterval(): number;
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

  // ---- token rules (regulated tokens) ----
  /**
   * A token's rules as the chain holds them now: paused? an allow list? a deny list? (CIS-2: all null).
   * @throws {InvalidTokenError} If there is no such PLT on this network.
   */
  getTokenRules(tokenAddress: string): Promise<TokenRules>;
  /**
   * An account's standing with a token: on chain? its balance; on the allow list? on the deny list?
   * @param address The account (Base58); default: this account.
   * @throws {InvalidTokenError} If there is no such PLT on this network.
   */
  getTokenAccountStatus(tokenAddress: string, address?: string): Promise<TokenAccountStatus>;
  /**
   * Check a token transfer before sending: every reason it would be refused (the token, this account, the recipient,
   * the fee and who pays it), with nothing sent. CIS-2: a dry run shows whether the contract would refuse.
   * @throws {InvalidTokenError} If there is no such PLT on this network.
   * @throws {ValueError} If the recipient (or the sponsor) is not an account address.
   */
  checkTransfer(options: CheckTransferOptions): Promise<TransferCheck>;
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
  /** Broadcast a fully-signed sponsored transaction (both signatures present). Its fee is the sender's, 0: getTransaction gives what the sponsor paid. */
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
