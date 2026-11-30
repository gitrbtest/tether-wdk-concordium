// Type definitions for @concordium/wdk-identity-concordium
//
// Concordium's identity module for WDK: IdentityManagerConcordium and IdentityProtocolConcordium, behind the identity
// interfaces proposed for WDK (@tetherto/wdk-wallet's IdentityManager and IdentityProtocol).
import IdentityManager, { IdentityError, type IdentityProvider as WdkIdentityProvider, type VerificationStart } from '@tetherto/wdk-wallet/identity';
import { IdentityProtocol, type ProofRequestDescription } from '@tetherto/wdk-wallet/protocols';

/** Configuration for the identity package. */
export interface IdentityConfig {
  /**
   * Derive keys as on mainnet (true) or testnet (false). Same meaning as in
   * @concordium/wdk-wallet-concordium; use the same value for both packages.
   */
  useMainnetKeyDerivation: boolean;
  /**
   * The wallet's connection to a Concordium node: the package never opens one itself, so it runs wherever the wallet's
   * client does. E.g. the SDK's ConcordiumGRPCNodeClient (Node.js) or ConcordiumGRPCWebClient (browsers, phones).
   * Everything the package needs from the chain goes through it: the network's cryptographic parameters, whether an
   * account exists, and sending a new account.
   */
  node: ConcordiumNodeConnection;
  /**
   * The identity provider list, which the wallet passes in (the package does not fetch it): the wallet-proxy's
   * /v2/ip_info shape, e.g. `await (await fetch('https://wallet-proxy.testnet.concordium.com/v2/ip_info')).json()`. Checked when the
   * IdentityManagerConcordium is created; a list in the wrong shape is refused, naming the field.
   */
  identityProviders: IdentityProviderEntry[];
}

/** One provider in the identity provider list, in the wallet-proxy's /v2/ip_info (or /v1/ip_info) shape (the fields the package reads). */
export interface IdentityProviderEntry {
  ipInfo: {
    /** The provider's number on the network. */
    ipIdentity: number;
    ipDescription: { name: string; url?: string; description?: string };
    /** Its public keys (hex). */
    ipVerifyKey: string;
    ipCdiVerifyKey: string;
  };
  /** Its anonymity revokers, by number. */
  arsInfos: Record<string, { arIdentity: number; arPublicKey: string; arDescription?: object }>;
  /** The provider's own addresses and display name; anything it does not publish may be missing or empty. */
  metadata?: { issuanceStart?: string; recoveryStart?: string; display?: string; icon?: string; support?: string };
}

/** The node methods the package calls (any Concordium node client from the SDK has them). */
export interface ConcordiumNodeConnection {
  getCryptographicParameters(): Promise<object>;
  getAccountInfo(address: unknown): Promise<object>;
  sendCredentialDeploymentTransaction(payload: Uint8Array, expiry: unknown): Promise<object>;
  getBlockItemStatus(transactionHash: unknown): Promise<object>;
  /** The chain's record of the identity providers: the provider list is checked against it. */
  getIdentityProviders(): AsyncIterable<object>;
  /** The chain's record of the anonymity revokers: the provider list is checked against it. */
  getAnonymityRevokers(): AsyncIterable<object>;
}

/** A preset without the provider list and the node: add them, e.g. { ...CONCORDIUM_TESTNET_IDENTITY_CONFIG, identityProviders, node }. */
export type IdentityConfigPreset = Omit<IdentityConfig, 'identityProviders' | 'node'>;

/** Public mainnet preset (add identityProviders and node). */
export const CONCORDIUM_MAINNET_IDENTITY_CONFIG: Readonly<IdentityConfigPreset>;
/** Public testnet preset (add identityProviders and node). */
export const CONCORDIUM_TESTNET_IDENTITY_CONFIG: Readonly<IdentityConfigPreset>;

