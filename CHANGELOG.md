# Changelog

User-facing changes to `@concordium/wdk-wallet-concordium` are recorded here.

## [Unreleased]

### Moving from 0.1.0

- Catch `ConcordiumTransferError` where you caught `TransactionRejectedError` from `transfer` or `submitSponsored`, and
  `TransactionError` for too little CCD from `sendTransaction`. `TransactionRejectedError` is still thrown by
  `sendTransaction` for any other refusal on chain.
- Catch `TransactionResultUnknownError` from every sending method, and look its `hash` up before sending again.
- `getCis2Metadata` throws `Cis2MetadataError` where it returned `metadata: null`.
- `getTransactionReceipt` throws the node's error where it returned `null` for a node that could not be asked.
- `toReadOnlyAccount()` returns an account that cannot sign or send: keep the full account for that.

### Added

- Package changelog, included in the npm distribution.
- README sections: supported WDK versions; fee caps (`transactionMaxFee` and `transferMaxFee` are accepted but not applied, and how to compare a quote with a limit instead); `getCis2Metadata` contacts the host a token's contract names.
- A Bare entry (`bare.js`, the `bare` export), as Tether's modules have, and its reproducer (`npm run test:bare`). It does not run on Bare yet: Concordium's SDK does not load there (see the README's "Bare" section).
- `SECURITY.md` (how to report a vulnerability privately), `.env.example` (every variable the tests read) and `.editorconfig`, as Tether's module template has.
- `WalletAccountReadOnlyConcordium`: a Concordium account that can only read (address, CCD and token balances, fee quotes, transaction receipts, CIS-2 metadata, signature checks) and holds no keys, as Tether's chain modules have (`WalletAccountReadOnlyEvm`). `WalletAccountConcordium` now extends it. Get one from a full account, or for any address: `new WalletAccountReadOnlyConcordium(address, CONCORDIUM_TESTNET_CONFIG)`.
- Type exports, from `index.js` and `types/`: the base package's types the API uses (`Transaction`, `TransactionResult`, `TransferOptions`, `TransferResult`, `KeyPair`, `WalletConfig`), so an app need not depend on `@tetherto/wdk-wallet` for them, and the module's own (`SignedTransaction`, `SharedNodeConnection`, beside the existing `Cis2Metadata`, `SponsoredTransactionJSON` and the option types).
- JSDoc for every class, method, constant and type in `src/`, following Tether's `wdk-review-jsdocs` rules (comments only; no code changed).
- Token rules for regulated tokens: `getTokenRules(token)` reads a protocol-level token's rules as the chain holds them (paused, allow list, deny list, mintable, burnable, its governance account, name, decimals, supply, metadata URL), and `getTokenAccountStatus(token, address?)` an account's standing with it (on chain, balance, on the allow list, on the deny list), so a wallet can tell before offering a transfer whether it can happen. A CIS-2 token has no standard rules: they read as null. An unknown PLT is reported with WDK's `InvalidTokenError`. Types `TokenRules`, `TokenAccountStatus`. Tests offline over recorded testnet tokens (`test/fixtures/plt.testnet.json`, `capture-plt.mjs`) and live, read-only, on testnet.
- `checkTransfer({ token, recipient, amount, sponsorAddress? })`: checks a token transfer before sending it and lists **every** reason it would be refused (`{ ok, reasons, fee }`), with nothing sent and no fee spent: the amount, a paused token, this account and the recipient on chain, the token balance, the allow list and the deny list for both sides, and whether the account that pays the fee (this one, or the sponsor) holds enough CCD. For a CIS-2 token (no standard rules) it checks the accounts and the balance, and dry-runs the transfer to see whether the contract would refuse it. Reasons are `ConcordiumTransferErrorReason` values (WDK's `TransferErrorReason` plus `INVALID_AMOUNT`, `TOKEN_PAUSED`, `SENDER_NOT_FOUND`, `RECIPIENT_NOT_FOUND`, `SPONSOR_NOT_FOUND`, `SENDER_NOT_ON_ALLOW_LIST`, `RECIPIENT_NOT_ON_ALLOW_LIST`, `SENDER_ON_DENY_LIST`, `RECIPIENT_ON_DENY_LIST`, `CONTRACT_REFUSED`), each with a plain message. Types `CheckTransferOptions`, `TransferCheck`. It applies the same token rules as the SDK's `plt.Token.validateTransfer` (which stops at the first problem); a test checks the two agree on every combination of paused, token balance, allow list and deny list.
- `ConcordiumTransferError` (extends WDK's `TransferError`): token transfers that cannot happen, or that the chain refused, say why in `checkTransfer`'s reasons: `reason` (the first), `reasons` (every problem, each with its message and account), and, when the chain refused a sent transfer, its `hash`, `rejectReason` and the `fee` paid. The chain's refusals are put in the same reasons: `tokenBalanceInsufficient`, `addressNotFound`, and `operationNotPermitted` (explained from the token's rules as they are now: paused, or the named account on the deny list or not on the allow list; otherwise `OPERATION_NOT_PERMITTED` with the chain's words); a CIS-2 contract's refusal is `CONTRACT_REFUSED`; anything else is `REJECTED`. New reasons `OPERATION_NOT_PERMITTED` and `REJECTED`.
- `getTransaction(hash)` returns WDK's standard receipt, so WDK's own `waitForTransaction` works for Concordium: `finality` `'pending'` (received, or in a block not yet final) or `'final'`, with `success` (false if rejected), `fee` (for a sponsored transaction, what the sponsor paid), `block` (the height) and Concordium's `blockHash`. An unknown hash throws WDK's `NoSuchElementError`, a node that cannot be asked `ProviderError` (which `waitForTransaction` retries). Concordium has no `'dropped'`: a transaction that never lands stops being known, and `waitForTransaction` ends with `TimeoutError`. `defaultWaitInterval` is 2 seconds (a Concordium block). Type `ConcordiumTransactionReceipt`.
- Example `example-regulated-token` (`npm run example:regulated-token`), read-only on testnet: a regulated token's rules (UPEU: an allow list and a deny list), this account's and the recipient's standing with it, a transfer checked and refused with every reason, a token without lists that can go, the blocked transfer tried anyway and refused before sending (no fee), and a transaction's status as WDK's receipt. Its live test reads what it prints.
- README: "Regulated tokens" and "Transaction status" sections (the rules, `checkTransfer`, the transfer errors and every reason, WDK's receipt and how Concordium's states map onto it).

### Changed

- **`getCis2Metadata` throws `Cis2MetadataError`** (new, extends `WdkError`, with `url` and `status`) when the metadata document cannot be used: its server cannot be reached, answers with an HTTP error, or sends something that is not a JSON object. Previously it returned `metadata: null`, and did not check the HTTP status, so a server's JSON error page (e.g. a 404) was returned as the metadata. `metadata` is now always an object.
- Errors are WDK errors: invalid input (configuration, identity numbers, account paths) throws `ValueError` (was `Error`); an account without a node connection, `ProviderRequiredError`; a PLT without decimals or a failing CIS-2 dry run, `WdkError`; `AccountNotCreatedError` and `TransactionRejectedError` extend `WdkError` (were `Error`). Messages are unchanged, and every one is still an `Error`.
- Declarations (`types/index.d.ts`) now use the types the code returns: `TransactionRequest`, `TransactionResult`, `TransferOptions` and `FeeQuote` are the base package's types (the same shapes as before); `signTransaction` returns a `SignedTransaction` (Concordium's SDK's `Transaction.Finalized`, was `unknown`); `SponsoredTransactionJSON` is the SDK's `Transaction.JSON` (was `Record<string, unknown>`); `keyPair` is the base package's `KeyPair`; `getTransactionReceipt` returns the SDK's `BlockItemStatus | null`; `TransactionRejectedError.rejectReason` is the SDK's `RejectReason | null`; the read-only account's constructor declares its optional third parameter, a shared node connection.
- `getTransaction` no longer throws `NotImplementedError` (see Added). `getTransactionReceipt` (the node's own status) is kept.
- `transfer` and `buildSponsorableTransfer` check the transfer first, as `checkTransfer` does, and throw `ConcordiumTransferError` with every reason, before anything is sent or built (no fee is charged, also not to a sponsor). Changes in the moment between the check and sending (the SDK's own check refusing it) are reported the same way.
- `transfer` and `submitSponsored`: a transfer the chain refuses now throws `ConcordiumTransferError` (with `hash`, `rejectReason` and the `fee` paid) instead of `TransactionRejectedError`. `checkTransfer` works out a sponsored transfer's fee with both signatures. A transfer whose result cannot be read is still `TransactionResultUnknownError`, with its hash.
- `sendTransaction` (native CCD): too little CCD for the amount and the fee throws WDK's `TransactionError` with reason `INSUFFICIENT_BALANCE`, before sending (for a `{ to, value }` request), and when the chain refuses it for that (`AmountTooLarge`; then with `hash` and the `fee` paid).

### Fixed

- Only the node's own "not found" answer (`NOT_FOUND`) means that an account, token or transaction does not exist: previously any error whose message said "not found" did. An answer without a CCD balance is a `ProviderError`; previously the balance read as 0.
- A send that fails without the node refusing it (e.g. the connection drops) throws `TransactionResultUnknownError` with the transaction's hash: it may have reached the node. Previously the node client's error came through without a hash.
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
