# Changelog

User-facing changes to `@concordium/wdk-wallet-concordium` are recorded here.

## [Unreleased]

### Added

- Package changelog, included in the npm distribution.
- A Bare entry (`bare.js`, the `bare` export), as Tether's modules have, and its reproducer (`npm run test:bare`). It does not run on Bare yet: Concordium's SDK does not load there (see the README's "Bare" section).
- `SECURITY.md` (how to report a vulnerability privately), `.env.example` (every variable the tests read) and `.editorconfig`, as Tether's module template has.
- `WalletAccountReadOnlyConcordium`: a Concordium account that can only read (address, CCD and token balances, fee quotes, transaction receipts, CIS-2 metadata, signature checks) and holds no keys, as Tether's chain modules have (`WalletAccountReadOnlyEvm`). `WalletAccountConcordium` now extends it. Get one from a full account, or for any address: `new WalletAccountReadOnlyConcordium(address, CONCORDIUM_TESTNET_CONFIG)`.

### Fixed

- `@tetherto/wdk-wallet` is a version range (`^1.0.0-beta.26`) instead of the exact 1.0.0-beta.23: with WDK Core (which asks for `^1.0.0-beta.15`), an app had two copies of the base package, and its errors failed `instanceof` across them.
- `toReadOnlyAccount()` returns a read-only account for the same address (sharing the account's node connection); previously it returned the full account itself, which could still sign and send.
- `dispose()` now zeroes and drops the seed; previously it remained readable through `manager.seed`. Requesting an account afterwards throws `DisposalError`.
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