/** A provider the user can verify with, as getProviders gives it: the proposed IdentityProvider, plus kind. */
export interface ConcordiumIdentityProvider extends WdkIdentityProvider {
  /**
   * 'company' for a provider that issues company identities (Business ID), otherwise 'person'. Inferred from what it
   * publishes (its display name mentions Business ID, or its issuance address ends with /company): Concordium
   * documents no field for it. Company providers are in the wallet-proxy's /v2/ip_info, not in /v1/ip_info.
   */
  kind: 'person' | 'company';
}

/**
 * The package's errors are the proposed IdentityError: `reason` is the proposed interface's (the same for every chain), and `concordiumReason`
 * says more precisely what happened on Concordium.
 */

/** Thrown when an identity provider is not published on the network, or its published data is incomplete. */
export class IdentityProviderError extends IdentityError {
  providerIndex?: number;
}

/** Thrown when an identity is not issued: the provider reported an error, rejected it, or the wait timed out or was cancelled. */
export class IdentityIssuanceError extends IdentityError {
  concordiumReason: 'provider-error' | 'rejected' | 'timeout' | 'cancelled' | 'not-genuine' | 'not-yours';
  /** The provider's error code, if it gave one. */
  code?: string;
  /** The provider's explanation, if it gave one. */
  detail?: string;
}

/**
 * Thrown when an identity cannot be recovered from its provider. If the provider has no such identity, recovery returns null instead of throwing.
 */
export class IdentityRecoveryError extends IdentityError {
  /** provider-error: the provider answered with an error or not an identity; not-yours: the identity does not belong
 *  to this seed; network: the provider could not be reached; node: finding accounts, the Concordium node could not be asked;
 *  cancelled: the AbortSignal fired. */
  concordiumReason: 'provider-error' | 'not-yours' | 'not-genuine' | 'network' | 'node' | 'cancelled';
  /** The provider's HTTP status, for provider-error. */
  status?: number;
  /** The provider's explanation, if it gave one. */
  detail?: string;
}

/**
 * Thrown when importIdentity cannot take an exported identity back.
 */
export class IdentityStorageError extends IdentityError {
  /** unreadable: not an exported identity, for another network, changed or damaged, or an unknown format version.
   *  not-yours: an exported identity that does not belong to this wallet's seed phrase.
   *  not-genuine: its provider's signature does not fit it (changed since it was issued, or forged). */
  concordiumReason: 'unreadable' | 'not-yours' | 'not-genuine';
}

/**
 * Thrown when an account is not created from an identity. The first three reasons are found before
 * anything is sent; the others while sending the credential and waiting for the account.
 */
export class AccountCreationError extends IdentityError {
  /**
   * identity-expired: the identity's validTo month has passed (verify again for a new identity).
   * max-accounts: credNumber is not below the identity's maxAccounts.
   * unknown-attribute: an attribute to reveal is not one the identity holds (`detail` names it).
   * rejected: the node refused the credential, or it was finalized without creating the account (`detail` says).
   * expired: the credential was not included on chain before its expiry time.
   * timeout: the wait ended before the account was final; it may still be created (call createAccount again with the
   *   same index; without one, a new call could create another account: look for `address` with findAccounts first).
   * cancelled: the wait was cancelled; if the credential was already sent, the account may still be created.
   * outcome-unknown: the credential was sent, or sending it failed without the node refusing it, and then the node
   *   could not be asked or answered unexpectedly; the account may still be created (as for timeout).
   * node: the Concordium node could not be asked before anything was sent (`detail` has what it said).
   */
  concordiumReason: 'identity-expired' | 'max-accounts' | 'unknown-attribute'
    | 'rejected' | 'expired' | 'timeout' | 'cancelled' | 'outcome-unknown' | 'node';
  /** The account concerned, when known. */
  address?: string;
  /** The credential's transaction hash, known before it is sent. */
  transactionHash?: string;
  /** More about the reason, e.g. the node's words, or the unknown attribute's name. */
  detail?: string;
}

