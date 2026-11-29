# The identity module and WDK (a proposal)

A short guide to `@concordium/wdk-identity-concordium` as a WDK module: what it is, how it is built, and how it was
tested. The WDK side of the proposal is explained in
[the WDK fork's proposal document](https://github.com/gitrbtest/wdk/blob/feature/identity/docs/proposals/identity.md).

## Why

WDK's `registerProtocol` accepts six kinds of protocol (swap, bridge, lending, fiat, swidge, SDA) and ignores anything
else, and its protocols act on an existing account. On Concordium the identity comes first and accounts are created
from it. So the proposal adds a place for identity to WDK, and this module is Concordium's implementation of it:

```
WDK (proposal fork)                          this module
──────────────────                           ───────────
abstract IdentityManager   ◄── extends ──    IdentityManagerConcordium    ──► issuance/, account/, recovery/, proofs/, …
abstract IdentityProtocol  ◄── extends ──    IdentityProtocolConcordium   ──► the manager's prove, from the account
registerIdentity, registerIdentityProtocol, getIdentity, getIdentityProtocol: WDK builds both, with its seed
```

## Built as a WDK module

As in Tether's own modules (e.g. `@tetherto/wdk-wallet-evm`, whose `WalletManagerEvm` is its main export and does
the work itself):

- **The WDK classes are the module.** The main entry exports `IdentityManagerConcordium` (also as the default export)
  and `IdentityProtocolConcordium`. The manager does the work itself, with the module's internal parts (issuance,
  account creation, recovery, proofs, storage); there is no other public class behind it.
- **The proposed errors, directly.** The module's errors (`IdentityIssuanceError`, `AccountCreationError`, `ProofError`, …)
  extend the proposed `IdentityError`: `reason` is the proposed interface's, and `concordiumReason` says more precisely what happened on
  Concordium. No identity held is an `IdentityError` `IDENTITY_NOT_FOUND`; invalid options are `ValueError`; a disposed
  manager throws `DisposalError`. Nothing is translated at the edge.
- **WDK's seed handling.** The manager's seed is the base class's own copy, erased by `dispose()`.
- **One summary.** Every method that returns an identity gives the proposed `IdentitySummary` (`{ identity, provider,
  createdAt, validTo }`), plus Concordium's `maxAccounts`.
- **`@tetherto/wdk-wallet` is a dependency**, as in Tether's modules (for now, the proposal's fork).

## Using it

```js
import WDK from '@tetherto/wdk';
import { IdentityManagerConcordium, IdentityProtocolConcordium } from '@concordium/wdk-identity-concordium';

const wdk = new WDK(seedPhrase)
  .registerWallet('concordium', WalletManagerConcordium, { ...CONCORDIUM_TESTNET_CONFIG })
  .registerIdentity('concordium', IdentityManagerConcordium, { ...CONCORDIUM_TESTNET_IDENTITY_CONFIG, identityProviders, node })
  .registerIdentityProtocol('concordium', 'concordium-id', IdentityProtocolConcordium);

const identities = wdk.getIdentity('concordium');
const { url, identity } = await identities.startVerification({ provider: '0', returnUrl });
await identities.completeVerification(identity, returnedUrl);   // returnedUrl: where the provider sent the user back
const { path } = await identities.createAccount(identity);

const account = await wdk.getAccountByPath('concordium', path);
const proof = await account.getIdentityProtocol('concordium-id').prove(question);
```

The configuration: `useMainnetKeyDerivation`, `identityProviders`, `node`, and optionally `fetch` and `cryptography`.
An identity is referred to as `{ providerIndex, identityIndex }`.

## The manager's methods

| The proposed interface | What it does |
|---|---|
| `getProviders()` | the providers the user can verify with, checked against the chain; each with its `kind` (`'person'` or `'company'`, a Concordium addition), and its published description and website |
| `startVerification({ provider, returnUrl, identityIndex? })` | the provider's page and the new identity's reference (the next free identity number unless given) |
| `completeVerification(identity, reply, { timeoutMs?, intervalMs?, signal? })` | collects the identity from the address the provider sent the user back to (also after an app restart, on a new manager, with the kept reference and reply) |
| `recover()` | every identity of the seed, with its accounts; refused (`PROVIDER_ERROR`, try again) if a provider could not be asked part way, rather than a silently shorter list |
| `createAccount(identity, { index?, revealAttributes?, … })` | an account on chain (the next free number unless given); `path` is what `wdk.getAccountByPath` takes |
| `exportIdentity(identity)` / `importIdentity(text)` | the identity as text for the wallet's secure storage, and back |
| `prove(identity, request, { credNumber?, context? })` | a proof from the identity itself, or from one of its accounts |

Concordium's own steps, as Tether's chain modules add chain-specific methods, each taking the identity first as WDK's
methods do: `recoverIdentity`,
`recoverAll`, `findAccounts`, `nextIdentityIndex`, `nextCredNumber`, `accountsThatCanAnswer`.

| The protocol | What it does |
|---|---|
| `describeRequest(request)` | the consent wording (`describeProofRequest`, `describeProofContext`) |
| `prove(request)` | the manager's `prove`, from this account (read from its path `'<provider>/<identity>/<account>'`) |

## Errors

| The proposed `reason` | From (`concordiumReason`) |
|---|---|
| `PROVIDER_ERROR` | the provider failed, or could not be asked or used (`provider-error`, `network`; waiting for it: `timeout`, `cancelled`) |
| `VERIFICATION_REJECTED` | the provider refused (`rejected`), or what came back is not a genuine identity (`not-genuine`) |
| `IDENTITY_NOT_FOUND` | the identity is not held, or not this seed's (`not-held`, `not-yours`, `unreadable`) |
| `IDENTITY_EXPIRED` | the identity is no longer valid (`identity-expired`) |
| `ACCOUNT_LIMIT_REACHED` | the identity has no accounts left (`max-accounts`) |
| `INVALID_REQUEST` | the website's question is not valid, not anchored, or not final yet; an unknown attribute |
| `CANNOT_PROVE` | the identity cannot truly answer it (e.g. younger than asked), or the question does not accept it |
| `CHAIN_ERROR` | the chain could not be reached (`node`), or refused or did not confirm a new account (`rejected`, `expired`, `timeout`, `cancelled`) |

## Tested

- `test/unit/9-wdk/wdk-identity.test.mjs`, 18 tests through the proposal's WDK, offline: registering, the providers,
  verification, export and import, recovery on a new phone (including a provider failing part way), the consent
  wording, a proof from an account checked with Concordium's own verifier, every error class and reason, disposal.
- The rest of `npm test` (offline) uses the same manager directly, step by step.

## Status

A proposal: it depends on the WDK forks
([wdk](https://github.com/gitrbtest/wdk/tree/feature/identity),
[wdk-wallet](https://github.com/gitrbtest/wdk-wallet/tree/feature/identity)): `@tetherto/wdk-wallet` as a
dependency, `@tetherto/wdk` for the tests. Until Tether publishes the identity interface, the module cannot be
installed from npm without them. If Tether accepts the WDK changes, the dependency lines move to Tether's published
versions; names and shapes may change with their review.
