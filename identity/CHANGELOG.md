# Changelog

User-facing changes to `@concordium/wdk-identity-concordium` are recorded here.

## [Unreleased]

The first version: nothing has been released before it. The history of its development is in the repository's git
log.

### Added

- **A WDK module for Concordium identities**, for the identity interface proposed for WDK: `IdentityManagerConcordium`
  (extends the proposed `IdentityManager`; the main entry's export, also its default export) and
  `IdentityProtocolConcordium` (extends the proposed `IdentityProtocol`), registered with `wdk.registerIdentity` and
  `wdk.registerIdentityProtocol`, or created directly with `new IdentityManagerConcordium(seed, config)`.
  `@tetherto/wdk-wallet` is a dependency: for now, the proposal's fork.
- **Configuration**: presets `CONCORDIUM_MAINNET_IDENTITY_CONFIG` and `CONCORDIUM_TESTNET_IDENTITY_CONFIG`
  (`useMainnetKeyDerivation`); the wallet passes the identity provider list (`identityProviders`, in the shape of the
  wallet-proxy's `/v2/ip_info` or `/v1/ip_info`) and its node connection (`node`, any Concordium node client from
  `@concordium/web-sdk`); optional `fetch` and `cryptography`. The package talks only to the identity providers and the
  wallet's node.
- **Identity providers**: `getProviders()` lists the providers a user can verify with, each checked against the chain's
  record (its keys and its anonymity revokers' keys), with its `kind` (`'person'`, or `'company'` for Business ID).
- **Verifying an identity**: `startVerification` gives the provider's page; `completeVerification` reads the provider's
  reply and waits until the identity is issued (to carry on after an app restart, keep the reference and the reply).
  Only genuine identities that belong to this seed are held: the provider's signature is checked, and a forged or
  changed identity is refused (`not-genuine`). Results are summaries with no personal data (the proposed
  `IdentitySummary`, plus `maxAccounts`). A callback listener for Node.js desktop apps is on the `/node` entry point
  (`listenForIdentityCallback`).
- **Keeping an identity**: the package stores nothing. `exportIdentity` gives the identity as plain JSON text, which
  holds the person's details and must be kept like the seed phrase; `importIdentity` takes it back after checking it
  belongs to this seed and is genuine. The format is in `docs/storage-format.md`.
- **Accounts**: `createAccount` creates an account on chain from a held identity, through the wallet's node, and returns
  once it is final, with the `path` the wallet module's `getAccountByPath` takes; an account that already exists is
  returned without sending anything. Attributes are revealed only when named. `findAccounts` and `nextCredNumber` find
  an identity's accounts on chain.
- **Recovery** from the seed alone: `recover()`, `recoverIdentity` and `recoverAll` (every provider; `{ identities,
  problems }`, so one provider failing loses nothing found with the others); `nextIdentityIndex`.
- **Proofs** (Concordium's version 1 proofs, anchored on chain): `prove` answers a website's question from the identity
  or from one of its accounts, revealing only what is asked, and refuses before building anything when the identity has
  expired, its provider is not accepted, or its details do not satisfy the question; `accountsThatCanAnswer`;
  `describeProofRequest` and `describeProofContext` give the consent wording (including company questions); from a
  WDK account, `account.getIdentityProtocol(label).describeRequest(question)` and `.prove(question)`.
- **The website's side**, on the `/verify` entry point (servers): `requestFor` records a question on chain (a sponsor
  may pay the fee), `checkPresentation` checks an answer (its context and questions, the provider, the anchor, the
  identity still active, and the proof with Concordium's verifier), `connectToNode`.
- **Errors**: `IdentityProviderError`, `IdentityIssuanceError`, `IdentityRecoveryError`, `IdentityStorageError`,
  `AccountCreationError` and `ProofError` extend the proposed `IdentityError`, each with the proposed `reason` and a more
  precise `concordiumReason`. Once a transaction (an account's credential, a question's anchor) may be on chain, every
  error carries its `transactionHash`, and `outcome-unknown` says to look it up before sending again. Invalid options
  are a `ValueError`; a disposed manager throws `DisposalError`. Provider, identity and account numbers are checked
  against Concordium's ranges.
- **A plug-in point for the heavy cryptography** (`cryptography`; `CRYPTOGRAPHY_STEPS`, `sdkCryptography`), e.g.
  Concordium's native library on a phone with React Native; a plug-in that cannot check proofs says so
  (`SIGNATURE_CHECK_UNAVAILABLE`), and the signature check on import is then left to the chain and websites, as in
  Concordium's own phone wallets.
- **A Bare entry** (`bare.js`, the `bare` export) and its reproducer (`npm run test:bare`): the module does not load on
  Bare yet, as Concordium's SDK does not (see the README).
- **Examples**, each explained step by step: the WDK journey on testnet (`example:wdk-identity`), verifying, creating
  accounts and using them through the wallet module, recovery, proofs both sides (`age-check`), resuming after a
  restart, a server keeping its users' identities, handling errors, company identities (`examples/company-identity`),
  the identity walkthrough (a web page), and a small Android wallet (`examples/react-native`).
- **Tests**: unit tests, offline; live tests on testnet (read-only, or with `WRITE=1` writes that spend testnet fees);
  type declarations checked by a TypeScript app.
- **Documentation**: the README, `docs/wdk-identity.md` (the module in WDK, for reviewers), `docs/storage-format.md`,
  `docs/tether-review-checklist.md` (Tether's pre-review checklist, with evidence), `SECURITY.md`.