/** What is returned about an identity (the proposed IdentitySummary, plus maxAccounts): no personal data. */
export interface IdentitySummary {
  /** The identity's reference, as the other methods take it. */
  identity: IdentityRef;
  /** The provider that issued it (its index, as getProviders' ids). */
  provider: string;
  /** When the provider issued it (the start of its month). */
  createdAt?: Date;
  /** When it stops being valid (the end of its validTo month). */
  validTo?: Date;
  /** How many accounts may be created from this identity. */
  maxAccounts: number;
  /** Its accounts, from recover(). */
  accounts?: Array<{ path: string; address: string }>;
}

/** Which identity: the provider and the wallet's identity number with it. */
export interface IdentityRef {
  providerIndex: number;
  identityIndex: number;
}

/** Options for exportIdentity: which identity. */
export type ExportIdentityOptions = IdentityRef;

/** Options for completeVerification: the wait for the provider. */
export interface CompleteVerificationOptions {
  /** Give up after this many milliseconds (default: 900000, 15 minutes). */
  timeoutMs?: number;
  /** Milliseconds between asking the provider (default: 3000). */
  intervalMs?: number;
  /** Cancels the wait. */
  signal?: AbortSignal;
}

/** Options for a search on chain or with a provider (findAccounts, nextIdentityIndex, nextCredNumber, accountsThatCanAnswer). */
export interface SearchOptions {
  /** Stop after this many missing numbers in a row (default: 3). */
  gap?: number;
  /** Cancels the search. */
  signal?: AbortSignal;
}

/** An account found on chain by IdentityManagerConcordium.findAccounts. */
export interface FoundAccount {
  /** The account number under the identity (0, 1, 2 …). */
  credNumber: number;
  /** The account address. */
  address: string;
  /** What the wallet package's getAccountByPath takes: 'provider/identity/credNumber'. */
  path: string;
}

/** Options for IdentityManagerConcordium.recoverAll. */
export interface RecoverAllOptions {
  /** Only these providers (default: every provider that publishes a recovery address). */
  providerIndexes?: number[];
  /** Stop after this many missing identity numbers in a row, per provider (default 3). */
  identityGap?: number;
  /** Stop after this many missing account numbers in a row, per identity (default 3). */
  accountGap?: number;
  /** Cancels it. */
  signal?: AbortSignal;
}

/** What IdentityManagerConcordium.recoverAll found. */
export interface RecoverAllResult {
  /** Every identity got back (held, ready for exportIdentity), with its accounts; accounts is null if they could not be looked up. */
  identities: Array<{ providerIndex: number; identityIndex: number; summary: IdentitySummary; accounts: FoundAccount[] | null }>;
  /** What could not be done; identityIndex is null when the provider itself could not be used. */
  problems: Array<{ providerIndex: number; identityIndex: number | null; error: Error }>;
}

/** Options for creating an account from a held identity. */
export interface CreateAccountOptions {
  /** Which account under this identity: 0, 1, 2… below the identity's maxAccounts. Default: the next free one (as nextCredNumber gives it). */
  index?: number;
  /**
   * Attribute names to show publicly on the account, e.g. ['countryOfResidence']. Defaults to none:
   * nothing about the person is revealed. Revealed values are public on chain.
   */
  revealAttributes?: string[];
  /** Stop waiting after this many milliseconds; the account may still be created. Defaults to 5 minutes. */
  timeoutMs?: number;
  /** Milliseconds between status checks. Defaults to 2000. */
  intervalMs?: number;
  /** Cancels the wait. */
  signal?: AbortSignal;
}

