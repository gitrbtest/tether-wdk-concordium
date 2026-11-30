# Tether's pre-review checklist, for this module

Tether's [Contribute a Module to WDK](https://docs.wdk.tether.io/tools/create-wdk-module/) asks contributors to "copy
this list into your review request and tick only what you actually ran". This is that list for
`@concordium/wdk-identity-concordium`, run on 30 Nov 2026 on this code, with the evidence for each item. The rule
numbers (M1–M25) are those of Tether's `wdk-review-module` skill ([tetherto/wdk-agent-skills](https://github.com/tetherto/wdk-agent-skills),
commit 2ade671).

**One condition first.** The module is built for the identity interface proposed for WDK (`IdentityManager`, `IdentityProtocol`,
`registerIdentity`, `registerIdentityProtocol`), which is a proposal to Tether, not yet in Tether's published packages:
[wdk fork](https://github.com/gitrbtest/wdk/tree/feature/identity),
[wdk-wallet fork](https://github.com/gitrbtest/wdk-wallet/tree/feature/identity). Tether's module types today are
wallet, swap, bridge, lending, fiat, swidge and SDA, so the module can be reviewed only once Tether accepts a kind of
module for it. Everything below was checked against the proposal's forks.

## Package

- [x] **The name is free on npm.** `npm view @concordium/wdk-identity-concordium` returns 404. The name follows the
  pattern of Tether's types (`wdk-<type>-<chain>`), as `wdk-wallet-<chain>`; there is no CLI pattern for identity yet.
- [x] **`npm run lint` passes** (`standard`, as Tether's modules), and the declarations in `types/` match the code:
  hand-edited, not generated (Tether's TD1), type-checked by `test/unit/1-setup/types.test.mjs` (a TypeScript WDK app
  registers the module and catches its errors by both reasons).
- [x] **Every direct dependency is used**, and nothing needed at runtime is in `devDependencies`:
  `@concordium/web-sdk`, `@concordium/rust-bindings`, `@noble/hashes`, `@tetherto/wdk-wallet` (src), `bare-node-runtime`
  (bare.js).
- [x] **The `npm pack` output installs in a new project with `@tetherto/wdk`, and `npm ls @tetherto/wdk-wallet` shows
  one version:** `@tetherto/wdk-wallet@1.0.0-beta.26 (gitrbtest/wdk-wallet#97bc07b)`, `deduped` under `@tetherto/wdk`
  (the proposal's fork, `#8cb09a7`), and also `deduped` with the wallet module of this repository installed beside it. In that install, through Core: `registerIdentity` and `registerIdentityProtocol`
  (which checks `instanceof`) accept the module's classes; `getProviders` gives testnet's live list, checked against
  the chain; the module's errors are the app's `IdentityError` (`instanceof`); `wdk.dispose()` disposes the manager.
- [ ] **A version range for `@tetherto/wdk-wallet` (M2): not yet.** The dependency is the proposal's fork
  (`github:gitrbtest/wdk-wallet#feature/identity`). Tested on 28 Nov with `^1.0.0-beta.26` instead: with the forked
  `@tetherto/wdk` installed, or with npm `overrides` pointing at the fork, npm shares one copy of the fork and the
  module loads; installed on its own, npm takes Tether's published 1.0.0-beta.26, which has no `/identity` entry, and
  the module fails to load. So a range works out of the box only once Tether publishes the identity interface.
  With the wallet module of this repository, which has a version range, an app has one copy. The published wallet module
  0.1.0 pins 1.0.0-beta.23 exactly, so with that one an app has two: it works, as Core does not check wallets with
  `instanceof`, but the wallet module's error classes are then not the app's.

## Behavior

- [x] **`npm test` passes**: 304 tests, none `todo`, on Node 18, 22 and 24. Every public method has tests; every method's `DisposalError` is
  tested (one test calls all 14 after `dispose()`); the errors each method documents are tested (identity, account,
  recovery, proof and storage errors, by the proposed `reason` and Concordium's `concordiumReason`).
- [x] **The main flow runs end to end through Core and a real WDK wallet package, live** (testnet; Concordium's chain
  cannot run on a fork): `npm run example:wdk-identity`, through `@tetherto/wdk` with `registerWallet`
  (`@concordium/wdk-wallet-concordium`) and `registerIdentity` / `registerIdentityProtocol`: identity 12 issued by
  Concordium's test provider; account `0/12/0` created, `3LcRt3z676oCTGk2oi54BDbxtEH6RgVkVF9tc1qekyD3wZQpVS`; read
  through WDK's `getAccountByPath`; the shop's question anchored, transaction
  `b1b0a89fed38d0e3069d4a129f386da2bd09c058da1b3c7a216e6aa7ca5273fd`; proved from the account with
  `account.getIdentityProtocol('concordium-id').prove(question)`; accepted by the shop's check.
- [x] **Live tests: reads on each network, and a complete write per flow kind on testnet.** `npm run test:integration`
  with `WRITE=1`: 18 of 18 pass, including both networks' provider lists checked against their chains. Writes: an
  account created (account 104, `3BYk9zEknNuPfSdGZFuMrrurySg8rXZHqhucbRA1S4wwUSkcQt`, transaction
  `abbf8fc8e01c2ef0524d8f1529b266f067156f04172e30b9dc4c6f7c308f4f81`); a fresh sponsored question recorded, answered
  from the identity and checked (anchor `baacf096cda4e5d2f0620f3b694ac1b7b61a959fb264c5dc0c359931b1b4c6f7`); an
  account question answered from account 0, naming it (anchor
  `351ca5d5a97b36d1c815d7b44dcfb596ae7c9838428d7bf283a615efa2c7b2eb`); the age-check sample (a sponsored question
  answered once, the copy of the answer refused). And `npm run example:wdk-end-to-end`: accounts `0/7/14` and
  `0/7/15` created and used through WDK with the wallet module (CCD, TN and CIS-2 received and sent, each fee quoted
  first), and a sponsored transfer from an account holding no CCD (transaction
  `8bd76ce2c6557dfab7145258f8eb7abcaa9ea19687504e2a98ad8a7e2336321d`). Mainnet: reads only; known gap in the README.
- [ ] **The same flow from the packed Bare entry: fails (M19), no waiver.** `npm run test:bare` (Bare 1.39) stops at
  step 1, loading the module, inside Concordium's SDK: `@concordium/web-sdk` 12.0.2 imports `RpcError` by name from
  `@protobuf-ts/runtime-rpc`, which ships only CommonJS, and Bare gives no named exports from CommonJS. Failing
  dependency, reproducer and affected operations (all) are in the README's "Bare" section, as Tether asks. The Bare
  entry itself is there (M1: `exports["."].bare` → `bare.js`, which loads `bare-node-runtime`).
- [x] **Disposal**: `dispose()` erases the seed and every identity held (`test/unit/1-setup/dispose.test.mjs`), and
  `wdk.dispose()` disposes the manager (`test/unit/9-wdk/wdk-identity.test.mjs`).
- [x] **`wdk-review-jsdocs`, `wdk-review-dts` and `wdk-review-tests` have run on this code, their findings fixed where
  the fix changes no code, and the rest listed with the reason** (below).

## Documentation

- [x] **README**: install steps, a runnable example, configuration, supported networks and operations, errors with
  caller actions, fees, known limitations, supported WDK versions, support contacts.
- [x] **`CHANGELOG.md`** records the changes, with what changes for callers (the module is not released yet, so no
  version has migration steps).
- [x] **`SECURITY.md`** says how to report a vulnerability privately (GitHub's private vulnerability reporting for the
  repository; it must be switched on in the repository's settings).
- [x] **Bundler, Bare, credential and real-funds caveats sit next to the run commands** (README "Development", and
  each example's first lines).
- [x] **No real credentials, and `.env.example` lists every variable that tests and examples read** (19 variables).
- [x] **Examples use neutral placeholders**: testnet only, a public demonstration seed phrase, Concordium's test
  identity provider with made-up details, and testnet tokens.

## The rules the types can't express

| Rule | Result | Evidence |
|---|---|---|
| M1 Run on Bare | entry present; does not load (above) | `bare.js`, `exports["."].bare`; `npm run test:bare` |
| M2 One copy of `@tetherto/wdk-wallet` | one copy (packed install); no range yet (above) | `npm ls` |
| M3 Keep failures distinct | pass | Every error a caller can see is a WDK error: `ValueError` (input, configuration), `DisposalError`, `IdentityError` and the module's errors that extend it (identity, account, recovery, proof, storage), each with `@throws`. A node that cannot be asked is `IdentityError` `CHAIN_ERROR` (reading the network's parameters or the chain's record of providers), or the step's own error with `concordiumReason` `node` (accounts, recovery, proofs). The only plain `Error`s left are thrown and caught inside the module. Every place that catches an error or returns an empty result (checked one by one) either passes the failure on or gives a real answer: `false` / `absent` only for the node's "not found", recovery's `null` only for the provider's HTTP 404, the proofs' `[]` for "no account can answer", and the website side's explicit refusals (a technical fault there is a refusal: it fails closed). **One deliberate exception:** on a phone, where the plug-in says it cannot check proofs, the provider's signature on an incoming identity is not checked, and the check reports it genuine. Concordium's own phone wallets do not check it either; a forged or changed identity is still refused, by the chain when an account is created from it and by websites when they check a proof. The README says so ("One step has no native version"). |
| M4 Never lose a transaction | pass | Two places send a transaction: `createAccount` (the credential) and `requestFor` (the website's anchor). In both, the transaction's hash is known before it is sent, and every error from then on carries it (`AccountCreationError.transactionHash`, `ProofError.transactionHash`). A refusal by the node (`INVALID_ARGUMENT`, `FAILED_PRECONDITION`: `rejected`, `anchor-failed`; nothing sent) is distinct from `outcome-unknown` (sent, or a send that failed without saying whether it arrived, then not seen final: look it up before sending again) and, for accounts, `timeout` and `cancelled`; `node` means that nothing was sent. An anchor rejected on chain (its fee paid) names its hash. On testnet, an anchor sent through `requestFor` whose wait was made to fail (`55948eb98448d9a4af0d36601dd3da4c99322d494652ad7ec08d8c451628f957`) and one whose connection was cut once the node had it (`00f30667416476e6883e9cc9112aae8ba9b3b8657e3ccb5f4b5375325771d551`) both gave `outcome-unknown` with a hash that the chain shows finalized; `createAccount` waits for its account by the hash it works out before sending, so each live account creation checks that hash. |
| M5 Add, don't redefine | pass | Every `IdentityManager` / `IdentityProtocol` method keeps its meaning and return shape; results add Concordium fields (`kind`, `maxAccounts`, `created`, `transactionHash`). The base class's `@throws` for `getProviders` and `recover` was aligned with `IdentityError` in the proposal's fork. The Concordium-only methods add what the proposed interface does not have (one identity by number, a recovery that reports problems, account searches); none duplicates a WDK method, and all take the identity first, as the proposed interface's do. |
| M6 Export what callers need | pass | `index.js` and `types/`: the classes, the errors, the proposed `IdentityError` / `IdentityErrorReason` and parent types re-exported. |
| M7 Secrets and logs to the host | pass | No `console` in `src`, `index.js`, `bare.js`; the README says what the module contacts (the identity providers and the wallet's own node). |

## Companion skills (M21)

- **wdk-review-dts**: no violations (TD1–TD9). The declarations in `types/` are edited by hand (`build:types` not run);
  they compile with `tsc --strict`; the public types are exported from `index.js` and `types/`, with the base package's
  types the API uses (`IdentityReference`, `VerificationStart` …); the errors are exported from both; no internal types
  are declared (the errors' constructor options stay internal: apps receive the errors, never make them); the
  interfaces and abstract classes are the proposal's. The declarations follow the code's current API: `getProviders` with
  `kind`, `ProofError.transactionHash`, the `outcome-unknown` reason.
- **wdk-review-jsdocs**: run on this code, and its findings fixed in the comments; the code of every file is unchanged
  (a comparison of each file's syntax tree before and after, which does not include comments, shows the same code).
  Fixed, by rule: R3 (86 tags without the dash), R28 (25 fields without a description), R4 (14 defaults in brackets),
  R1 (12 blocks without a description first), R12 (8), R21 (6), and about 20 classes, constants and helpers without
  documentation; R23, the comments now matching the code (the errors' options list `cause`; the internal classes'
  collaborators list `cryptography` and `isSigned`; the key derivation typed as in the declarations,
  `ConcordiumKeyDerivation`: the SDK's ConcordiumHdWallet or a plug-in's own object); R13 and R25, named types for
  the errors' options, the collaborators, the credential's options and result and the provider list's entries, with the
  SDK's types where they exist (`IpInfo`, `ArInfo`, `IdentityObjectV1`, `IdentityProvider`,
  `CryptographicParameters`). The public classes follow R1, R6, R8, R11, R13, R17, R22, R28 and R32. Not done, and why:
  - The internal classes' methods are documented by reference ("See IdentityManagerConcordium.recover"), where the
    public method has the full documentation; R6 says internal members do not need it.
  - In the internal helpers, and in some exported functions (`checkPresentation`, `describeProofRequest`,
    `describeProofContext`, `listenForIdentityCallback`): 15 results typed inline rather than by a named type (R22; the
    declarations in `types/` name them), and a few smaller points (R11 2, R13 1, R17 1, R28 3). 10 small internal functions
    have no comment.
  - The cryptography steps are typed loosely on purpose (their inputs and results as `object` or `unknown`): a phone
    plug-in returns its own objects, not the SDK's classes.
- **wdk-review-tests**: run on every test file, applied by hand (the tests use Node's test runner, not Jest; the rules
  apply either way). The unit tests of the package's API assert exact values (R1): the exact export lists, the keys a
  seed gives (through the identity request, not the private key derivation), the providers' addresses and lists, the
  recorded data, the identity request's fields, the credential's bytes (as Concordium's SDK serializes them) and its
  hash (worked out in the test from the bytes sent), the accounts' addresses and credential ids, the website's
  reasons, the identities' dates, the errors' classes and messages. Values that depend on the day are built with the
  SDK's own helper (`getPastDate(18, 1)` for the age bound and its wording). Assertions repeated by another test were
  removed (R3). No `typeof` check is left. What the rules ask that is not done, and why:
  - **Values random by design** cannot be constants: the question nonces, the proofs in identity requests and account
    credentials (so a credential's transaction hash, checked against the SDK's own instead), the callback listener's
    port and path, and a fresh identity number in the demo. These are checked by format, or as different from one
    run to the next.
  - **Text checked by pattern**: the demo page's text and what the samples print. The page or the printout is what is
    checked, and it holds changing parts (times, links, live values); the tests look for the lines that matter.
    Error messages are matched by pattern where they are long (R5 allows it).
  - **Live testnet values** in the integration tests (balances, an account created, a provider's answer) are not
    fixed: a test checks what the chain or the provider answered.
  - **Private members (R4)**: none is set by a test: the fake node, providers and HTTP come in through the public
    configuration (`node`, `fetch`, `cryptography`), as a wallet passes its own. One test reads the held identities
    directly, to show `dispose()` zeroes their bytes, which no public method can show.
  - **A few expected values come from the code's own output**, checked by eye against the fixtures and the standard
    names (the credential and claim types, the provider names, the unknown-provider message, the recovered identities'
    dates): they pin the behaviour, but are not derived independently.
  - **Test data and layout**: the recorded test identity was issued to the public all-"abandon" phrase, so that phrase
    stays (a realistic phrase would need a new identity issued and recorded); live tests run on testnet, not a fork
    (Concordium's chain cannot run on one); the tests are in `test/`, not `tests/`.
- **Run again** after any change to `src/` or `types/`: the results above are for this code.

## Not part of this list

- Tether's template also generates a copyright header on each file and CI workflows; the repository's own CI
  (`.github/workflows`) runs the tests. Copyright headers are left to Concordium.
- Approval applies to one commit: run this list again on the commit that is sent.
