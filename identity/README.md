# @concordium/wdk-identity-concordium

Concordium's identity module for WDK, next to the wallet module [`@concordium/wdk-wallet-concordium`](../README.md).

On Concordium, an account can only exist once a verified identity stands
behind it. This module lets a wallet obtain that identity from the wallet's
own seed, without the Concordium ID App:

- start identity verification with an identity provider and collect the issued identity,
- hand the identity to the wallet to keep its own way (exported as plain text: **not encrypted**, so the wallet keeps
  it in its secure storage, like the seed phrase),
- create Concordium accounts from the identity,
- get the identity and its accounts back from the seed phrase alone, e.g. on a new phone,
- prove facts such as "over 18" to a website without revealing the detail itself (and, for websites,
  check those proofs).

Accounts created this way are then used through `@concordium/wdk-wallet-concordium`
like any other account.

It is a WDK module: `IdentityManagerConcordium` extends the proposed `IdentityManager` and `IdentityProtocolConcordium`
extends the proposed `IdentityProtocol`, so a WDK app registers it next to the Concordium wallet and WDK gives it the seed:

```js
import WDK from '@tetherto/wdk';
import WalletManagerConcordium, { CONCORDIUM_TESTNET_CONFIG } from '@concordium/wdk-wallet-concordium';
import {
  IdentityManagerConcordium, IdentityProtocolConcordium, CONCORDIUM_TESTNET_IDENTITY_CONFIG,
} from '@concordium/wdk-identity-concordium';

const wdk = new WDK(seedPhrase)
  .registerWallet('concordium', WalletManagerConcordium, CONCORDIUM_TESTNET_CONFIG)
  .registerIdentity('concordium', IdentityManagerConcordium, { ...CONCORDIUM_TESTNET_IDENTITY_CONFIG, identityProviders, node })
  .registerIdentityProtocol('concordium', 'concordium-id', IdentityProtocolConcordium);

const identities = wdk.getIdentity('concordium');           // this module's IdentityManagerConcordium
```

