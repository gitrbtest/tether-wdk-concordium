# Tether's pre-review checklist, for this module

Tether's [Contribute a Module to WDK](https://docs.wdk.tether.io/tools/create-wdk-module/) asks contributors to "copy
this list into your review request and tick only what you actually ran". This is that list for
`@concordium/wdk-wallet-concordium`, run on 30 Nov 2026 on this branch (the published 0.1.0 plus the changes listed in
`CHANGELOG.md` under Unreleased), with the evidence for each item. The rule numbers (M1–M25) are those of Tether's
`wdk-review-module` skill ([tetherto/wdk-agent-skills](https://github.com/tetherto/wdk-agent-skills), commit `2ade671`).
The identity module in this repository has its own list, `identity/docs/tether-review-checklist.md`.

## Package

- [x] **The name follows Tether's pattern and is this package's own on npm:** `@concordium/wdk-wallet-concordium`
  (`wdk-wallet-<chain>` under the publisher's scope), published as 0.1.0.
- [x] **`npm run lint` passes** (`standard`, as Tether's modules use; `bare.js` is left out because standard's parser
  does not read its import attributes, and `identity/` because it has its own), and **the declarations in `types/` match
  the code**: hand-written, and type-checked with `tsc --strict` (the command in the README, also run by CI).
- [ ] **Every direct dependency is used: one is not.** `@concordium/web-sdk`, `@tetherto/wdk-wallet` (src) and
  `bare-node-runtime` (bare.js) are used. `@grpc/grpc-js` (1.14.0) is not imported by the module: Concordium's SDK
  already depends on it (`^1.14.0`), so the direct dependency only pins its version. Kept here; whether to remove it
  is the maintainers' decision. Nothing needed at runtime is in `devDependencies`.
- [x] **The `npm pack` output installs in a new project with `@tetherto/wdk`, and `npm ls @tetherto/wdk-wallet` shows
  one version:** with Tether's published `@tetherto/wdk` 1.0.0-beta.23, `@tetherto/wdk-wallet@1.0.0-beta.26`, `deduped`;
  the module's errors pass `instanceof` against the app's.

## Behavior

- [x] **`npm test` passes: 204 tests, none `todo`, on Node 18, 22 and 24; every public method has a test, and every
  error the package throws is reached by one.** Each place the module refuses is tested with its class and message, and
  each outcome of sending (`test/unit/transaction-outcome.test.mjs`, `test/unit/3-tokens/transfer-errors.test.mjs`).
  `node --test --experimental-test-coverage` shows every `throw` line in `src/` run by a unit test. The paths that need a
  real contract (CIS-2 transfers) are run by the live tests.
- [x] **The main flow runs end to end through Core, live** (testnet; Concordium's chain cannot run on a fork): the
  packed module registered with Tether's published `@tetherto/wdk` 1.0.0-beta.23 (`registerWallet`), the test account
  got with `getAccountByPath`; its address, CCD, PLT and CIS-2 balances, quotes, a token's rules and a transfer check; a
  CCD transfer, `0b199036ff8a8f48942b48f5de5ebae1925ecfee706f34441244c6ba17e8f385` (the quote equal to the fee), followed
  with WDK's own `waitForTransaction`; its read-only account, and one made on its own; and `wdk.dispose()`.
- [x] **Live tests: reads and quotes on testnet, and a complete write per flow kind.** `WRITE=1 npm run
  test:integration`, 30 Nov 2026, 21 of 21 pass, on testnet; each test reads its transaction back from the chain:
  - CCD transfer, quote equal to the fee charged: `f6307f287570046c2b11aec0298881e5b0ba43d4f4361b53042cb8ab58c19859`
  - PLT transfer (TN), quote equal to the fee charged: `552ff3a6b6496ff87acc9fcfbd60013f8b6c7a75b6c8b957acde8729a8ff76fa`
  - CIS-2 transfer, quote equal to the fee charged: `125bfb0fbd5243f80a0eb8d35209032a9326c0df231408792a13e457755e22cf`
  - sponsored PLT transfer (the sender paid nothing; the sponsor paid the fee `checkTransfer` gave):
    `5341dbdd7f1f83234745ed9164516ace561c87df11e0feae14edb35c4b793eac`

  And, through Core as above, a sponsored transfer of a token not held (built with Concordium's SDK, as the module refuses
  to build it), refused on chain and reported as `ConcordiumTransferError` with its hash:
  `e832ba3ed4c700b273c87900de4dcd6b5a7650c98578381e58752ca3bd35d777`.

  The live test files run one after another (`--test-concurrency=1`): they send from the same test account, and two
  sending at once collide on its nonce ("Duplicate nonce"). Testnet's public node sometimes answers "HTTP status code
  502" (`UNAVAILABLE`), and a test that meets it fails for that reason alone. Mainnet: not tested (no mainnet account).
- [ ] **The same flow from the packed Bare entry: fails, no waiver.** `npm run test:bare` stops at step 1, loading the
  module, inside Concordium's SDK: `@concordium/web-sdk` 12.0.2 imports `RpcError` by name from
  `@protobuf-ts/runtime-rpc`, which ships only CommonJS, and Bare gives no named exports from CommonJS. After that, the
  module's own node connection (the SDK's Node.js client, which needs http2) would need the SDK's gRPC-web client.
  The README's "Bare" section has the reproducer and the affected operations (all).
- [x] **Disposal is tested through both the manager and the account** (`test/unit/1-setup/dispose.test.mjs`: the seed is
  zeroed and dropped; an account keeps its public key and loses its private key; accounts cannot be got after
  disposal, and the node is not contacted; every signing method of a disposed account throws `DisposalError`;
  `transfer` and `sendTransaction` do so before the node is asked, in `test/unit/3-tokens/transfer-errors.test.mjs`). A
  read-only account holds no keys. To zero the seed, the manager clears the base class's `_seed`, as the base keeps the
  seed after `dispose()`: a dependency on the base's private field, kept until the base clears it itself.
- [x] **`wdk-review-jsdocs`, `wdk-review-dts` and `wdk-review-tests` have run on this code; their findings are fixed, or
  listed here with the reason.** Tether's three review skills
  ([tetherto/wdk-agent-skills](https://github.com/tetherto/wdk-agent-skills) at `2ade671`), applied by hand:
  - **JSDoc: none known left.** Every class, method, constant and typedef in `src/` is documented; overridden methods use the base
    package's descriptions; one `@throws` for each condition; `@protected` members in full, `@private` ones without.
  - **Declarations: none known left.** `types/index.d.ts` is edited by hand (`build:types` not run); the base package's types the
    API uses are re-exported, and the module's own types and errors are exported from `index.js` and `types/`. The names
    0.1.0 exported (`TransactionRequest`, `FeeQuote` …) are kept, as the base package's types.
  - **Tests:** the tests of the changes on this branch compare exact values. Left:
    - R1, exact values: 24 looser checks in the unit tests (mostly `instanceof`, "not equal", and that seed bytes are
      zero) and 18 in the live tests (8 of them the printed output of a sample; the others live balances and fees).
    - R4, private members: the unit tests inject a fake node, contract or HTTP function by setting the account's
      `_getClient`, `_cis2Contract`, `_fetch` and similar (the rules ask for module mocking instead): Node 18, in the CI
      matrix, has no module mocking.
    - The signed CCD transfer's signature cannot be written into the test: the transaction carries an expiry time, and
      Node 18 cannot fake the clock. The test checks the signature with Concordium's SDK instead.
    - The public demonstration phrase ("abandon … about") is used where an account on testnet is needed: its identity is
      issued to that phrase.
    - Live tests run on testnet, not a fork (Concordium's chain cannot run on one), and the tests are in `test/`, not
      `tests/`, run by Node's own test runner.

## Documentation

- [x] **README: every section the guide lists.** Install steps, runnable examples, configuration, the supported
  networks (mainnet and testnet presets) and operations, **supported WDK versions** (`@tetherto/wdk-wallet`
  `^1.0.0-beta.26`, WDK Core 1.0.0-beta.23 as tested, Node 18, 22 and 24), errors with what to do
  (`AccountNotCreatedError`, `ConcordiumTransferError` and each of its reasons, `TransactionError`,
  `TransactionRejectedError`, `TransactionResultUnknownError`), fees (microCCD, quotes), **fee caps** (the configuration
  accepts Tether's `transactionMaxFee` and `transferMaxFee`, as its type extends `WalletConfig`, but neither this
  module nor the base package reads them; the README says so and shows how to compare a quote with a limit; the
  example's quotes were run on testnet), limitations, Bare, security and support.
- [x] **`CHANGELOG.md`** records the changes (0.1.0, and Unreleased), with the steps for moving from 0.1.0.
- [x] **`SECURITY.md`** says how to report a vulnerability privately (GitHub's private vulnerability reporting; it must
  be switched on in the repository's settings).
- [x] **Bare, credential and real-funds caveats sit next to the run commands** (README "Development and testing":
  testnet credentials from the environment, `WRITE=1` spends testnet funds; "Bare").
- [x] **No real credentials, and `.env.example` lists every variable the tests and examples read** (12, without values).
- [ ] **Examples use Tether assets or neutral placeholders: one does not.** The README uses placeholders, and the examples
  the public demonstration phrase and testnet tokens; but `examples/example-regulated-token.mjs` (and two live tests) need
  a token that keeps an allow list, and use one of the few on testnet, managed by others (`UPEU`; another can be set).

## The rules the types can't express

| Rule | Result | Evidence |
|---|---|---|
| M1 Run on Bare | entry present; does not load | `bare.js`, `exports["."].bare`; `npm run test:bare` |
| M2 One copy of `@tetherto/wdk-wallet` | pass | `^1.0.0-beta.26`; `npm ls` with `@tetherto/wdk` shows one copy |
| M3 Keep failures distinct | pass | **Error classes.** Invalid input (configuration, identity numbers, account path, addresses and hashes) throws Tether's `ValueError`; an account without a node connection, `ProviderRequiredError`; an unknown token, `InvalidTokenError`; an unknown transaction, `NoSuchElementError`; a node's answer that cannot be read, `ProviderError`; a token or contract answer the module cannot use (PLT decimals missing, a CIS-2 dry run failing), `WdkError` itself, as no narrower WDK error fits; too little CCD, `TransactionError`; `ConcordiumTransferError` extends `TransferError`; `AccountNotCreatedError`, `TransactionRejectedError`, `TransactionResultUnknownError` and `Cis2MetadataError` extend `WdkError`; each has `@throws`. No plain `Error` made by the module reaches a caller (two are thrown and caught inside `config.js`); errors of the node client and of Concordium's SDK come through as they are. **No failure becomes a result.** Only the node's own `NOT_FOUND` means that an account, token or transaction does not exist; any other failure throws, whatever its message says. An answer without a balance, a fee or an outcome is an error, not 0. A quote that cannot be worked out fails, and a sponsored transfer is priced with both signatures. `getTransactionReceipt` returns `null` only for a hash the node does not know. `getCis2Metadata` throws when the document cannot be used. Unit tests for each; on testnet: an unknown account, token and transaction, and a node that cannot be reached, for each read |
| M4 Never lose a transaction | pass | A transaction's hash is worked out before it is sent (the same as the node's, for the CCD, PLT, CIS-2 and sponsored transfers above), and every sending method goes through one place. The node refusing it (`INVALID_ARGUMENT`, `FAILED_PRECONDITION`) is the node's error, with no hash, as nothing was sent. Any other failure while sending (a dropped connection, a timeout, the node already having it) is `TransactionResultUnknownError` with the hash, and so is a result that cannot be read afterwards (the node cannot be asked while waiting, an answer with no outcome, a success whose fee cannot be read). A refusal on chain is `ConcordiumTransferError` (tokens), `TransactionError` (too little CCD) or `TransactionRejectedError` (anything else), each with the `hash` and the `fee` the sender paid. Success returns `{ hash, fee }`; for a sponsored transfer that fee is the sender's, 0, and `getTransaction` gives what the sponsor paid. Unit tests for each path; on testnet, a transfer whose wait was made to fail (`b42274779085d87ac42df95de3a7283839f2fb9909a83c39b1078dca1817d076`) and one whose connection was cut once the node had it (`91838aa06031757766d7ce230e8950b8680ade78bfda1f36f6f7c099782af94d`) both gave `TransactionResultUnknownError` with a hash that the chain shows final and successful |
| M5 Add, don't redefine | **two methods not supported** | The manager extends `WalletManager`, and the accounts `WalletAccountReadOnly`. `getAccount(index)` and `getFeeRates()` throw `NotImplementedError` (Concordium's paths need three numbers; fees are quoted per transaction), as the README says. `getAccountByPath` takes 'provider/identity/account', not a BIP-44 path. `getTransaction` gives WDK's receipt, so the base's `waitForTransaction` works. `toReadOnlyAccount()` returns an account that holds no keys |
| M6 Export what callers need | pass | `index.js` and `types/`: the manager, both account classes, the presets, the errors, the module's types and the base package's types its API uses |
| M7 Secrets and logs to the host | pass | Tether's check, `grep -rnE "console\.[a-z]+\(" src index.js bare.js`, finds nothing. Network requests disclosed in the README: the module contacts only the node in `grpcUrl`, except `getCis2Metadata`, which fetches the metadata URL a token's contract publishes (any host, as published; the document is not checked against a checksum); no telemetry |
| M11 Override both account factories | n/a | Not a variant of another wallet module |
| M12 Clear their own state | pass | `dispose()` clears the module's own state after `super.dispose()` |

## Not done on this branch (left to the maintainers)

- Kebab-case file names (Tether's template uses `wallet-manager-<chain>.js`): a rename touches every import and is the
  change most likely to collide with other work, so it is left for the maintainers to decide.
- The open items above: Bare (Concordium's SDK); `@grpc/grpc-js`; the example's token; `getAccount` and `getFeeRates`.
- Applying the fee caps (refusing a transaction whose fee is
  above `transactionMaxFee` or `transferMaxFee`) would be new behaviour: the README says they are not applied.
