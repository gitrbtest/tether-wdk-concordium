# Changelog

User-facing changes to `@concordium/wdk-wallet-concordium` are recorded here.

## [Unreleased]

### Added

- Package changelog, included in the npm distribution.
- README sections: supported WDK versions; fee caps (`transactionMaxFee` and `transferMaxFee` are accepted but not applied, and how to compare a quote with a limit instead); `getCis2Metadata` contacts the host a token's contract names.
- A Bare entry (`bare.js`, the `bare` export), as Tether's modules have, and its reproducer (`npm run test:bare`). It does not run on Bare yet: Concordium's SDK does not load there (see the README's "Bare" section).
- `SECURITY.md` (how to report a vulnerability privately), `.env.example` (every variable the tests read) and `.editorconfig`, as Tether's module template has.
- `WalletAccountReadOnlyConcordium`: a Concordium account that can only read (address, CCD and token balances, fee quotes, transaction receipts, CIS-2 metadata, signature checks) and holds no keys, as Tether's chain modules have (`WalletAccountReadOnlyEvm`). `WalletAccountConcordium` now extends it. Get one from a full account, or for any address: `new WalletAccountReadOnlyConcordium(address, CONCORDIUM_TESTNET_CONFIG)`.
- Type exports, from `index.js` and `types/`: the base package's types the API uses (`Transaction`, `TransactionResult`, `TransferOptions`, `TransferResult`, `KeyPair`, `WalletConfig`), so an app need not depend on `@tetherto/wdk-wallet` for them, and the module's own (`SignedTransaction`, `SharedNodeConnection`, beside the existing `Cis2Metadata`, `SponsoredTransactionJSON` and the option types).
- JSDoc for every class, method, constant and type in `src/`, following Tether's `wdk-review-jsdocs` rules (comments only; no code changed).

### Changed

- **`getCis2Metadata` throws `Cis2MetadataError`** (new, extends `WdkError`, with `url` and `status`) when the metadata document cannot be used: its server cannot be reached, answers with an HTTP error, or sends something that is not a JSON object. Previously it returned `metadata: null`, and did not check the HTTP status, so a server's JSON error page (e.g. a 404) was returned as the metadata. `metadata` is now always an object.
- Errors are WDK errors: invalid input (configuration, identity numbers, account paths) throws `ValueError` (was `Error`); an account without a node connection, `ProviderRequiredError`; a PLT without decimals or a failing CIS-2 dry run, `WdkError`; `AccountNotCreatedError` and `TransactionRejectedError` extend `WdkError` (were `Error`). Messages are unchanged, and every one is still an `Error`.
- Declarations (`types/index.d.ts`) now use the types the code returns: `TransactionRequest`, `TransactionResult`, `TransferOptions` and `FeeQuote` are the base package's types (the same shapes as before); `signTransaction` returns a `SignedTransaction` (Concordium's SDK's `Transaction.Finalized`, was `unknown`); `SponsoredTransactionJSON` is the SDK's `Transaction.JSON` (was `Record<string, unknown>`); `keyPair` is the base package's `KeyPair`; `getTransactionReceipt` returns the SDK's `BlockItemStatus | null`; `TransactionRejectedError.rejectReason` is the SDK's `RejectReason | null`; the read-only account's constructor declares its optional third parameter, a shared node connection.

### Fixed

- A sent transaction is never lost (Tether's rule M4). Once the node has accepted it, a result that cannot be read throws `TransactionResultUnknownError` (new, extends `WdkError`, with `hash` and `cause`): when the node cannot be asked while waiting for finalization (previously the node's error, without the hash), when its answer has no outcome (previously a plain `Error`), or when a successful transaction's fee cannot be read (previously reported as `fee: 0`). `TransactionRejectedError` also has the `fee` paid.
- `getTransactionReceipt` returns `null` only when the node does not know the hash; if the node cannot be asked, it throws the node's error. Previously it returned `null` for both, so "unknown" and "node down" looked the same.
- A CIS-2 quote fails with the error when the transfer cannot be priced; previously it fell back to an execution-only estimate, less than the fee charged (only with an SDK that lacks the pricing helpers).
- `@tetherto/wdk-wallet` is a version range (`^1.0.0-beta.26`) instead of the exact 1.0.0-beta.23: with WDK Core (which asks for `^1.0.0-beta.15`), an app had two copies of the base package, and its errors failed `instanceof` across them.
- `toReadOnlyAccount()` returns a read-only account for the same address (sharing the account's node connection); previously it returned the full account itself, which could still sign and send.
- `dispose()` now zeroes and drops the seed; previously it remained readable through `manager.seed`. Requesting an account afterwards throws `DisposalError`.
- After disposal, signing (messages, transactions, transfers, sponsored transactions) throws `DisposalError`; previously a `TypeError` ("Cannot read properties of null"). And a disposed manager refuses an account before contacting the node; previously it asked the node first, so with no node reachable the error was a connection error, not `DisposalError`.
- Reading `account.keyPair` after disposal no longer throws; it returns the public key with `privateKey: null`.
- `getAccountByPath` refuses numbers outside Concordium's ranges (an account number above 255; a provider or identity number above 2147483647), and `recoverAccountsForIdentity` refuses a `startIndex` or `maxIndex` above 255. Previously such a path was accepted, and Concordium's SDK silently reduced the number: `0/0/9999` gave account `0/0/15`'s address, with a signing key that is not that account's.
- Raw seed bytes that are not 64 bytes long are refused at construction with a `ValueError` that does not contain the seed; previously the first account request failed with an error from Concordium's SDK that repeated the whole seed.

## [0.1.0] - 2026-10-16

### Added

- Initial Concordium wallet module for Tether WDK, with TypeScript declarations and Node.js 18+ support.
- Explicit account paths (`provider/identity/credentialCounter`) with on-chain credential verification before returning an account.
- Mainnet and testnet connection presets, custom gRPC URLs, and an explicit key-derivation mode.
- CCD, PLT, and CIS-2 balances, transfers, and transaction-specific fee quotes.
- Message signing and verification, native transaction receipts, and CIS-2 metadata lookup.
- Sponsored PLT transfers with sender-first or sponsor-first signing.
- Account recovery for a single identity using node credential-ID lookup.