> **The identity interface for WDK is a proposal.** `registerIdentity`, `registerIdentityProtocol` and the
> `IdentityManager` / `IdentityProtocol` base classes are not in Tether's WDK yet: they are proposed on forks of
> Tether's packages ([wdk](https://github.com/gitrbtest/wdk/tree/feature/identity),
> [wdk-wallet](https://github.com/gitrbtest/wdk-wallet/tree/feature/identity)), which this module depends on until
> Tether accepts them. See [Through WDK](#through-wdk-a-proposal).

The sections below use the identity manager directly (`new IdentityManagerConcordium(seedPhrase, config)`, the same
object `wdk.getIdentity('concordium')` gives), with the methods of the identity interface proposed for WDK and Concordium's own steps.

> **Status: in development.** The package is not published yet, and its API
> may change until the first release. Available today: listing identity
> providers, starting identity verification, collecting the issued identity,
> exporting it for the wallet to keep, creating accounts from it, recovering it from the
> seed, and proving facts to websites, with the websites' check (tested on testnet).

**New to this?** The [integration guide](../docs/integration-guide.md) takes a wallet developer through it step by
step, in the order a wallet meets each step, assuming no Concordium background. This README is the reference for each
part, and the [threat model](../docs/threat-model.md) says what the packages protect against and what is left to the
wallet.

**Contents:** [What you can build](#what-you-can-build) · [Install](#install) · [Requirements](#requirements) ·
[Networks and operations](#supported-networks-and-operations) · [WDK versions](#supported-wdk-versions) · [Fees](#fees) ·
[Configuration](#configuration) · [Identity providers](#identity-providers) ·
[Starting identity verification](#starting-identity-verification) ·
[Collecting the issued identity](#collecting-the-issued-identity) ·
[Keeping identities](#keeping-identities-export-and-import) · [Creating accounts](#creating-accounts) ·
[Recovery](#getting-the-identity-back-recovery) · [Proofs](#proving-facts-proofs) ·
[Company identities](#company-identities-business-id) · [Phones](#phones-plugging-in-faster-cryptography) ·
[Errors](#handling-errors) · [Callback listener](#optional-built-in-callback-listener-nodejs-desktop-apps) ·
[Through WDK](#through-wdk-a-proposal) · [Known limitations](#known-limitations) · [Bare](#bare) ·
[Support and security](#support-and-security) · [Development](#development)

## What you can build

Short stories of what a wallet, or a business working with wallets, can do with this package. Each one has
a demo you can run on testnet. (All names are made up; everything runs on Concordium's testnet.)

**Add Concordium to a multi-chain wallet, without sending users elsewhere.** A wallet built with Tether's
WDK already holds stablecoins on several chains. With this package, a new user who taps "Add Concordium"
chooses an identity provider, verifies once on the provider's page, and comes back to a verified identity
and a new Concordium account, inside the same wallet. No second app, no fee for the account; and a sponsor
can pay their first transaction fees, so they can move tokens before owning any CCD.
Try it: `npm run identity-walkthrough` (a step-by-step page in your browser; see [the identity walkthrough](examples/identity-walkthrough/)).
All the examples, grouped by how you run them (terminal, terminal and browser, web page, phone app): [examples/README.md](examples/README.md).

**A new phone, and nothing lost.** A user drops their phone in the sea. On the new one, they type their seed
phrase, and the wallet asks the identity providers for their identities and the chain for their accounts:
everything comes back, with no documents, no new verification and nothing else to remember.
Try it: `npm run example:recover-identity`.

**"Over 18?", without showing a date of birth.** A website selling age-restricted goods asks the wallet a
question, recorded on chain; its payment partner pays the fee (about 1.3 euro cents), so the shop holds no CCD
at all. The wallet shows the user what is asked, and answers from the identity itself with a proof that the date
of birth the provider signed is before the date asked: no account is needed, and none is named. The shop checks
the proof against the chain and lets them in. It never sees the date of birth, and the same answer cannot be used
twice. Try it: `npm run example:age-check` (both sides, the website and the wallet, in one run; spends one small
testnet fee per run; see [Proving facts](#proving-facts-proofs)).

**"This account is mine, and here is my name."** An exchange paying out a withdrawal asks the wallet to answer
from the account the money goes to: the proof names that account, and shows the name the exchange asked to see,
so it knows the account belongs to the person it knows. See [Proving facts](#proving-facts-proofs).

**A company opens an account with a bank, from its own wallet.** A fund wants to open an account with a bank
that only deals with EU-registered companies. Its wallet gets the company a Business ID once (the company verifies
with its LEI and documents at Global FinReg), and from then on answers the bank's question in seconds: "here is our
LEI and legal name, and we are registered in the EU", without sending a single document again.
Try it: `npm run example:company-questions` (the bank's question and the consent screen; see
[Company identities](#company-identities-business-id)).

More stories will follow as the package grows (tokens that only verified people may hold).

## Install

Not on npm yet. From a checkout of this repository:

```bash
npm install ./identity        # in your app; it brings in @tetherto/wdk-wallet from the proposal's fork (see below)
npm install github:gitrbtest/wdk#feature/identity   # @tetherto/wdk with registerIdentity, to use it through WDK
```

## Requirements

Node.js 18+, using ES modules, the same as `@concordium/wdk-wallet-concordium`.

The main entry uses no Node.js-only features (a test enforces this), so it is meant to run in browsers
and mobile runtimes too; so far it is tested on Node.js. The Node.js-only extra (the callback listener) comes
from a separate entry point, `@concordium/wdk-identity-concordium/node`. It does not run on Bare yet: see
[Bare](#bare).

## Supported networks and operations

| | |
|---|---|
| Chain | Concordium: testnet (tested live) and mainnet (presets and recorded data; not tested live) |
| Identity providers | every provider in the list the wallet passes in, for people and for companies (Business ID) |
| Operations | list providers; verify an identity (and resume after a restart); export and import it; create accounts from it; recover identities and accounts from the seed; prove facts from the identity or an account (Concordium's version 1 proofs); check proofs (`/verify`, the website's side) |

## Supported WDK versions

The identity interface this module implements (`IdentityManager`, `IdentityProtocol`, `registerIdentity`,
`registerIdentityProtocol`) is a proposal, not in Tether's published WDK yet. It is built on
`@tetherto/wdk-wallet` 1.0.0-beta.26 and `@tetherto/wdk` 1.0.0-beta.23 with the proposal's changes
([wdk-wallet fork](https://github.com/gitrbtest/wdk-wallet/tree/feature/identity),
[wdk fork](https://github.com/gitrbtest/wdk/tree/feature/identity)), which is what this module depends on and is
tested with. Once Tether publishes the interface, the dependency becomes a version range of Tether's release.

## Fees

Verifying an identity, keeping it, recovering it and creating accounts cost nothing (an account starts with no CCD).
Answering a website's question costs the wallet nothing. Asking one costs the website one transaction fee, about
EUR 0.013 (on testnet about 5 CCD), which a sponsor can pay ([Proving facts](#proving-facts-proofs)).

## Configuration

```js
import {
  CONCORDIUM_MAINNET_IDENTITY_CONFIG, // { useMainnetKeyDerivation: true }
  CONCORDIUM_TESTNET_IDENTITY_CONFIG, // { useMainnetKeyDerivation: false }
} from '@concordium/wdk-identity-concordium';

import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs'; // or ConcordiumGRPCWebClient

// The identity provider list: the package does not fetch it. Get it once, from wherever you like (today, the
// wallet-proxy), and pass it in:
const identityProviders = await (await fetch('https://wallet-proxy.testnet.concordium.com/v2/ip_info')).json();
// Your connection to a Concordium node: the package never opens one itself.
const node = new ConcordiumGRPCNodeClient('grpc.testnet.concordium.com', 20000, credentials.createSsl());

const config = { ...CONCORDIUM_TESTNET_IDENTITY_CONFIG, identityProviders, node };
```

| Field | Required | Meaning |
|---|---|---|
| `useMainnetKeyDerivation` | yes | Derive keys as on mainnet (`true`) or testnet (`false`). Same meaning as in `@concordium/wdk-wallet-concordium`: **use the same value for both packages**, so identities and accounts come from the same keys. It does not check which network the list or the node belongs to. |
| `identityProviders` | yes | The identity provider list, in the shape of the wallet-proxy's `/v2/ip_info` (below; `/v2` lists every provider, including the company (Business ID) ones, and `/v1/ip_info` leaves those out). The package never fetches it, so if the wallet-proxy is replaced, any source giving the same shape works. It is checked when the `IdentityManagerConcordium` is created: a list in the wrong shape is refused, naming the field. **Its keys are also checked against the chain** on first use (see below). To use a newer list, create a new object. |
| `node` | yes | Your connection to a Concordium node: any Concordium node client from `@concordium/web-sdk`, such as `ConcordiumGRPCNodeClient` (Node.js) or `ConcordiumGRPCWebClient` (browsers and phones), or the one your wallet already has. The package never opens a connection itself, so it runs wherever your client does. **Everything the package needs from the chain goes through it**: the network's cryptographic parameters (read once), the chain's record of the identity providers and anonymity revokers (read once, to check the list against), whether an account exists, and sending a new account. |

The presets hold only the key derivation choice; the wallet adds its provider list and its node. The package talks to
nothing else: the identity providers (verification and recovery pages) and your node. (A `walletProxyUrl`, used by
earlier versions, is refused with a message saying so.)

### The provider list's shape

One entry per provider; these are the fields the package reads (others are ignored):

```js
{
  ipInfo: {
    ipIdentity: 0,                                        // the provider's number on the network
    ipDescription: { name: 'Concordium testnet IP', … },
    ipVerifyKey: '…', ipCdiVerifyKey: '…',                // its public keys
  },
  arsInfos: { '1': { arIdentity: 1, arPublicKey: '…', … }, … },   // its anonymity revokers
  metadata: { issuanceStart: 'https://…', recoveryStart: 'https://…', display: '…' },   // optional: its addresses, display name
}
```

**Checked against the chain.** The chain keeps the official record of every registered identity provider and
anonymity revoker. The first time a `IdentityManagerConcordium` needs a provider, it reads that record from your node once
and compares each provider in the list: its two verify keys (`ipVerifyKey`, `ipCdiVerifyKey`) and its anonymity
revokers' public keys (`arPublicKey`). A provider that does not match, or is not registered on the chain, is refused
with `IdentityProviderError` ("… the identity provider list may be tampered with or out of date"): no request,
account or proof is built with it, `recoverAll` reports it in `problems`, and the other providers work as usual. So
a tampered or out-of-date list cannot make the package build anything for the wrong keys.

The chain records only the keys: the addresses where a person verifies (`issuanceStart`) and where a wallet asks for
an identity back (`recoveryStart`) are only in this list, so they cannot be checked this way. **Fetch the list from a
source you trust** (Concordium's wallet-proxy over HTTPS, or your own copy).

## Identity providers

```js
const providers = await identity.getProviders();   // identity: the IdentityManagerConcordium, from the list as above
// [ { id: '0', name: 'Concordium testnet IP', kind: 'person' },
//   { id: '3', name: 'Digital Trust Solutions TestNet', kind: 'person', description: '…', url: 'https://…' },
//   { id: '4', name: 'Global FinReg (Business ID)', kind: 'company', … }, … ]
```

`getProviders` lists the providers the user can verify with: each one checked against the chain first (as above),
and only those that publish a verification page. A provider's `id` is its number on the network, as text: an
identifier assigned per network, not a position in the list, and the same provider can have different numbers on
testnet and mainnet. Pass the id of the provider the user chooses to `startVerification`. `name` is the provider's
display name when it publishes one. `kind` says whether a provider issues identities of people (`'person'`) or of
companies (`'company'`: a Business ID provider; see [Company identities](#company-identities-business-id)), so a wallet
can offer "verify yourself" and "verify your company" apart.

## Starting identity verification

```js
import { IdentityManagerConcordium, CONCORDIUM_TESTNET_IDENTITY_CONFIG } from '@concordium/wdk-identity-concordium';

const identity = new IdentityManagerConcordium(seedPhrase, config);   // or wdk.getIdentity('concordium')

const { url, identity: reference } = await identity.startVerification({
  provider: '0',                                       // a provider id, from getProviders()
  returnUrl: 'https://wallet.example/identity/return', // where the provider sends the browser back
});
// reference: { providerIndex: 0, identityIndex: 0 }: the identity being issued, for the next step

// Open url in a browser or web view. The user verifies with the provider, which then sends the browser to returnUrl.
```

- **The seed** is the wallet's BIP-39 seed phrase or its 64-byte seed: the same
  seed the wallet package uses. The manager keeps its own copy;
  `dispose()` zeroes it, after which every call throws `DisposalError`.
- **The identity number** (`identityIndex`) numbers the wallet's identities with a provider. By default
  `startVerification` takes the next free one (`nextIdentityIndex`), so identities are numbered 0, 1, 2 … without
  gaps and can be found again from the seed; pass `identityIndex` to choose it. It selects which keys are derived
  from the seed and is never sent to the provider. Keep the reference until the identity is collected.
- **`returnUrl`** is any absolute URL, including an app's own scheme. It is
  passed to the provider exactly as given, so it can match an address
  registered with the provider. There is no default.
- **Nothing is sent to the provider** until the wallet opens `url`.
  Building the request only reads public data: the provider list you passed in
  and the network's cryptographic parameters (from your node); the request
  itself is computed locally. Nothing is written to the blockchain.
- A provider that is not published, or publishes no issuance address, raises
  `IdentityProviderError` before any cryptographic work is done.

## Collecting the issued identity

When verification ends, the provider sends the browser to `returnUrl` with
its reply after `#`: on success a `code_uri` where the identity can be
collected, otherwise an error. Pass the reference and the **full address** the browser arrived at, including
everything after `#`:

```js
// e.g. 'https://wallet.example/identity/return#code_uri=https%3A%2F%2Fid-service…'
const summary = await identity.completeVerification(reference, callbackUrl);
// { identity: { providerIndex: 0, identityIndex: 0 }, provider: '0',
//   createdAt: 2026-10-01T00:00:00.000Z, validTo: 2027-10-31T23:59:59.999Z, maxAccounts: 200 }

identity.dispose(); // zero the seed and the collected identity when no longer needed
```

`completeVerification` reads the reply, then polls the provider until the identity
is issued or refused (by default every 3 seconds, for up to 15 minutes). It
checks that the issued identity belongs to this seed, provider and identity
number, and that it is genuine (see below), and keeps it inside the manager for the steps that follow. Only a summary
(the proposed `IdentitySummary`, plus `maxAccounts`), with no personal data, is returned. Every method that returns an
identity gives this same summary.

**Only genuine identities are held.** Wherever an identity comes in (collected after verifying, recovered from the provider, imported from the wallet's copy), the package checks, before holding it, that it belongs to this seed phrase and that its provider's signature fits it exactly as it is. Concordium's SDK has no function for that signature alone, so the package builds a tiny proof from the identity locally, stating nothing and sent nowhere, and checks it with Concordium's own verifier against the provider's keys (which are checked against the chain). A forged identity, or one with any detail changed, is refused (`concordiumReason` `not-genuine`) and never held. It takes about a second each time.

Browsers never send the part after `#` to a server, so read the
address where the browser arrives: an app's own scheme, a script on the
return page (`location.href`), or, in a desktop app, the optional
built-in listener below.

**Resuming after a restart.** Verification can take a while, and the app may be
closed while it waits. The provider sends its reply only once, in the address the
browser arrives at. So keep the reply, with the reference, as soon as it arrives; after a restart, a new manager
from the same seed carries on with them:

```js
// When the browser comes back: keep what is needed to carry on (no network call)
await appStorage.set('pendingIdentity', { reference, reply: callbackUrl });

// After a restart: a new manager from the same seed
const pending = await appStorage.get('pendingIdentity');
const resumed = new IdentityManagerConcordium(seedPhrase, config);
const summary = await resumed.completeVerification(pending.reference, pending.reply);
```

(`appStorage` stands for wherever the app keeps its own small settings.) Without this,
an app closed during the wait loses the reply, and the user has to verify again.
Keep the saved reply private, like the identity: whoever has its `code_uri` can read
the person's details from the provider. Delete it once the identity is collected.

Try it: `npm run example:resume-after-restart` (verify, save the reply, stop), then
`npm run example:resume-after-restart -- resume` (a fresh start collects the identity).

Options for `completeVerification` (its third argument):

| Option | Default | Meaning |
|---|---|---|
| `timeoutMs` | 900000 (15 minutes) | stop waiting after this long |
| `intervalMs` | 3000 | time between polls |
| `signal` | none | an `AbortSignal` to cancel the wait |

**Errors.** When no identity results, an `IdentityIssuanceError` is thrown (the proposed `IdentityError`: its `reason` is
WDK's, `PROVIDER_ERROR` or `VERIFICATION_REJECTED`). Its `concordiumReason` says more precisely why, and its
`message` includes the provider's own words:

| `concordiumReason` | When | What the wallet can do |
|---|---|---|
| `'provider-error'` | the provider sent the browser back with an error (`detail`, and `code` if given), or could not be asked after repeated tries | show the message; start a new verification |
| `'rejected'` | the provider did not issue the identity (`detail`) | show the message; start a new verification |
| `'timeout'` | not issued within `timeoutMs`; the provider may still be verifying | call `completeVerification` again later with the same reference and reply |
| `'cancelled'` | the `signal` was aborted | call `completeVerification` again later with the same reference and reply |
| `'not-genuine'` | the identity collected is not as its provider issued it (its signature does not fit); never held | should not happen: report it; start a new verification |
| `'not-yours'` | the identity issued does not belong to this seed and reference; never held | check the reference matches the reply |

A rejected or refused verification is finished: a new one may use the same
identity number. Brief network failures while polling are retried;
repeated ones are reported.

## Keeping identities: export and import

The package stores nothing. The wallet keeps the identity **its own way**: `exportIdentity` gives the identity as
text, and `importIdentity` takes it back.

> **The exported identity is NOT encrypted.** It is plain JSON text holding the person's verified details: name, date
> of birth, nationality, ID document number and the other details the provider checked. Anyone who has the text can
> read them. **Keep it like any other secret: in the same secure storage as the seed phrase** (a phone's Keychain or
> Keystore, an encrypted database, a key vault). Never log it, send it to analytics or crash reports, or keep it in
> plain files or unencrypted backups.

```js
import { IdentityManagerConcordium, CONCORDIUM_TESTNET_IDENTITY_CONFIG } from '@concordium/wdk-identity-concordium';

const identity = new IdentityManagerConcordium(seedPhrase, config);
await identity.completeVerification(reference, callbackUrl);                   // collect, as above

const exported = await identity.exportIdentity({ providerIndex: 0, identityIndex: 2 }); // plain text: NOT encrypted
await mySecureStorage.set('concordium-identity', exported);       // where the wallet keeps its seed phrase

// Later, e.g. after an app restart, in a new object with the same seed:
const summary = await identity.importIdentity(await mySecureStorage.get('concordium-identity'));
```

- **It holds no keys.** Every key comes from the seed phrase, so the text alone cannot create accounts or answer
  questions; but its details can be read by anyone who has it.
- **`importIdentity` checks the identity is this wallet's** before holding it: it must carry the public key this seed
  phrase gives for that provider and identity number (one call to the node for the network's parameters, as when the
  identity was collected), **and that it is genuine**: its provider's signature must fit it, so a changed detail or a
  forged identity is refused (`not-genuine`). About a second.
- **Exported and held are separate.** `exportIdentity` exports the identity this object holds (collected, recovered or
  imported); `importIdentity` holds an exported one again, ready for the next steps. Deleting the wallet's copy is
  the wallet's own business; `dispose()` zeroes everything this object holds.
- **A server with many users** keeps each user's text in that user's own record, protected like the seed phrases
  (encrypted at rest, access-controlled). Another user's seed phrase cannot use it, and deleting the record (and the
  seed phrase) erases the identity from the server. Try it: `npm run example:server-keeps-identities` (read-only on
  testnet).

`importIdentity` refuses text it cannot use with `IdentityStorageError` (the proposed `reason`: `IDENTITY_NOT_FOUND`):

| `concordiumReason` | Meaning |
|---|---|
| `unreadable` | not an exported identity; for another network; damaged; an unknown format version |
| `not-yours` | an identity that does not belong to this wallet's seed phrase |
| `not-genuine` | its provider's signature does not fit it: changed since it was issued, or forged |

### The format

The exact format (its fields, how ownership is checked, a test vector) is in
[`docs/storage-format.md`](docs/storage-format.md).

## Creating accounts

Once an identity is held (collected, recovered or imported), `createAccount` creates an account on
chain from it, with no ID App. It returns once the account is final, so the address always exists.

```js
import { IdentityManagerConcordium, AccountCreationError, CONCORDIUM_TESTNET_IDENTITY_CONFIG } from '@concordium/wdk-identity-concordium';
import WalletManagerConcordium, { CONCORDIUM_TESTNET_CONFIG } from '@concordium/wdk-wallet-concordium';

const identity = new IdentityManagerConcordium(seedPhrase, config);
await identity.importIdentity(exported);   // the wallet's kept copy, or collected just now

const { address, path, created } = await identity.createAccount({ providerIndex: 0, identityIndex: 0 });
// the next free account (or { index: 3 } to say which); address: the new account; path: e.g. '0/0/0';
// created: false if it already existed

// Use it like any other account, through the wallet package:
const wallet = new WalletManagerConcordium(seedPhrase, CONCORDIUM_TESTNET_CONFIG);
const account = await wallet.getAccountByPath(path);
```

- **Several accounts per identity:** account numbers 0, 1, 2…, below the identity's `maxAccounts` (200 on
  testnet). Without `index`, `createAccount` takes the next free one (as `nextCredNumber` gives it: one after the
  highest the identity has on chain); `findAccounts` lists the existing ones. They are the same numbers as the wallet package's paths
  (`provider/identity/credNumber`), and `path` in the result is exactly what `getAccountByPath` takes.
- **Nothing about the person is revealed** on the account by default. To show attributes publicly, name
  them: `revealAttributes: ['countryOfResidence']`. Revealed values are public on chain.
- **Already exists:** if the account number asked for (`index`) is already on chain (for example, created before an app
  restart), that account is returned with `created: false` and nothing is sent. So calling again **with the same
  `index`** after a timeout or a crash is safe. Without `index`, each call takes the next free number, so a second call
  creates another account once the first one is on chain.
- **No fee:** creating an account is free on Concordium; the new account starts with a balance of 0.

A runnable example on testnet, using an identity exported by `npm run example:verify-identity`:
`npm run example:create-account` (`examples/terminal/create-account.mjs`; `IDENTITY_INDEX` and `CRED_NUMBER` choose the
identity and the account). It prints the address, the `path`, and a link to the account on CCDScan,
Concordium's testnet explorer.

The whole story with the wallet package, on testnet: `npm run example:wdk-end-to-end`
(`examples/terminal/wdk-end-to-end.mjs`). It creates an account from the exported identity, hands it to
`@concordium/wdk-wallet-concordium` with `getAccountByPath(path)`, receives CCD, a protocol-level token (TN) and a
CIS-2 token from a funding account, sends some of each back with the fee quoted first, and has a second new
account, holding no CCD, send a token to the first, its fee paid by a sponsor (three roles: sender,
recipient, sponsor). It needs a funded testnet account of your
own (see the file's header) and the wallet package installed in the repository root (`npm ci` there too).

What is sent is the account's *credential*: its public key, the identity provider's number, the identity's
dates, commitments to the attributes and zero-knowledge proofs that a verified identity stands behind it.
The identity itself and the person's details are not sent. It goes to the chain through your node connection
(`config.node`), and the package follows it there until it is final.

### When it fails

`AccountCreationError` with a `concordiumReason` (the proposed `reason`: `IDENTITY_EXPIRED`, `ACCOUNT_LIMIT_REACHED`,
`INVALID_REQUEST` for an unknown attribute, otherwise `CHAIN_ERROR`):

| `concordiumReason` | Meaning | Sent? |
|---|---|---|
| `identity-expired` | the identity's `validTo` month has passed: the user verifies again for a new identity | no |
| `max-accounts` | `credNumber` is not below the identity's `maxAccounts` | no |
| `unknown-attribute` | an attribute to reveal is not one the identity holds (`detail` names it) | no |
| `rejected` | the node refused the credential (nothing sent), or it was finalized without creating the account (`detail` says) | refused: no; finalized: yes |
| `expired` | the credential was not included on chain before its expiry time | yes |
| `timeout` | still not final after `timeoutMs` (default 5 minutes); it may still be created: call again with the same `index` | yes |
| `cancelled` | the wait was cancelled through `signal`; if already sent, it may still be created | maybe |
| `outcome-unknown` | the credential was sent, or sending it failed without the node refusing it (so it may have arrived), and then the node could not be asked, or answered unexpectedly (`detail` has what it said) | maybe |
| `node` | the node could not be asked before anything was sent, e.g. whether the account exists (`detail`) | no |

`address` and `transactionHash` (known before the credential is sent) are on the error. For `timeout`,
`cancelled` and `outcome-unknown`, calling `createAccount` again with the same `index` is the way to find out: it returns
the account if it was created, and otherwise tries again. If no `index` was given, first look for the error's `address`
with `findAccounts`: calling again without one would create another account if the first was created.

### Keys

The account's keys come from the wallet's seed, as for the identity request; the seed itself is never handed
to Concordium's SDK. The SDK takes the derived keys as hex text, which JavaScript cannot wipe; the signing
key is held as bytes and zeroed straight after use, and short-lived text copies of the other keys exist until
garbage collection, as noted in the [storage threat model](docs/storage-format.md#threat-model).

## Getting the identity back (recovery)

The seed phrase is the user's backup. The wallet's exported copy of the identity is the everyday one, imported on
every app start; recovery is for when that copy is gone, for example on a new phone or after the app was reinstalled.
From the seed alone, the wallet asks the identity provider for the identity it issued, and the chain for the
identity's accounts. The user verifies nothing again. (The proposed `recover()` gives every identity with its accounts in one
call, and refuses, `PROVIDER_ERROR`, rather than give a shorter list when a provider could not be asked part way.)

How it works, briefly: the seed gives the same keys every time, so the wallet can rebuild the request for
"identity N with provider P" and prove it holds that identity's key, without sending the key. The provider
answers with the identity it issued for that key (or "none"), and the package checks it really belongs to
this seed before keeping it. Account addresses also come from the seed (account 0, 1, 2 …), so the wallet
works each one out and asks the chain whether it exists. Recovery only reads: it sends no transaction and
costs nothing.

### Everything at once: `recoverAll`

What a wallet calls on a new device:

```js
const identity = new IdentityManagerConcordium(seedPhrase, config);
const wallet = new WalletManagerConcordium(seedPhrase, CONCORDIUM_TESTNET_CONFIG);   // the same seed

const { identities, problems } = await identity.recoverAll();
for (const { providerIndex, identityIndex, summary, accounts } of identities) {
  const exported = await identity.exportIdentity({ providerIndex, identityIndex }); // keep it in secure storage
  for (const { path } of accounts ?? []) {
    const account = await wallet.getAccountByPath(path);           // @concordium/wdk-wallet-concordium
  }
}
```

For each identity provider that publishes a recovery address, it asks for identity 0, 1, 2 … until three
numbers in a row have none, and finds each identity's accounts. Every identity found is held, exactly as
after verifying: keep it with `exportIdentity`, and, only if the user later wants another account,
`createAccount` can make one. The accounts it already has are in `accounts`.

- **`identities`**: each with its `summary` (dates, `maxAccounts`) and `accounts` (`credNumber`, `address`,
  `path`). `accounts` is `null` if the identity came back but its accounts could not be looked up just now:
  call `findAccounts` later.
- **`problems`**: anything that could not be done, as `{ providerIndex, identityIndex, error }`. A provider
  that is down is noted here and the others are still asked, so one failure never loses the rest.
  (`identityIndex` is `null` when the provider itself could not be used.)
- **Expired identities come back too.** Check `summary.validTo`: `createAccount` refuses an expired identity
  (`identity-expired`), and the user verifies again for a new one.
- Options: `providerIndexes` (only these providers), `identityGap` and `accountGap` (how many missing numbers
  in a row end the search; default 3 each), and `signal` (cancel).

### One identity, or its accounts: `recoverIdentity`, `findAccounts`

```js
const summary = await identity.recoverIdentity({ providerIndex: 0, identityIndex: 0 });   // (identity, { signal })
// → the identity's summary (as above), held; or null if the provider has none

const accounts = await identity.findAccounts({ providerIndex: 0, identityIndex: 0 });   // (identity, { gap, signal })
// → [{ credNumber: 0, address: '4qXq…', path: '0/0/0' }, …]   (options: gap, signal)
```

`findAccounts` does not need the identity itself (addresses come from the seed and the provider's public
details), so it also works before or without recovering the identity. When the identity is held, it never
looks beyond the identity's `maxAccounts`.

### Number identities 0, 1, 2 …

`startVerification` and `createAccount` take the next free number when none is given, with these two helpers
(also there to call yourself): `nextIdentityIndex(provider)` (one after the highest identity this seed has with the provider,
found by asking its recovery address as `recoverAll` does) and `nextCredNumber(identity)`
(one after the highest account the identity has on chain).

Recovery finds identities by counting, so give each provider's identities the numbers 0, 1, 2 … in order,
and accounts 0, 1, 2 … under each identity (the two helpers do exactly that). A wallet that does so gets everything back with `recoverAll`
alone. An identity given a number far from the others (for example a random one, as the identity walkthrough does
on its shared test phrase) is not found by counting; `recoverIdentity` with its number still gets it back.
If your app leaves bigger gaps (an identity started but never finished, accounts skipped), raise
`identityGap` or `accountGap`. Keep your own list of the numbers you use.

Numbers must be within Concordium's ranges: provider and identity numbers up to 2147483647, account numbers up to
255 (an identity allows fewer: its `maxAccounts`). Bigger numbers are refused with a clear error; Concordium's SDK
would otherwise silently reduce some of them to another identity's or account's keys.

### When it fails

`IdentityRecoveryError` with a `concordiumReason` (the proposed `reason`: `PROVIDER_ERROR`, `CHAIN_ERROR` for `node`,
`IDENTITY_NOT_FOUND` for `not-yours`). "Not found" is not an error: `recoverIdentity` returns `null`.

| `concordiumReason` | Meaning | What a wallet does |
|---|---|---|
| `provider-error` | the provider answered with an error, or with something that is not an identity (`status`, `detail`) | show it; try again later |
| `network` | the provider could not be reached (after three tries) | check the connection; try again |
| `node` | finding accounts: the node could not be asked (`detail`) | try `findAccounts` again later |
| `not-yours` | the provider returned an identity that does not belong to this seed; it is never kept | should not happen: report it |
| `not-genuine` | the provider returned an identity its signature does not fit; it is never kept (`recoverAll` notes it in `problems` and carries on) | should not happen: report it |
| `cancelled` | cancelled through `signal` | nothing |

`IdentityProviderError` if the provider is not published, or publishes no recovery address.

### Try it

`npm run example:recover-identity` (`examples/terminal/recover-identity.mjs`), read-only on testnet: a "new phone"
with only the public test phrase recovers its identities with `recoverAll`, saves them, finds their
accounts and reads their balances through the wallet package. Because that phrase is public and shared,
it may also find identities other people made with it (one is shown as expired).

## Proving facts (proofs)

A website can ask the wallet to prove a fact about the user, such as "over 18", "lives in the EU" or "not a
US resident", and the wallet answers **without revealing the detail itself**: the website learns "over 18",
not the date of birth. Only details the website explicitly asks to see (for example the nationality) are
shown.

The package uses Concordium's version 1 proofs (its `VerificationRequestV1` and `VerifiablePresentationV1`
formats). How they work, briefly:

1. **The website records its question on chain first**: a small `registerData` transaction holding a fingerprint
   (hash) of the question, called the **anchor**. It says, publicly and for good: "this website asked this
   question, at this time".
2. **The wallet answers** with a proof (a "verifiable presentation") tied to the anchor's block, so it answers
   that one question only. The question says where the answer may come from:
   - **from the identity itself**: no account is needed, and none is named, so the website learns "someone with
     an identity from provider 0 is over 18", not which account;
   - **from an account** made from the identity: the website also learns which account answered, for example to
     know that the account a withdrawal goes to belongs to the person who proved it;
   - or **either**, as the wallet chooses.
3. **The website checks the proof** against the chain: the provider's public keys (from the identity), or the
   account's sealed details (from an account). The identity itself never leaves the wallet.

When an account is created, the identity's details are pinned to it on chain, sealed ("commitments"): fixed, but
unreadable without a secret only the wallet's seed can work out. An answer from an account is a proof about what
is inside those seals; an answer from the identity is a proof about the identity the provider signed.

```
WEBSITE (its server)                               CHAIN                  WALLET (the user's device)
requestFor ── records the question ──────────────► the anchor (a fee)
  keeps the question; sends it ────────────────────────────────────────► describeProofRequest, describeProofContext
                                                                          (the consent screen)
                                                                          accountsThatCanAnswer (from an account)
                                                   anchor on chain, ◄──── prove (from the identity, or an account)
                                                   final, this one?
checkPresentation ◄── the answer ────────────────────────────────────────
  ├─ for this question? (context, statements, providers, where from, network)
  ├─ the anchor on chain and final; the answer tied to its block
  ├─ the chain's public data; the identity still valid? does the maths hold?
  ▼
{ ok, reasons, revealed, credentials, auditRecord }
```

**The cost, and who pays.** Each question costs one transaction fee, about **EUR 0.013** (fees are set in euros;
on 7 Nov 2026 about 5 CCD on testnet). The website needs an account to send the anchor (a company gets one with
a Concordium Business ID). With a **sponsor**, another account pays the fee and signs too, so the website's own
account can hold **no CCD at all**: for example a payment partner paying for its shops' questions. Answering
costs the wallet nothing.

### The wallet's side

```js
// The question, as it arrives: Concordium's VerificationRequestV1 as JSON (an object or text), or { paramsJson }.
const asks = describeProofRequest(question);
// → [{ providers: [0, 1, 2], network: 'testnet', answerFrom: 'identity', asks: [{ kind: 'range', attribute: 'dob',
//      text: 'prove you were born before 8 Nov 2008 (at least 18 years old), without showing your date of birth' }] }]
const asking = describeProofContext(question);
// → { network: 'testnet', website: 'age-check.example', purpose: 'age check', connection: '…', anchor: 'c921…' }

// answerFrom 'identity' (or 'identity or account'): the identity answers, no account named
const answer = await identity.prove({ providerIndex: 0, identityIndex: 1 }, question);

// answerFrom 'account' (or 'identity or account'): one of the identity's accounts answers
const accounts = await identity.accountsThatCanAnswer({ providerIndex: 0, identityIndex: 1 }, question);
// → [{ credNumber: 0, address: '46aP…', path: '0/1/0' }]   (empty if no account can truly answer)
const fromAccount = await identity.prove({ providerIndex: 0, identityIndex: 1 }, question, { credNumber: accounts[0].credNumber });
// through WDK, for an account: (await wdk.getAccountByPath('concordium', path)).getIdentityProtocol('concordium-id').prove(question)

// → the answer to send back: JSON.stringify(answer)
```

- **Show both descriptions before answering.** `describeProofRequest` reads and checks the question (no network,
  no secrets) and says, in plain English, what will be proven and what will be shown, and where the answer may come
  from. `describeProofContext` gives who is asking, as the website wrote it into its question. The anchor makes it
  unchangeable, but the website chose it: **compare `website` with the site the wallet is actually connected to**
  before showing it as fact.
- **The wallet never makes a false answer.** `prove` refuses before building anything, or asking the node, if the
  identity has expired, if its provider is not accepted, if its details do not satisfy the question, or if the
  answer would come from where the question does not allow it (`account-only`: pass a `credNumber`;
  `identity-only`: leave it out). `accountsThatCanAnswer` returns no accounts in those cases, so an app can offer
  only accounts that can answer.
- **It checks the anchor** through the wallet's node (`config.node`): not on chain or not final yet
  (`anchor-not-found`; just after the website sent it, try again in a few seconds), or not this question
  (`anchor-mismatch`: do not answer).
- The identity must be held (verified, imported, or recovered). To answer from an account, the account must exist
  on chain: the website checks the answer against it.
- If the question asks the wallet to fill something in besides the anchor's block (rare), pass it as `context`,
  e.g. `{ ResourceID: 'shop.example' }`, the site the wallet is connected to.

### The website's side: `@concordium/wdk-identity-concordium/verify`

A separate entry point, for servers (Node.js): asking and checking need a connection to a Concordium node, and
asking needs an account to send the anchor from.

```js
import { requestFor, checkPresentation, connectToNode } from '@concordium/wdk-identity-concordium/verify';
import { buildBasicAccountSigner } from '@concordium/web-sdk';

const node = connectToNode('testnet');   // Concordium's public node; or 'mainnet', or your node's address

// 1. Ask: build the question and record it on chain (waits until the anchor is final). Keep the question.
const question = await requestFor(
  { network: 'testnet', website: 'age-check.example', purpose: 'age check', providers: [0, 1, 2], adult: true },
  {
    node,
    sender: shopAddress, signer: buildBasicAccountSigner(shopKey),                       // the website's account
    sponsor: { address: partnerAddress, signer: buildBasicAccountSigner(partnerKey) },   // optional: pays the fee
  },
);
// what to ask: adult, minAge, residentIn, notResidentIn, nationalityIn, nationalityNotIn, documentValid, reveal;
// for a company (Business ID): registeredIn, notRegisteredIn, and reveal of lei, legalName, legalCountry,
// businessNumber, registrationAuth
// where the answer may come from: answerFrom: 'identity' (default), 'account' or 'either'
// who asks: website (required), purpose, connection (your id for this conversation; default: a random one)

// 2. Check the answer.
const result = await checkPresentation(answer, question, { node, network: 'testnet' });
// → { ok: true, revealed: {}, credentials: [{ from: 'identity', issuer: 0, revealed: {} }], auditRecord: {…}, reasons: [] }
//   from an account: credentials: [{ from: 'account', issuer: 0, account: '46aP…', revealed: {} }]
// or { ok: false, reasons: [{ reason: 'not-active', message: 'The identity behind part 1 of the answer is expired.' }] }
```

`checkPresentation` accepts the answer as an object, as JSON text, or as `{ verifiablePresentationJson }`. It
accepts an answer only if all of these hold:

1. it answers **this** question: the same nonce, website and purpose, and exactly the statements asked (so an
   answer to an easier question, such as "over 5" for "over 18", is refused even though its maths holds), from
   where the question allows (the identity, or an account);
2. the identity comes from a provider the question accepts, on the website's network (for an account, the
   provider is read from the chain);
3. the question's anchor is on chain, final, and records this question, and the answer is tied to its block;
4. the identity is **still valid** (not expired, and not before its start date);
5. the proof holds against the chain's public data (Concordium's own verifier).

A refused answer is a normal outcome: `ok: false` with the `reasons`. It throws (`ProofError`, `concordiumReason`
`node`) only when the node cannot be asked, so a website can tell "try again" from "not accepted".

It does these checks itself, with Concordium's lower-level functions, rather than calling the SDK's all-in-one
`VerificationAuditRecordV1.createChecked`: in SDK 12.0.2 that function does not wait for its own context
comparison, so an answer to another question with the same statements is accepted.

### The website's own job

- **Accept one answer per question.** Keep each open question on your server, keyed by its anchor
  (`transactionRef`), with an expiry (a few minutes is typical; a database or Redis, which removes expired keys by
  itself, both work). When an answer arrives, take the question out and check the answer against it. A second
  answer to the same question then finds nothing and is refused. Without this, a copied answer could be used
  again: its maths still holds.
- **Keep the audit record, not more than you need**, if you must show later that the check was done
  (`result.auditRecord`: the question and the answer). Revealed details (a nationality, a name) are personal data:
  keep only what you need.
- **Ask a fresh question each time.** `requestFor` builds each one with a fresh random nonce, so an answer to one
  question never passes for another.
- **Work dates out on the day.** "Over 18" means "born before this date, 18 years ago". `requestFor` counts
  it from today each time; a date written once into code quietly turns "over 18" into "over 19" a year
  later.
- **Refuse identities that are not valid (Active).** An expired identity's proof still adds up
  mathematically; only its status on chain shows it has expired. `checkPresentation` refuses it; a website
  that checks proofs some other way must check the status itself.
- **Keep the paying account funded.** A question cannot be asked without its fee (`anchor-failed`).
- The anchor is public: it shows that your account asked a question, and when, but not what or of whom (only a
  fingerprint of the question is on chain).

### When it fails

`ProofError` with a `concordiumReason` (the proposed `reason`: `INVALID_REQUEST`, `IDENTITY_NOT_FOUND`, `IDENTITY_EXPIRED`,
`CHAIN_ERROR` or `CANNOT_PROVE`), thrown when a question cannot be asked or read, an answer cannot be made, or a
check cannot be done:

| `concordiumReason` | Meaning | What to do |
|---|---|---|
| `invalid-request` | the question is not one the package understands (the message says what is wrong; an older version 0 request is refused, saying so) | the website fixes its question |
| `unknown-attribute` | the question names a detail an identity does not have | the website fixes its question |
| `not-held` | wallet: no identity held for that provider and number | verify, load or recover it first |
| `identity-expired` | wallet: the identity has expired; websites refuse its answers | the user verifies again for a new identity |
| `provider-not-accepted` | wallet: the website does not accept identities from this provider | answer with another identity, or decline |
| `cannot-prove` | wallet: the identity's details do not satisfy the question (e.g. under the age asked); nothing was made | tell the user; decline |
| `account-only` | wallet: the question accepts answers from an account only, not from the identity | answer from one of its accounts (`credNumber`; `accountsThatCanAnswer` lists them) |
| `identity-only` | wallet: the question accepts answers from the identity only, not from an account | answer without a `credNumber` |
| `anchor-not-found` | wallet: the question's anchor is not on chain, or not final yet (`detail`: `absent`, `received`, `committed`) | just after the website sent it: try again in a few seconds; `absent`: decline |
| `anchor-mismatch` | wallet: the anchor does not record this question (it was changed after it was recorded) | do not answer |
| `node` | the Concordium node could not be asked (`detail`): asking, answering, or checking; for `requestFor`, before the anchor was sent (nothing sent) | try again |
| `anchor-failed` | website: recording the question failed: the node refused the anchor (nothing sent), or it was rejected on chain (e.g. not enough CCD for the fee; `detail`; `transactionHash` names it, and its fee was paid) | fund the account that pays, or fix the keys; ask again |
| `outcome-unknown` | website: the anchor was sent, or sending it failed without the node refusing it (so it may have arrived), and it was not seen final within `timeoutMs` (if the node's wait drops out, `requestFor` keeps asking for its status until then); `transactionHash` names it, and its fee may be paid | look it up (`getBlockItemStatus`) before asking again |

Reasons `checkPresentation` returns for a refused answer (in `result.reasons`, each with a plain `message`):
`unreadable`, `context-mismatch`, `statements-mismatch`, `not-an-identity`, `wrong-network`, `source-not-accepted`,
`provider-not-accepted`, `anchor-not-found`, `anchor-mismatch`, `block-mismatch`, `not-on-chain`,
`credential-mismatch`, `not-active`, `proof-invalid`.

### Try it

`npm run example:age-check` (`examples/terminal/age-check.mjs`) on testnet: both sides in one run. A shop whose
account has never held CCD asks "over 18?", and its sponsor pays the fee (**each run spends one anchor fee**, about
5 testnet CCD, from the sample's sponsor account); a "new phone" with only the public test phrase recovers its
identities, skips the expired one, and answers from the other identity, with no account; the shop checks the
answer and keeps the audit record, then refuses the same answer sent a second time.

### Limits, for now

- Proofs about Concordium identities only, not about Web3 ID credentials issued by smart contracts.
- Version 1 questions only. An older version 0 request (a `challenge` and `credentialStatements`, as some existing
  apps and WalletConnect's `request_verifiable_presentation` send) is refused with `invalid-request`, saying so.
- Tested on testnet.

## Company identities (Business ID)

A company can have a Concordium identity of its own, a **Business ID**: it holds the company's Legal Entity
Identifier (LEI), legal name, country of registration, business number and registration authority, checked by an
identity provider from the company's documents and the ID of the person signing for it. With it, the company's
wallet creates accounts for the company and proves facts about it, as a person's wallet does for a person: for
example to a bank, "here is our LEI, and we are registered in the EU".

Business IDs are issued by **Global FinReg** (testnet provider 4, mainnet provider 3). A company identity is made,
kept, recovered and used with **exactly the same calls** as a person's; only the provider differs.

**1. Pass the full provider list.** The wallet-proxy's `/v2/ip_info` lists every provider, including the company
ones; `/v1/ip_info` leaves the company ones out.

```js
const identityProviders = await (await fetch('https://wallet-proxy.testnet.concordium.com/v2/ip_info')).json();
const identity = new IdentityManagerConcordium(seedPhrase, { ...CONCORDIUM_TESTNET_IDENTITY_CONFIG, identityProviders, node });
const companies = (await identity.getProviders()).filter((p) => p.kind === 'company');
// → [{ id: '4', name: 'Global FinReg (Business ID)', kind: 'company', … }]
```

Concordium documents no field that marks a Business ID provider, so the package infers `kind` from what the provider
publishes: its display name mentions "Business ID", or its issuance address ends with `/company`
(`src/providers/provider-kind.js`, one function, with its sources).

**2. Verify the company**, as for a person ([Starting identity verification](#starting-identity-verification)):

```js
const { url, identity: reference } = await identity.startVerification({ provider: '4', returnUrl });
// → Global FinReg's company verification page: the company signs in or registers, and gives its LEI, its company
//   documents and the ID of the person signing for it. Then, as for a person: completeVerification,
//   exportIdentity, createAccount.
```

**3. Ask a company to prove facts about itself**, with the same functions as for a person
([Proving facts](#proving-facts-proofs)), naming the Business ID providers:

```js
const question = await requestFor(
  { network: 'testnet', website: 'bank.example', purpose: 'company onboarding', providers: [4], reveal: ['lei', 'legalName'], registeredIn: ['DK', 'SE', 'DE'] },
  { node, sender: bankAddress, signer: bankSigner },
);
describeProofRequest(question)[0].asks.map((a) => a.text);
// → [ 'prove the company is registered in one of: DK, SE, DE (without showing which)',
//     "show the company's legal entity identifier (LEI)", "show the company's legal name" ]
```

| Option (`requestFor`) | Asks |
| --- | --- |
| `reveal: ['lei', 'legalName', 'legalCountry', 'businessNumber', 'registrationAuth']` | to show these company details |
| `registeredIn: [countries]` | to prove the country of registration is one of these, without showing it |
| `notRegisteredIn: [countries]` | to prove it is none of these |

The consent wording says "the company's …" for company details, and "your …" for a person's. A person's identity
asked a company question refuses it before building anything: `provider-not-accepted` if the question accepts only
Business ID providers, or `cannot-prove` ("The identity has no legal entity identifier (LEI) …").

**What can be tested, and what needs a real company.** Global FinReg has no test mode: its page asks the company to
sign in or register, and completing a Business ID needs a real company with an LEI and its documents. So the package
is tested live up to Global FinReg's company verification page (which accepts its requests on testnet and mainnet),
and for the questions a company is asked and how they read. Collecting, keeping, creating accounts and answering use
the same code as for a person's identity, which is tested live on testnet. Please do not register a made-up company
with Global FinReg: it is its real onboarding service, also on testnet.

**Try it:** [`examples/company-identity/`](examples/company-identity/): `npm run example:company-providers`,
`npm run example:company-verify` (`CHECK_ONLY=1` stops once the company page has opened) and
`npm run example:company-questions`. All read-only on testnet.

## Phones: plugging in faster cryptography

A few steps need Concordium's cryptography: working out keys from the seed, building an identity or recovery
request, building an account's credential, making a proof, and checking an identity's provider signature. By
default the package uses Concordium's JavaScript SDK for them, which runs the cryptography as WebAssembly: fast on
computers, servers and in browsers.

React Native has no WebAssembly: there, the SDK's cryptography becomes plain JavaScript and is far too slow (an
identity request did not finish in 47 minutes on an Android emulator). Concordium's own phone wallets use the same
cryptography compiled for the phone, which Concordium publishes as native libraries (on Android, Concordium's Android
SDK). A phone wallet can plug those in, for all the steps or only some, and use the package unchanged:

```js
import { IdentityManagerConcordium, sdkCryptography, CRYPTOGRAPHY_STEPS } from '@concordium/wdk-identity-concordium';

const identity = new IdentityManagerConcordium(seedPhrase, { ...config, cryptography: myNativeCryptography });
```

`myNativeCryptography` is an object with some of these steps (`CRYPTOGRAPHY_STEPS`); each has the name, the arguments and the
result of the SDK function it stands in for (`sdkCryptography` holds the SDK's own, to wrap or reuse), and may answer with
a promise, as native calls do:

| Step | Stands in for |
|---|---|
| `deriveKeys(seedHex, network)` | `ConcordiumHdWallet.fromHex`: an object with `getIdCredSec`, `getPrfKey`, `getSignatureBlindingRandomness`, `getAttributeCommitmentRandomness`, `getAccountSigningKey`, `getAccountPublicKey`, `getCredentialId` (keys as hex text or bytes) |
| `createIdentityRequestWithKeys(input)` | the identity request |
| `createIdentityRecoveryRequestWithKeys(input)` | the recovery request (also the ownership check) |
| `createCredentialPayloadNoSeed(input, expiry)` | an account's credential, unsigned |
| `serializeCredentialDeploymentPayload(signatures, unsigned)` | the credential's bytes for the node |
| `createPresentationV1(request, inputs, globalContext)` | a proof (`VerifiablePresentationV1.create`) |
| `verifyPresentationV1(presentation, globalContext, material)` | checking one (`VerifiablePresentationV1.verify`) |

Steps not provided stay with the SDK. An unknown step name, or a step that is not a function, is refused when the
`IdentityManagerConcordium` is created.

**One step has no native version: checking a proof.** Concordium's Android library builds proofs but cannot check
one, and the SDK's check in plain JavaScript fails on a phone. The package uses that check for one thing: confirming
an identity's provider signature when it comes in ([only genuine identities are held](#collecting-the-issued-identity)).
A phone plug-in says, explicitly, that it cannot make it: `verifyPresentationV1: SIGNATURE_CHECK_UNAVAILABLE` (the
text `'unavailable'`). The package then skips that check and works as Concordium's own phone wallets do: a forged or
changed identity is still refused, by the chain when an account is created from it, and by websites when they check a
proof, but not as early, on import. Leaving the step out entirely does not do this: it would fall back to the SDK's
check, which fails on a phone. The plug-in handles secrets (keys from the seed): it must be your own code, never
something loaded from elsewhere.

**A working example:** [`examples/react-native`](examples/react-native/README.md) is a small Android wallet with
such a plug-in (Concordium's Android library in an Expo native module). It opens the provider's page in a WebView,
catches the return address, keeps the identity in secure storage and creates an account, on testnet.

## Handling errors

The errors are the proposed interface's: the package's errors (`IdentityProviderError`, `IdentityIssuanceError`, `IdentityRecoveryError`,
`IdentityStorageError`, `AccountCreationError`, `ProofError`) are the proposed `IdentityError`s, whose `reason` is the proposed interface's
(`PROVIDER_ERROR`, `VERIFICATION_REJECTED`, `IDENTITY_NOT_FOUND`, `IDENTITY_EXPIRED`, `ACCOUNT_LIMIT_REACHED`,
`INVALID_REQUEST`, `CANNOT_PROVE`, `CHAIN_ERROR`: the same for every chain), and whose `concordiumReason` is a short
Concordium code a wallet can act on more precisely; no identity held is an `IdentityError` `IDENTITY_NOT_FOUND`;
invalid options are WDK's `ValueError`, and a disposed manager throws `DisposalError`. Every `message` is plain
English, safe to log and to show (it never contains a seed phrase or a key). Each section above lists its
errors. `npm run example:handle-errors` (read-only on testnet) makes each error of both packages happen and turns it
into a message for the user, with one function a wallet can copy.

## Optional: built-in callback listener (Node.js desktop apps)

Wallets that catch the provider's return themselves (a mobile app's own scheme,
or a page of a web wallet) do not need this. For a Node.js wallet app on the
user's own computer (a desktop app), the package can catch the return itself, on
`127.0.0.1`. A wallet run on a server cannot use it: the user's browser is on
another computer, so it uses its own return page, as a web wallet does. It comes from a separate entry
point, `@concordium/wdk-identity-concordium/node`, for optional Node.js extras,
so the main entry stays usable where there is no web server.

```js
import { listenForIdentityCallback } from '@concordium/wdk-identity-concordium/node';

const listener = await listenForIdentityCallback();
// listener.redirectUri: 'http://127.0.0.1:53817/identity-callback/9f2c…'

const { url, identity: reference } = await identity.startVerification({
  provider: '0', returnUrl: listener.redirectUri,
});
// open url in the user's browser …

const summary = await identity.completeVerification(reference, await listener.callback);
```

When the browser arrives, the listener serves a small page whose script posts the
full address back (browsers never send the part after `#` to a server), shows
"You can close this tab", and closes. It listens on 127.0.0.1 only, at a random
secret path, and accepts a single callback; other requests are refused.

| Option | Default | Meaning |
|---|---|---|
| `port` | 0 (any free port) | port on 127.0.0.1; set one if the return address must be fixed |
| `timeoutMs` | 900000 (15 minutes) | stop waiting if the browser never comes back |
| `signal` | none | an `AbortSignal`, e.g. from a Cancel button |

`listener.callback` rejects with `IdentityIssuanceError` `concordiumReason` `'timeout'` or
`'cancelled'`; `listener.close()` stops listening early. A provider that cannot
read the request shows an error page and never sends the browser back, so give
the user a way to cancel.

A runnable example of the whole flow on testnet, saving the identity in `./demo-identities` (a plain file, for its
test identities only: a real wallet keeps it in secure storage): `npm run example:verify-identity` (`examples/terminal-and-browser/verify-identity.mjs`; set
`OPEN_BROWSER=1` to open the verification page for you). Load it again in a new program with
`npm run example:load-identity`.

## Through WDK (a proposal)

WDK has no place for identity yet: its protocols act on an existing account, and on Concordium the identity comes
first. A proposal adds one: `wdk.registerIdentity` (next to `registerWallet`, given WDK's seed) and
`wdk.registerIdentityProtocol` (proving from an account), with the base classes in `@tetherto/wdk-wallet`. It is
built on forks of Tether's packages ([wdk](https://github.com/gitrbtest/wdk/tree/feature/identity),
[wdk-wallet](https://github.com/gitrbtest/wdk-wallet/tree/feature/identity)) and is not part of WDK until Tether
accepts it. This module is built for it, as Tether's own modules are built for their base classes: its main entry
exports `IdentityManagerConcordium` (extends `IdentityManager`) and `IdentityProtocolConcordium` (extends
`IdentityProtocol`):

```js
import WDK from '@tetherto/wdk';
import { IdentityManagerConcordium, IdentityProtocolConcordium } from '@concordium/wdk-identity-concordium';

const wdk = new WDK(seedPhrase)
  .registerWallet('concordium', WalletManagerConcordium, { ...CONCORDIUM_TESTNET_CONFIG })
  .registerIdentity('concordium', IdentityManagerConcordium, { ...CONCORDIUM_TESTNET_IDENTITY_CONFIG, identityProviders, node })
  .registerIdentityProtocol('concordium', 'concordium-id', IdentityProtocolConcordium);

const identities = wdk.getIdentity('concordium');
const { url, identity } = await identities.startVerification({ provider: '0', returnUrl });
// … the user verifies on the provider's page; the app catches the return address …
await identities.completeVerification(identity, returnedUrl);
const { path } = await identities.createAccount(identity);

const account = await wdk.getAccountByPath('concordium', path);
const protocol = account.getIdentityProtocol('concordium-id');
const asked = await protocol.describeRequest(question);   // { requester, purpose, asks }: the consent screen, in words
const proof = await protocol.prove(question);             // once the user agrees
```

Try it: `npm run example:wdk-identity` (the whole journey on testnet, through WDK).

An identity is referred to as `{ providerIndex, identityIndex }`. Errors are the proposed interface's (see
[Handling errors](#handling-errors)). Besides the proposed identity interface, the manager has Concordium's own steps (resuming
after a restart, finding accounts, choosing which account answers a question), as Tether's chain modules add
chain-specific methods. Explained for reviewers in [docs/wdk-identity.md](docs/wdk-identity.md).

## Known limitations

- **Not on Bare yet**, so not inside WDK's React Native kit (its Bare worklet): see [Bare](#bare). In plain React
  Native the module works with Concordium's native cryptography plugged in ([Phones](#phones-plugging-in-faster-cryptography)).
- **The identity interface for WDK is a proposal**: the module depends on the proposal's forks of Tether's packages until
  Tether publishes it ([Supported WDK versions](#supported-wdk-versions)).
- **Two copies of `@tetherto/wdk-wallet` with Concordium's wallet module 0.1.0**, which pins 1.0.0-beta.23 exactly
  while WDK Core and this module use 1.0.0-beta.26. Everything works (WDK Core does not check wallets with
  `instanceof`), but `instanceof` checks on the wallet module's errors fail in the app. To be fixed in the wallet
  module, with a version range.
- **Tested live on testnet only**; mainnet uses the same code with the mainnet presets.
- Proofs: Concordium identities only (not Web3 ID credentials), version 1 questions only ([Limits](#limits-for-now)).
- Company identities (Business ID): tested up to Global FinReg's company page; issuing one needs a real company.

## Bare

WDK applications can run wallet operations in a Bare thread. The module has a Bare entry (`bare.js`, the `"bare"`
export), but it does not load on Bare yet: the failure is inside Concordium's SDK, before any of this module's code
runs.

- **Failing dependency:** `@concordium/web-sdk` 12.0.2. It imports `RpcError` by name from
  `@protobuf-ts/runtime-rpc`, which ships only CommonJS (no `exports` field), and Bare gives no named exports from
  CommonJS: `SyntaxError: The requested module '@protobuf-ts/runtime-rpc' does not provide an export named 'RpcError'`.
  (The SDK's Node.js node client also needs `http2`, which Bare does not have; this module takes the node client
  from the app, and the SDK's `ConcordiumGRPCWebClient` uses `fetch`, which Bare has.)
- **Reproducer:** `npm run test:bare` (Bare 1.39), `test/bare/bare-runtime.test.mjs`: the main flow from the Bare
  entry; it stops at step 1, loading the module.
- **Affected operations:** all of them (the module cannot be loaded on Bare).

Until the SDK loads on Bare, this needs Tether's approval as a waiver; none has been given.

## Support and security

- Questions and problems: [GitHub issues](https://github.com/Concordium/tether-wdk-concordium/issues).
- Security: report privately, as [SECURITY.md](SECURITY.md) says; not in public issues.

## Development

```bash
cd identity
npm ci
npm run lint              # standard, as Tether's WDK modules
npm test                  # unit tests, offline
npm run test:integration  # live: the testnet provider accepts our request, and recovery works (read-only)
WRITE=1 npm run test:integration   # ALSO WRITES TO TESTNET: a real account (free, but permanent; see below) and
                                   # a recorded question (about 5 testnet CCD, paid by the sample's sponsor account)
npm run test:bare         # the main flow on Bare: fails today, in Concordium's SDK (see Bare)
npm run check:providers   # live: report on every provider, testnet and mainnet
npm run fixtures          # re-capture the recorded wallet-proxy data used by the tests
```

Settings for the tests and examples are environment variables, all listed in [`.env.example`](.env.example); the
defaults use a public demonstration seed phrase and testnet only. Never use a seed phrase or key that holds real
funds with them. The examples that write to testnet say so in their first lines and in
[examples/README.md](examples/README.md).

Unit tests use recorded testnet and mainnet wallet-proxy data from
`test/fixtures`, so they run without network access. Re-capture it when the
published providers or parameters may have changed, and review the diff.

`check:providers` builds a request for every provider the testnet and mainnet
wallet-proxies publish (pass `testnet` or `mainnet` to check one network) and
reports, per provider, whether it serves its verification page or answers with
an error. It stops there: nothing is filled in and no identity is issued. Each
request comes from a fresh random seed that is never stored. A provider error
is reported, not treated as a failure; the integration test, by contrast, fails
if the Concordium testnet provider does not accept the request.

The `WRITE=1` live test creates accounts under the public "abandon" test phrase's recorded identity
(provider 0, identity index 334563111), using account numbers 100–199, which are reserved for it: each run
creates the first unused one, so the test's accounts are easy to recognise. When all are used, it fails and
says so. Concordium's CI never runs it.

## License

Apache-2.0
