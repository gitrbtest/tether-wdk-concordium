/**
 * @concordium/wdk-identity-concordium
 * -------------------------------------------------------------------
 * Concordium's identity module for WDK: an identity manager and an identity protocol, behind the interfaces proposed
 * for WDK (`@tetherto/wdk-wallet`'s IdentityManager and IdentityProtocol). Identity verification with an identity
 * provider, the identity exported as text for the wallet to keep (NOT encrypted: keep it in secure storage, like the
 * seed phrase), account creation and recovery from the wallet's seed, and proofs to websites.
 *
 *   wdk.registerIdentity('concordium', IdentityManagerConcordium, identityConfig)
 *      .registerIdentityProtocol('concordium', 'concordium-id', IdentityProtocolConcordium)
 */

/** @typedef {import('@tetherto/wdk-wallet/identity').IdentityReference} IdentityReference */
/** @typedef {import('@tetherto/wdk-wallet/identity').IdentityAccount} IdentityAccount */
/** @typedef {import('@tetherto/wdk-wallet/identity').VerificationStart} VerificationStart */
/** @typedef {import('@tetherto/wdk-wallet/identity').StartVerificationOptions} StartVerificationOptions */
/** @typedef {import('@tetherto/wdk-wallet/identity').Presentation} Presentation */
/** @typedef {import('@tetherto/wdk-wallet/protocols').ProofRequestDescription} ProofRequestDescription */
/** @typedef {import('@tetherto/wdk-wallet/protocols').ProofRequestAsk} ProofRequestAsk */
/** @typedef {import('./src/identity-manager-concordium.js').ConcordiumIdentityManagerConfig} ConcordiumIdentityManagerConfig */
/** @typedef {import('./src/identity-manager-concordium.js').ConcordiumIdentityReference} ConcordiumIdentityReference */
/** @typedef {import('./src/identity-manager-concordium.js').ConcordiumIdentityProvider} ConcordiumIdentityProvider */
/** @typedef {import('./src/identity-manager-concordium.js').ConcordiumIdentitySummary} ConcordiumIdentitySummary */
/** @typedef {import('./src/identity-manager-concordium.js').ConcordiumAccountAddress} ConcordiumAccountAddress */
/** @typedef {import('./src/identity-manager-concordium.js').FoundAccount} FoundAccount */
/** @typedef {import('./src/identity-manager-concordium.js').CreatedAccount} CreatedAccount */
/** @typedef {import('./src/identity-manager-concordium.js').RecoveredIdentity} RecoveredIdentity */
/** @typedef {import('./src/identity-manager-concordium.js').RecoveryProblem} RecoveryProblem */
/** @typedef {import('./src/identity-manager-concordium.js').RecoverAllResult} RecoverAllResult */

export { default } from './src/identity-manager-concordium.js'
export { default as IdentityManagerConcordium } from './src/identity-manager-concordium.js'
export { default as IdentityProtocolConcordium } from './src/identity-protocol-concordium.js'
export { CONCORDIUM_MAINNET_IDENTITY_CONFIG, CONCORDIUM_TESTNET_IDENTITY_CONFIG } from './src/shared/config.js'
export { IdentityProviderError, IdentityIssuanceError, IdentityRecoveryError, IdentityStorageError, AccountCreationError, ProofError } from './src/shared/errors.js'
export { describeProofRequest, describeProofContext } from './src/proofs/proof-request.js'
export { sdkCryptography, CRYPTOGRAPHY_STEPS, UNAVAILABLE as SIGNATURE_CHECK_UNAVAILABLE } from './src/shared/cryptography.js'

// The proposed identity errors, which the module's errors extend: callers need no direct dependency on @tetherto/wdk-wallet.
export { IdentityError, IdentityErrorReason } from '@tetherto/wdk-wallet/identity'