/** An account created (or found existing) for an identity. */
export interface CreatedAccount extends IdentityRef {
  credNumber: number;
  /**
   * 'provider/identity/credNumber', e.g. '0/0/0': what @concordium/wdk-wallet-concordium's
   * getAccountByPath takes, to use the account.
   */
  path: string;
  /** The account address. It exists on chain. */
  address: string;
  /** false if the account already existed: then nothing was sent and there is no transaction. */
  created: boolean;
  /** The transaction that created the account (when created). */
  transactionHash?: string;
  /** The finalized block it is in (when created). */
  blockHash?: string;
}

/** A wallet's Concordium identity, derived from the wallet's own seed. */
/** A key, as a key derivation step gives it: hex text, or bytes. */
export type KeyBytes = string | Uint8Array;

/** Key derivation for one seed and network (what ConcordiumHdWallet provides); any method may answer with a promise. */
export interface ConcordiumKeyDerivation {
  getIdCredSec(ipIndex: number, identityIndex: number): KeyBytes | Promise<KeyBytes>;
  getPrfKey(ipIndex: number, identityIndex: number): KeyBytes | Promise<KeyBytes>;
  getSignatureBlindingRandomness(ipIndex: number, identityIndex: number): KeyBytes | Promise<KeyBytes>;
  getAttributeCommitmentRandomness(ipIndex: number, identityIndex: number, credNumber: number, attributeIndex: number): KeyBytes | Promise<KeyBytes>;
  getAccountSigningKey(ipIndex: number, identityIndex: number, credNumber: number): KeyBytes | Promise<KeyBytes>;
  getAccountPublicKey(ipIndex: number, identityIndex: number, credNumber: number): KeyBytes | Promise<KeyBytes>;
  getCredentialId(ipIndex: number, identityIndex: number, credNumber: number, globalContext: { onChainCommitmentKey: string }): KeyBytes | Promise<KeyBytes>;
}

/**
 * The heavy cryptography steps, the plug-in point of IdentityManagerConcordium (option `cryptography`). Each has the name, the
 * arguments and the result of the Concordium SDK function it stands in for (see sdkCryptography); any step may answer with a
 * promise, as native calls do. A wallet provides all or some of them; the others stay with the SDK.
 */
export interface ConcordiumCryptography {
  /** ConcordiumHdWallet.fromHex(seedHex, network). */
  deriveKeys(seedHex: string, network: 'Testnet' | 'Mainnet'): ConcordiumKeyDerivation | Promise<ConcordiumKeyDerivation>;
  /** createIdentityRequestWithKeys: the identity request a provider verifies. */
  createIdentityRequestWithKeys(input: object): object | Promise<object>;
  /** createIdentityRecoveryRequestWithKeys: the recovery request (also how ownership is checked). */
  createIdentityRecoveryRequestWithKeys(input: object): object | Promise<object>;
  /** createCredentialPayloadNoSeed: an account's credential, unsigned. */
  createCredentialPayloadNoSeed(input: object, expiry: object): object | Promise<object>;
  /** serializeCredentialDeploymentPayload: the signed credential as the bytes sent to the node. */
  serializeCredentialDeploymentPayload(signatures: string[], unsigned: object): Uint8Array | Promise<Uint8Array>;
  /** VerifiablePresentationV1.create: a proof. */
  createPresentationV1(request: object, inputs: object[], globalContext: object): object | Promise<object>;
  /**
   * VerifiablePresentationV1.verify: checking one (throws, or rejects, if it does not hold). A phone plug-in that cannot
   * check proofs (Concordium's Android library cannot) gives 'unavailable' instead: the package then skips its check of
   * an identity's provider signature, which the chain and websites still make later.
   */
  verifyPresentationV1: ((presentation: object, globalContext: object, material: object[]) => unknown) | 'unavailable';
}

/** The default cryptography steps: Concordium's JavaScript SDK. Wrap or reuse them in a plug-in. */
export const sdkCryptography: Readonly<ConcordiumCryptography>;
/** The names of the cryptography steps a plug-in may provide. */
export const CRYPTOGRAPHY_STEPS: readonly (keyof ConcordiumCryptography)[];
/** 'unavailable': what a phone plug-in gives as verifyPresentationV1 when it cannot check proofs. */
export const SIGNATURE_CHECK_UNAVAILABLE: 'unavailable';

