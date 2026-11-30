/**
 * @concordium/wdk-wallet-concordium
 * -------------------------------------------------------------------
 * Entry point. Mirrors the shape of the other WDK wallet modules:
 * the default export is the WalletManager class that WDK registers.
 *
 *   import WDK from '@tetherto/wdk'
 *   import WalletManagerConcordium, { CONCORDIUM_TESTNET_CONFIG } from '@concordium/wdk-wallet-concordium'
 *
 *   const wdk = new WDK(seedPhrase)
 *     .registerWallet('concordium', WalletManagerConcordium, CONCORDIUM_TESTNET_CONFIG)
 *
 *   const account = await wdk.getAccountByPath('concordium', '0/0/0')
 *   const address = await account.getAddress()
 *   const balance = await account.getBalance() // in microCCD
 */

import WalletManagerConcordium from './src/WalletManagerConcordium.js'
import WalletAccountConcordium, { AccountNotCreatedError, ConcordiumTransferError, ConcordiumTransferErrorReason, TransactionRejectedError, TransactionResultUnknownError } from './src/WalletAccountConcordium.js'
import WalletAccountReadOnlyConcordium, { Cis2MetadataError } from './src/WalletAccountReadOnlyConcordium.js'

export { CONCORDIUM_MAINNET_CONFIG, CONCORDIUM_TESTNET_CONFIG } from './src/config.js'

/** @typedef {import('@tetherto/wdk-wallet').WalletConfig} WalletConfig */
/** @typedef {import('@tetherto/wdk-wallet').Transaction} Transaction */
/** @typedef {import('@tetherto/wdk-wallet').TransactionResult} TransactionResult */
/** @typedef {import('@tetherto/wdk-wallet').TransferOptions} TransferOptions */
/** @typedef {import('@tetherto/wdk-wallet').TransferResult} TransferResult */
/** @typedef {import('@tetherto/wdk-wallet').KeyPair} KeyPair */

/** @typedef {import('./src/config.js').WalletManagerConcordiumConfig} WalletManagerConcordiumConfig */
/** @typedef {import('./src/WalletManagerConcordium.js').RecoverAccountsForIdentityOptions} RecoverAccountsForIdentityOptions */
/** @typedef {import('./src/WalletAccountReadOnlyConcordium.js').Cis2Metadata} Cis2Metadata */
/** @typedef {import('./src/WalletAccountReadOnlyConcordium.js').SharedNodeConnection} SharedNodeConnection */
/** @typedef {import('./src/WalletAccountReadOnlyConcordium.js').TokenRules} TokenRules */
/** @typedef {import('./src/WalletAccountReadOnlyConcordium.js').TokenAccountStatus} TokenAccountStatus */
/** @typedef {import('./src/WalletAccountReadOnlyConcordium.js').CheckTransferOptions} CheckTransferOptions */
/** @typedef {import('./src/WalletAccountReadOnlyConcordium.js').TransferProblem} TransferProblem */
/** @typedef {import('./src/WalletAccountReadOnlyConcordium.js').TransferCheck} TransferCheck */
/** @typedef {import('./src/WalletAccountReadOnlyConcordium.js').ConcordiumTransactionReceipt} ConcordiumTransactionReceipt */
/** @typedef {import('./src/WalletAccountConcordium.js').SignedTransaction} SignedTransaction */
/** @typedef {import('./src/WalletAccountConcordium.js').SponsoredTransactionJSON} SponsoredTransactionJSON */
/** @typedef {import('./src/WalletAccountConcordium.js').BuildSponsorableTransferOptions} BuildSponsorableTransferOptions */

export default WalletManagerConcordium
export { WalletManagerConcordium, WalletAccountConcordium, WalletAccountReadOnlyConcordium, AccountNotCreatedError, ConcordiumTransferError, ConcordiumTransferErrorReason, TransactionRejectedError, TransactionResultUnknownError, Cis2MetadataError }
