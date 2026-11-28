# Tether's pre-review checklist, for this module

Tether's [Contribute a Module to WDK](https://docs.wdk.tether.io/tools/create-wdk-module/) asks contributors to "copy
this list into your review request and tick only what you actually ran". This is that list for
`@concordium/wdk-wallet-concordium`, run on 28 Nov 2026 on this branch (`wallet-module-tether-checklist`, the
published 0.1.0 plus the changes listed in `CHANGELOG.md` under Unreleased), with the evidence for each item. The rule
numbers (M1–M7) are those of Tether's `wdk-review-module` skill
([tetherto/wdk-agent-skills](https://github.com/tetherto/wdk-agent-skills)).

## Package

- [x] **The name follows Tether's pattern and is this package's own on npm:** `@concordium/wdk-wallet-concordium`
  (`wdk-wallet-<chain>` under the publisher's scope), published as 0.1.0.
- [x] **`npm run lint` passes** (`standard`, as Tether's modules use; `bare.js` is left out because standard's parser
  does not read its import attributes), and **the declarations in `types/` match the code**: hand-written, and
  `npx tsc --noEmit --strict types/index.d.ts` passes (with the libraries' declarations checked too); a TypeScript app
  using the manager, both account classes, the errors and every exported type type-checks, under the names 0.1.0
  exported and the new ones.
- [ ] **Every direct dependency is used: one is not.** `@concordium/web-sdk`, `@tetherto/wdk-wallet` (src) and
  `bare-node-runtime` (bare.js) are used. `@grpc/grpc-js` (1.14.0) is not imported by the module: Concordium's SDK
  already depends on it (`^1.14.0`), so the direct dependency only pins its version. Kept here; whether to remove it
  is the maintainers' decision. Nothing needed at runtime is in `devDependencies`.
- [x] **The `npm pack` output installs in a new project with `@tetherto/wdk`, and `npm ls @tetherto/wdk-wallet` shows
  one version:** with Tether's published `@tetherto/wdk` 1.0.0-beta.23, `@tetherto/wdk-wallet@1.0.0-beta.26`, `deduped`.
  (With the exact 1.0.0-beta.23 pin of 0.1.0 there were two copies, and the module's errors failed `instanceof`
  against the app's; on this branch they pass.)

## Behavior

- [x] **`npm test` passes: 117 tests, none `todo`, on Node 18, 22 and 24; every public method has a test, and every
  error the package throws is reached by one.** Methods: `listTokens`, `sign` (the account's exact Ed25519
  signatures), `verify` (given those signatures: accepted against the account's key, refused for another message or
  key), `signTransaction` (signed with the account's key, checked with Concordium's SDK, nothing
  sent) and `getTransactionReceipt` gained tests. Errors: `TransactionRejectedError` (a transfer refused on chain),
  the old configuration names, an account without a node connection, a PLT without decimals (quote and transfer), a
  CIS-2 dry run that fails (transfer and quote) gained tests; `node --test --experimental-test-coverage` shows every
  `throw` line in `src/` run by a unit test (lines 93 %, branches 90 %, functions 88 %). The send and sponsored paths are run by the live tests.
- [x] **The main flow runs end to end through Core, live** (testnet; Concordium's chain cannot run on a fork): the
  packed module registered with Tether's published `@tetherto/wdk` 1.0.0-beta.23 (`registerWallet`), the test account
  got with `getAccountByPath`, its address, CCD, PLT and CIS-2 balances, CCD and PLT fee quotes, its read-only account
  (same address and balance, no keys), a read-only account made on its own, and `wdk.dispose()`. Reads and quotes
  only: see the next item for writes.
- [x] **Live tests: reads and quotes on testnet, and a complete write per flow kind.** `WRITE=1 npm run
  test:integration`, 28 Nov 2026, 15 of 15 pass, on testnet (transactions read back from the chain):
  - CCD transfer: `61b7cfa9ca9e04ef7e37b80d4d5515269d1edb328cf1397ced6b6fff961219db`
  - PLT transfer (TN), quote equal to the fee charged: `7c3bbd8845a2791fb1b8e4eacccf237952e2adb1a265f50bb6b4f8721dcdb122`
  - CIS-2 transfer, quote equal to the fee charged: `4d10b99135d577db762ed3b5824105f4b761da24335dd034d200ea303a0def1f`
  - sponsored PLT transfer (the sender paid nothing, the sponsor the fee):
    `d5e4208f273b41367f5f85bb028b4f0d1ea9ae4cae030b5787eec8aced1ac87e`
  - a sponsored transfer of a token not held, refused on chain and reported as `TransactionRejectedError`:
    `86271b91cf224c7f06f02aaf83b0f6040c5558d93e286a8313d8e2b086f8e3ea`

  A first run failed once with "Duplicate nonce": Node runs test files in parallel, and two files send from the same
  test account at the same moment. The live test files now run one after another (`--test-concurrency=1`). Two later
  runs each had one test fail because the node's gateway answered "HTTP status code 502" (`UNAVAILABLE`): a sponsored
  submission once (nothing was sent) and a read once. The run above is a full run after them.
  Mainnet: not tested (no mainnet account).
- [ ] **The same flow from the packed Bare entry: fails, no waiver.** `npm run test:bare` stops at step 1, loading the
  module, inside Concordium's SDK: `@concordium/web-sdk` 12.0.2 imports `RpcError` by name from
  `@protobuf-ts/runtime-rpc`, which ships only CommonJS, and Bare gives no named exports from CommonJS. After that, the
  module's own node connection (the SDK's Node.js client, which needs http2) would need the SDK's gRPC-web client.
  The README's "Bare" section has the reproducer and the affected operations (all).
- [x] **Disposal is tested through both the manager and the account** (`test/unit/dispose.test.mjs`: the seed is
  zeroed and dropped; an account keeps its public key and loses its private key; accounts cannot be got after
  disposal, and the node is not contacted; a disposed account's signing throws `DisposalError`, Tether's error for
  this). A read-only account holds no keys.
- [x] **`wdk-review-jsdocs`, `wdk-review-dts` and `wdk-review-tests`: run, and their findings fixed where the fix
  changes no code.** Tether's three review skills
  ([tetherto/wdk-agent-skills](https://github.com/tetherto/wdk-agent-skills) at `2ade671`), applied by hand:
  - **JSDoc:** every class, method, constant and typedef in `src/` documented (`@param` with dashes, `@returns`,
    `@throws`, no defaults in brackets); overridden methods use the base package's descriptions; members only the
    module uses are `@private`, or `@protected` where the full account uses the read-only account's. A tree
    comparison of each file before and after (comments are not part of the tree) shows the code is unchanged.
  - **Declarations:** `types/index.d.ts` edited by hand (`build:types` not run); the base package's types the API uses
    (`Transaction`, `TransactionResult`, `TransferOptions`, `TransferResult`, `KeyPair`, `WalletConfig`) are
    re-exported, and the module's own types are exported from `index.js` and `types/`; 0.1.0's names
    (`TransactionRequest`, `FeeQuote` …) stay, now as the base package's types.
  - **Tests:** the tests added on this branch compare exact values (the signatures, the error's class, hash, reason and
    message), one method per test.

  What the skills ask that is not done, and why:
  - Type-checking the JSDoc against the code (`tsc --checkJs`) leaves 16 errors, all in the code, not the comments:
    fallbacks for shapes older versions of Concordium's SDK returned (`.value`, `moduleState`, `tokenId`), a sponsored
    transaction's type as the SDK declares it, and the manager clearing the base class's private `_seed` (the base
    keeps the seed after `dispose()`). Changing them changes code.
  - Tests inject a fake node by setting the account's `_getClient` (the test rules ask for module mocking instead):
    Node 18, in the CI matrix, has no module mocking.
  - The signed CCD transfer's signature cannot be written into the test: the transaction carries an expiry time, and
    Node 18 cannot fake the clock. The test checks the signature with Concordium's SDK instead.
  - Live tests run on testnet, not a fork (Concordium's chain cannot run on one), and the tests are in `test/`, not
    `tests/`, as in 0.1.0.

## Documentation

- [x] **README: every section the guide lists.** Install steps, runnable examples, configuration, the supported
  networks (mainnet and testnet presets) and operations, **supported WDK versions** (`@tetherto/wdk-wallet`
  `^1.0.0-beta.26`, WDK Core 1.0.0-beta.23 as tested, Node 18, 22 and 24), errors with what to do
  (`AccountNotCreatedError`, `TransactionRejectedError`), fees (microCCD, quotes), **fee caps** (the configuration
  accepts Tether's `transactionMaxFee` and `transferMaxFee`, as its type extends `WalletConfig`, but neither this
  module nor the base package reads them; the README says so and shows how to compare a quote with a limit; the
  example's quotes were run on testnet), limitations, Bare, security and support.
- [x] **`CHANGELOG.md`** records the changes (0.1.0, and Unreleased).
- [x] **`SECURITY.md`** says how to report a vulnerability privately (GitHub's private vulnerability reporting; it must
  be switched on in the repository's settings).
- [x] **Bare, credential and real-funds caveats sit next to the run commands** (README "Development and testing":
  testnet credentials from the environment, `WRITE=1` spends testnet funds; "Bare").
- [x] **No real credentials, and `.env.example` lists every variable the tests read** (8, without values).
- [x] **Examples use neutral placeholders:** testnet only, the public demonstration phrase, testnet tokens.

## The rules the types can't express

| Rule | Result | Evidence |
|---|---|---|
| M1 Run on Bare | entry present; does not load | `bare.js`, `exports["."].bare`; `npm run test:bare` |
| M2 One copy of `@tetherto/wdk-wallet` | pass | `^1.0.0-beta.26`; `npm ls` with `@tetherto/wdk` shows one copy |
| M3 Keep failures distinct | partly | **Error classes: met.** Invalid input (configuration, identity numbers, account path: 12 places) throws Tether's `ValueError`; an account without a node connection, `ProviderRequiredError`; a token or contract answer the module cannot use (PLT decimals missing, a CIS-2 dry run failing: 5 places), `WdkError` itself, as no narrower WDK error fits; `AccountNotCreatedError`, `TransactionRejectedError` and `Cis2MetadataError` extend `WdkError`; each has `@throws`. Messages unchanged. `test/unit/error-classes.test.mjs` checks each place's class and exact message; through Tether's Core with one copy of the base package, an app's `instanceof ValueError` and `instanceof WdkError` are true. One plain `Error` is left: the unreadable outcome of a sent transaction, which goes with M4. **Failures that become results: three fixed, one open.** Fixed: `getTransactionReceipt` returns `null` only when the node does not know the hash (`NOT_FOUND`), and throws the node's error otherwise (it returned `null` for both; checked on testnet: a known hash, an unknown hash, and an unreachable node); the CIS-2 quote no longer falls back to a lower, execution-only estimate when the transfer cannot be priced, the error comes through; `getCis2Metadata` throws `Cis2MetadataError` (extends `WdkError`, with the URL and the HTTP status) when the server cannot be reached, answers with an HTTP error, or sends something that is not a JSON object (it returned `metadata: null`, and did not check the HTTP status, so a JSON error page was returned as the metadata; on testnet the test token's IPFS gateway answered 429 and the error says so). Open: a sent transaction whose fee cannot be read reports `fee: 0` (goes with M4). Tether's rule: failures throw, never become an empty or successful result |
| M4 Never lose a transaction | partly | A rejected outcome is `TransactionRejectedError`, with the hash and the reject reason; a success returns the hash. But if waiting for finalization fails (the node cannot be asked, or a timeout), the SDK's error comes through without the hash, although the transaction was already sent: the caller cannot follow it up. Tether's rule: keep a failed submission distinct from an unknown outcome, with the transaction's identifier |
| M5 Add, don't redefine | pass (on this branch) | `toReadOnlyAccount()` now returns a read-only account (0.1.0 returned the full account, which can sign). `getAccount(index)` and `getFeeRates()` throw `NotImplementedError` (Concordium's paths need three numbers; fees are quoted per transaction), as the README says |
| M6 Export what callers need | pass | `index.js` and `types/`: the manager, both account classes, the presets, the errors, the module's types and the base package's types its API uses |
| M7 Secrets and logs to the host | pass | Tether's check, `grep -rnE "console\.[a-z]+\(" src index.js bare.js`, finds nothing (a usage example in `index.js`'s comment had a `console.log`; reworded). Network requests disclosed in the README: the module contacts only the node in `grpcUrl`, except `getCis2Metadata`, which fetches the metadata URL a token's contract publishes (any host, as published; the document is not checked against a checksum); no telemetry |

## Not done on this branch (left to the maintainers)

- Kebab-case file names (Tether's template uses `wallet-manager-<chain>.js`): a rename touches every import and is the
  change most likely to collide with other work, so it is left for the maintainers to decide.
- The open items above: failures that become results (M3), keeping the hash when the wait for
  finalization fails (M4), and Bare (Concordium's SDK). Applying the fee caps (refusing a transaction whose fee is
  above `transactionMaxFee` or `transferMaxFee`) would be new behaviour: the README says they are not applied.