/**
 * The identity manager's configuration: the identity configuration, plus `fetch` (HTTP implementation, defaults to the
 * global fetch) and `cryptography` (the heavy cryptography steps to use instead of Concordium's JavaScript SDK, all or
 * some of them, e.g. Concordium's native library on a phone with React Native; see ConcordiumCryptography).
 */
export type ConcordiumIdentityManagerConfig = IdentityConfig & { fetch?: typeof fetch; cryptography?: Partial<ConcordiumCryptography> };

/**
 * Concordium's identity manager for WDK: `wdk.registerIdentity('concordium', IdentityManagerConcordium, config)`
 * (WDK passes its seed). The identity interface proposed for WDK, plus Concordium's own steps.
 */
export default class IdentityManagerConcordium extends IdentityManager {
  /**
   * @param seed The wallet's BIP-39 seed phrase, or its 64-byte seed (WDK passes its own).
   * @param config e.g. { ...CONCORDIUM_TESTNET_IDENTITY_CONFIG, identityProviders, node }; use the same key derivation as the wallet package.
   * @throws {ValueError} If the seed or the configuration is not valid.
   */
  constructor(seed: string | Uint8Array, config: ConcordiumIdentityManagerConfig);
  /** The identity providers, checked against the chain's record. */
  getProviders(): Promise<ConcordiumIdentityProvider[]>;
  /** Starts verifying a new identity. `identityIndex`: Concordium's identity number to use (default: the next free one with this provider). */
  startVerification(options: { provider: string | number; returnUrl: string; identityIndex?: number }): Promise<VerificationStart>;
  /**
   * Collects the identity the provider issued. `reply`: the address the provider sent the user back to (with its reply
   * after #). After an app restart, call it on a new manager with the kept reference and reply.
   */
  completeVerification(identity: IdentityRef, reply: string, options?: CompleteVerificationOptions): Promise<IdentitySummary>;
  /** Every identity of the seed, with its accounts; refused (PROVIDER_ERROR) if a provider could not be asked part way. */
  recover(): Promise<IdentitySummary[]>;
  /**
   * Get an identity back from its provider with the seed alone (e.g. on a new device): no verification, no browser.
   * Checked to be this wallet's and held, as after completeVerification. null if the provider has none for it.
   * @throws {IdentityProviderError} If the provider is not published, or publishes no recovery address.
   * @throws {IdentityRecoveryError} concordiumReason 'provider-error', 'not-yours', 'network' or 'cancelled'.
   */
  recoverIdentity(identity: IdentityRef, options?: { signal?: AbortSignal }): Promise<IdentitySummary | null>;
  /**
   * Find the accounts an identity has on chain (account 0, 1, 2 … from the seed; stops after `gap` missing in a row,
   * or at the identity's maxAccounts if it is held). Read-only: asks whether each address exists; sends no transaction.
   * @throws {IdentityProviderError} If the provider is not published.
   * @throws {IdentityRecoveryError} concordiumReason 'node' or 'cancelled'.
   */
  findAccounts(identity: IdentityRef, options?: SearchOptions): Promise<FoundAccount[]>;
  /**
   * The identity number for a NEW identity with a provider: one after the highest this wallet has with it (asking the
   * provider's recovery address for 0, 1, 2 … until `gap` in a row have none), or 0. Nothing is kept or changed.
   * @throws {IdentityProviderError} If the provider is not published, or publishes no recovery address.
   * @throws {IdentityRecoveryError} concordiumReason 'provider-error', 'not-yours', 'network' or 'cancelled'.
   */
  nextIdentityIndex(provider: string | number, options?: SearchOptions): Promise<number>;
  /**
   * The account number for a NEW account under an identity: one after the highest it has on chain (as findAccounts
   * finds them), or 0. Read-only.
   * @throws {IdentityProviderError} If the provider is not published.
   * @throws {IdentityRecoveryError} concordiumReason 'node' or 'cancelled'.
   */
  nextCredNumber(identity: IdentityRef, options?: SearchOptions): Promise<number>;
  /**
   * Get everything back from the seed alone (a new device): for each provider, identity 0, 1, 2 … until
   * `identityGap` missing in a row, each with its accounts. Every identity found is held, ready for exportIdentity.
   * A provider that cannot be asked is noted in `problems`; the others are still asked.
   * @throws {IdentityRecoveryError} concordiumReason 'cancelled'.
   */
  recoverAll(options?: RecoverAllOptions): Promise<RecoverAllResult>;
  /**
   * The identity held for a provider and identity number, as text for the wallet to keep its own way. No network call.
   *
   * NOT ENCRYPTED: plain JSON text holding the person's verified details (name, date of birth, nationality, ID
   * document number, …), readable by anyone who has it. Keep it like any other secret, in the same secure storage as
   * the seed phrase; never log it or keep it in plain files or unencrypted backups. It holds no keys.
   * @throws {Error} If no identity is held for these numbers, or the identity has been disposed.
   */
  exportIdentity(identity: IdentityRef): Promise<string>;
  /**
   * Hold an identity again from exportIdentity's text, checked to be this wallet's by its public key (one call to the
   * node for the network's parameters, then kept). Read the text from your secure storage: it is not encrypted.
   * @throws {IdentityStorageError} concordiumReason 'unreadable' or 'not-yours'.
   */
  importIdentity(exported: string): Promise<IdentitySummary>;
  /**
   * Create an account on chain from the identity held for a provider and identity index (collected, or
   * imported with importIdentity), with no ID App. Returns once the account is final, so the address exists.
   * An account that already exists is returned with created: false, and nothing is sent.
   * @throws {AccountCreationError} See its reasons.
   * @throws {Error} If no identity is held for these numbers, an option is invalid, or the identity has been disposed.
   */
  createAccount(identity: IdentityRef, options?: CreateAccountOptions): Promise<CreatedAccount>;
  /**
   * Answer a website's question with a proof (Concordium's version 1 proofs): from the identity itself (no account
   * named), or with credNumber from one of its accounts, as the question allows. The question's anchor must be on
   * chain and final; the answer is tied to its block. Show describeProofRequest's and describeProofContext's wording
   * and get the person's agreement first. Refuses before building anything if the answer would not be true or
   * acceptable. Reads the anchor and the network's parameters from config.node.
   * @returns The proof; JSON.stringify(proof) is what to send back.
   * @throws {ProofError} concordiumReason 'invalid-request', 'unknown-attribute', 'not-held', 'identity-expired', 'account-only',
   *   'identity-only', 'provider-not-accepted', 'cannot-prove', 'anchor-not-found', 'anchor-mismatch' or 'node'.
   */
  prove(identity: IdentityRef, request: AnyProofRequest, options?: ProveOptions): Promise<ProofAnswer>;
  /**
   * The identity's accounts on chain that can answer a website's question: none if the question does not accept
   * answers from an account, or the identity cannot truly answer (another network, expired, provider not accepted,
   * or its details do not satisfy it). Read-only.
   * @throws {ProofError} concordiumReason 'invalid-request', 'unknown-attribute' or 'not-held'.
   */
  accountsThatCanAnswer(identity: IdentityRef, request: AnyProofRequest, options?: SearchOptions): Promise<FoundAccount[]>;
  /** True once dispose() has been called. */
  get disposed(): boolean;
  /** Zero the seed and any identities held; later calls throw DisposalError. */
  dispose(): void;
}

export { IdentityManagerConcordium };

/** Concordium's identity protocol for WDK: `wdk.registerIdentityProtocol('concordium', label, IdentityProtocolConcordium)`. */
export class IdentityProtocolConcordium extends IdentityProtocol {
  /** What a website asks, for the user's consent: no answer is built. */
  describeRequest(request: AnyProofRequest): Promise<ProofRequestDescription>;
  /** Proves from this account (its path is '<provider>/<identity>/<account>'). */
  prove(request: AnyProofRequest): Promise<ProofAnswer>;
}

// ---- Proofs ----

/** One fact asked about an attribute, in Concordium's format. Range: lower ≤ value < upper. */
export type ProofStatement =
  | { type: 'RevealAttribute'; attributeTag: string }
  | { type: 'AttributeInRange'; attributeTag: string; lower: string; upper: string }
  | { type: 'AttributeInSet'; attributeTag: string; set: string[] }
  | { type: 'AttributeNotInSet'; attributeTag: string; set: string[] };

/** Options for prove: the account, if one answers, and anything the question asks the wallet to fill in. */
export interface ProveOptions {
  /** Answer from this account of the identity (accountsThatCanAnswer lists the ones that can); without it, the identity itself answers. */
  credNumber?: number;
  /**
   * What the question asks the wallet to fill in besides the anchor's block, if anything (text only), e.g.
   * { ResourceID: 'shop.example' }: the site the wallet is connected to.
   */
  context?: Partial<Record<'ResourceID' | 'ContextString' | 'ConnectionID', string>>;
}

/** A proof made by prove (Concordium's VerifiablePresentationV1). JSON.stringify it to send it back. */
export interface ProofAnswer {
  /** The question's context, with what the wallet filled in (the anchor's block). */
  presentationContext: object;
  /** One part per part of the question. */
  verifiableCredential: object[];
  proof: object;
  toJSON(): object;
}

/** One item for a consent screen, from describeProofRequest. */
export interface ProofAsk {
  kind: 'reveal' | 'range' | 'in-set' | 'not-in-set';
  attribute: string;
  /** Plain English, e.g. "prove you were born before 4 Nov 2008 (at least 18 years old), without showing your date of birth". */
  text: string;
}

/**
 * A website's question: Concordium's VerificationRequestV1, as JSON. The website records it on chain first (the
 * anchor, `transactionRef`); the wallet answers it from the identity itself, or from an account, as it allows.
 */
export interface ProofRequest {
  type: 'ConcordiumVerificationRequestV1';
  context: {
    type: 'ConcordiumUnfilledContextInformationV1';
    /** What the website gives, e.g. { label: 'ResourceID', context: 'shop.example' }; a Nonce keeps it fresh. */
    given: Array<{ label: 'Nonce' | 'ConnectionID' | 'ResourceID' | 'ContextString' | 'BlockHash' | 'PaymentHash'; context: string }>;
    /** What the wallet fills in when it answers (usually ['BlockHash']: the anchor's block). */
    requested: Array<'Nonce' | 'ConnectionID' | 'ResourceID' | 'ContextString' | 'BlockHash' | 'PaymentHash'>;
  };
  subjectClaims: Array<{
    type: 'identity';
    /** Where the answer may come from: the identity itself, an account made from it, or either. */
    source: Array<'identityCredential' | 'accountCredential'>;
    statements: ProofStatement[];
    /** The accepted identity providers, e.g. 'did:ccd:testnet:idp:0'. */
    issuers: string[];
  }>;
  /** The anchor transaction's hash (hex). */
  transactionRef: string;
}

/**
 * A website's question, in any form the wallet may receive it: as JSON, as JSON text, as the SDK's
 * VerificationRequestV1 object, or WalletConnect's `{ paramsJson }`.
 */
export type AnyProofRequest = ProofRequest | string | { toJSON(): ProofRequest } | { paramsJson: string };

/** One part of a question, for a consent screen, from describeProofRequest. */
export interface ProofRequestPart {
  /** The identity providers whose identities are accepted (their numbers). */
  providers: number[];
  /** The network the question is about. */
  network: 'testnet' | 'mainnet';
  /** Where the answer may come from. */
  answerFrom: 'identity' | 'account' | 'identity or account';
  asks: ProofAsk[];
}

/**
 * Describe a website's question in plain English, for the person's consent screen (no network, no secrets).
 * Accepts it in any form it arrives (AnyProofRequest). One entry per part of the question (usually one).
 * @throws {ProofError} concordiumReason 'invalid-request' or 'unknown-attribute'.
 */
export function describeProofRequest(request: AnyProofRequest, options?: { now?: Date }): ProofRequestPart[];

/** Who is asking a question, as the website wrote it into the question (see describeProofContext). */
export interface ProofContext {
  network: 'testnet' | 'mainnet';
  /** Its ResourceID, e.g. 'shop.example'. Chosen by the website: compare it with the site the wallet is connected to. */
  website?: string;
  /** Its ContextString, e.g. 'age check'. */
  purpose?: string;
  /** Its ConnectionID. */
  connection?: string;
  /** The anchor transaction's hash (hex), e.g. to show it on a block explorer. */
  anchor: string;
}

/**
 * Who is asking a question, for the consent screen. No network.
 * @throws {ProofError} concordiumReason 'invalid-request'.
 */
export function describeProofContext(request: AnyProofRequest): ProofContext;

/**
 * Thrown when a proof cannot be asked for, made or checked. cannot-prove: the identity's details do not satisfy the
 * request (nothing is built, so a wallet never produces a false proof). node: the node could not be asked (recording
 * a question, checking an answer, or answering one; a refused answer does not throw: checkPresentation returns
 * ok: false). account-only (the question accepts answers from an account only: pass credNumber), identity-only
 * (from the identity only: no credNumber), anchor-not-found (the anchor is not
 * on chain, or not final yet: detail 'absent', 'received' or 'committed'), anchor-mismatch (the anchor does not record
 * this question: do not answer), anchor-failed (the website's side: recording the question on chain failed).
 */
export class ProofError extends IdentityError {
  concordiumReason: 'invalid-request' | 'unknown-attribute' | 'not-held' | 'identity-expired' | 'provider-not-accepted' | 'cannot-prove'
    | 'node' | 'account-only' | 'identity-only' | 'anchor-not-found' | 'anchor-mismatch' | 'anchor-failed' | 'outcome-unknown';
  /** More detail, e.g. the attribute named. */
  detail?: string;
  /** The anchor's transaction hash (hex), once it may be on chain: 'anchor-failed' when rejected on chain, and 'outcome-unknown'. */
  transactionHash?: string;
}

// ---- The proposed interface's types and errors, re-exported (callers need no direct dependency on @tetherto/wdk-wallet) ----

export { IdentityError, IdentityErrorReason } from '@tetherto/wdk-wallet/identity';
export type {
  IdentityReference, IdentityAccount, VerificationStart, StartVerificationOptions, Presentation,
} from '@tetherto/wdk-wallet/identity';
export type { ProofRequestDescription, ProofRequestAsk } from '@tetherto/wdk-wallet/protocols';

// ---- The names the module's JSDoc uses for the types above ----

/** A Concordium identity, as the manager's methods refer to it. */
export type ConcordiumIdentityReference = IdentityRef;
/** An identity's summary: the proposed IdentitySummary, plus maxAccounts. */
export type ConcordiumIdentitySummary = IdentitySummary;
/** An account's path and address. */
export interface ConcordiumAccountAddress { path: string; address: string }
/** One identity recoverAll got back. */
export type RecoveredIdentity = RecoverAllResult['identities'][number];
/** Something recoverAll could not do. */
export type RecoveryProblem = RecoverAllResult['problems'][number];
/** A proof (Concordium's VerifiablePresentationV1). */
export type ConcordiumPresentation = ProofAnswer;
