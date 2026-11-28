# @concordium/wdk-wallet-concordium

A [Tether Wallet Development Kit (WDK)](https://github.com/tetherto/wdk) module for Concordium.
Derive account keys, read balances, sign messages, transfer CCD and tokens, and recover existing accounts from a seed through the WDK interface.

> **Beta:** This package is currently in beta.
> Test thoroughly in development environments before using it in production.

## Features

- Seed-based account key derivation using `ConcordiumHdWallet`.
- Native CCD balances, transfers, and fee quotes.
- Protocol-level token (PLT) and CIS-2 token balances, transfers, and fee quotes.
- Sponsored PLT transactions with separate sender and sponsor signing.
- Message signing and verification.
- Account recovery through node credential-ID lookup.
- TypeScript declarations.

## Requirements

- **Node.js 18+**, using ES modules. Not on Bare yet: see [Bare](#bare).
- Access to a Concordium gRPC node endpoint.
- An existing on-chain account to retrieve an account by path, read balances, or transfer funds.
  Deriving keys does not create an account; see [Account creation](#account-creation).
- Sufficient CCD to pay transaction fees, or a funded sponsor for sponsored transfers.

## Supported WDK versions

| Package | Version | How it was tested |
| --- | --- | --- |
| `@tetherto/wdk-wallet` (WDK's base classes) | `^1.0.0-beta.26`, installed with this module | The unit tests run against 1.0.0-beta.26. |
| `@tetherto/wdk` (WDK Core) | 1.0.0-beta.23 | The packed module registered with `registerWallet`, an account got with `getAccountByPath`, reads and quotes on testnet, then `dispose()`. |
| Node.js | 18, 22 and 24 | The unit tests run on all three. |

WDK Core accepts `@tetherto/wdk-wallet` `^1.0.0-beta.15`, so an app with Core and this module gets one copy of the
base package (`npm ls @tetherto/wdk-wallet` shows it `deduped`). Two copies would make this module's errors fail
`instanceof` checks against the app's.

## Installation

```bash
npm install @concordium/wdk-wallet-concordium@beta
```

For use through WDK, also install the host package:

```bash
npm install @tetherto/wdk
```

## Quick start

The snippets use a public demonstration mnemonic. **Never use it to secure funds.**
In real applications, load your own seed securely; never commit or log it.
The demonstration seed does not guarantee an existing on-chain account.

### With WDK

```js
import WDK from '@tetherto/wdk'
import WalletManagerConcordium, { CONCORDIUM_TESTNET_CONFIG } from '@concordium/wdk-wallet-concordium'

// Public demonstration seed only. Never use for real funds.
const seed = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

const wdk = new WDK(seed)
  .registerWallet('concordium', WalletManagerConcordium, {
    ...CONCORDIUM_TESTNET_CONFIG,
  })

const account = await wdk.getAccountByPath('concordium', '0/0/0')
console.log(await account.getAddress())
console.log(await account.getBalance(), 'microCCD')
```

### Standalone

```js
import WalletManagerConcordium, { CONCORDIUM_TESTNET_CONFIG } from '@concordium/wdk-wallet-concordium'

// Public demonstration seed only. Never use for real funds.
const seed = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

const manager = new WalletManagerConcordium(seed, {
  ...CONCORDIUM_TESTNET_CONFIG,
})

try {
  const account = await manager.getAccountByPath('0/0/0')
  console.log(await account.getAddress())
  console.log(await account.getBalance(), 'microCCD')
} finally {
  manager.dispose()
}
```

The constructor accepts a BIP-39 mnemonic or a 64-byte raw seed (`Uint8Array`).
The seed, key-derivation mode, identity-provider index, identity index, and credential counter must match the account you intend to access.
Account retrieval fetches the network's cryptographic parameters and verifies
the derived credential through the node. The public demonstration seed/path may
not have an on-chain account; in that case, `getAccountByPath` rejects.

## Configuration

| Field | Required | Description |
| --- | --- | --- |
| `useMainnetKeyDerivation` | Yes | Boolean: `true` selects the SDK's Mainnet keys; `false` selects Testnet-compatible keys, including for other chains using that derivation scheme. |
| `grpcUrl` | Yes | Absolute HTTP(S) URL for the gRPC node. HTTPS enables TLS; HTTP disables it. Ports default to 443/80 when omitted. |
| `transactionMaxFee`, `transferMaxFee` | No | Accepted, but **not applied**: see [Fee caps](#fee-caps). |

### Fee caps

WDK's wallet configuration has two fee caps, `transactionMaxFee` and `transferMaxFee`. This module accepts them (its
configuration extends WDK's), but does not apply them: no transaction or transfer is refused because of its fee. To
limit fees, quote first and compare the quote with your limit before sending:

```javascript
const MAX_FEE = 10_000_000n // 10 CCD, in microCCD
const { fee } = await account.quoteSendTransaction({ to: recipient, value: 1_000_000n })
if (fee > MAX_FEE) throw new Error(`Fee ${fee} microCCD is above the limit`)
await account.sendTransaction({ to: recipient, value: 1_000_000n })
```

The same works for tokens with `quoteTransfer` and `transfer`.

`useMainnetKeyDerivation` controls keys only: it does not choose endpoints or
verify the chain served by them. The same seed and coordinates produce different
keys under the two derivation modes. There are no implicit endpoint defaults.

`grpcUrl` selects a native gRPC connection, not a REST API. It cannot contain
credentials, query parameters, fragments, or a path other than `/`. Configuration
is validated locally without connecting to the node. The old `network` and
`endpoint` fields are rejected.

### Public presets and custom endpoints

`CONCORDIUM_MAINNET_CONFIG` and `CONCORDIUM_TESTNET_CONFIG` are exported constants
containing the derivation flag and public service URLs:

| Preset | `useMainnetKeyDerivation` | `grpcUrl` |
| --- | --- | --- |
| `CONCORDIUM_MAINNET_CONFIG` | `true` | `https://grpc.mainnet.concordium.software:20000` |
| `CONCORDIUM_TESTNET_CONFIG` | `false` | `https://grpc.testnet.concordium.com:20000` |

Spread a preset to customize it rather than modifying the shared export:

```js
import { CONCORDIUM_TESTNET_CONFIG } from '@concordium/wdk-wallet-concordium'

const config = {
  ...CONCORDIUM_TESTNET_CONFIG,
  grpcUrl: 'http://localhost:20000',
}
```

For a custom configuration, provide `useMainnetKeyDerivation` and `grpcUrl`
directly, without a preset. For production deployments, choose service
endpoints appropriate to your availability and privacy requirements.

### Account paths

Concordium key derivation uses three coordinates: `providerIndex / identityIndex / credentialNumber`.

- `providerIndex`: The network-specific index of the identify provider.
- `identityIndex`: The personal identify issuance index.
- `credentialNumber`: The credential identifier for the issued identity.

Use `manager.getAccountByPath('0/0/3')` or `wdk.getAccountByPath('concordium', '0/0/3')` to select all three coordinates.
Replace the example path with the coordinates associated with your account.

Paths must contain three non-negative integers, without leading zeros, within Concordium's ranges: `providerIndex`
and `identityIndex` up to 2147483647, `credentialNumber` up to 255. Numbers outside them are refused.
Each `getAccountByPath` call performs a fresh credential-ID lookup at the node's
default last-finalized block. It returns an account only if the credential exists,
using the address returned by the node. Chain cryptographic parameters are cached;
account-info lookups are not. Connectivity is required; there is no offline bypass.

A missing credential raises `AccountNotCreatedError` with `error.path` set and
`error.address` undefined. Connection failures and other node errors propagate
unchanged. No account instance is registered on failure. Credential membership
does not prove that a single derived key satisfies the account's signing threshold.

## Usage

The following snippets assume an initialized `manager` and `account` as above.
Transaction-submission calls spend funds; use a funded testnet account when trying them.

### Transfer CCD

Amounts and fees are in **microCCD**: `1 CCD = 1_000_000 microCCD`. Prefer `bigint`
for amounts to avoid JavaScript number precision loss.

```js
const request = { to: recipientAddress, value: 1_000_000n }
const { fee: estimatedFee } = await account.quoteSendTransaction(request)

// Signs, submits, and waits for finalization.
const { hash, fee } = await account.sendTransaction(request)
```

Use `signTransaction(request)` to sign without broadcasting. Its result can be
passed to `sendTransaction(signedTransaction)` later. Quotes do not submit transactions.

### Work with tokens

Token identifiers distinguish PLTs from CIS-2 smart-contract tokens:

| Format | Meaning |
| --- | --- |
| `'TOKEN'` or `'plt:TOKEN'` | PLT symbol on the selected network. |
| `'cis2:<index>:<subindex>:<tokenIdHex>'` | CIS-2 contract address and hexadecimal token ID. |
| `'cis2:1234:0:'` | CIS-2 token with an empty token ID. |

Amounts are integers in the token's base units, not display units. Replace the
identifiers below with tokens available on your network.

```js
const token = 'plt:TOKEN'
const balance = await account.getTokenBalance(token)
const transfer = { token, recipient: recipientAddress, amount: 1n }
const quote = await account.quoteTransfer(transfer)
const result = await account.transfer(transfer) // Submits a transaction.

const { url, metadata } = await account.getCis2Metadata('cis2:1234:0:01')
console.log(metadata.name, metadata.symbol, metadata.decimals)
```

If the metadata document cannot be used (its server cannot be reached, answers with an HTTP error such as 404 or
429, or sends something that is not a JSON object), `getCis2Metadata` throws `Cis2MetadataError`, with `error.url`
(the URL from the chain) and `error.status` (the HTTP status, when the server answered). `manager.listTokens()` lists
PLT identifiers from the node.

**`getCis2Metadata` contacts a server other than your node.** It reads the metadata URL that the token's contract
publishes on chain, then fetches that URL. The token's issuer chooses it, so it can be any host, and that host sees
the request (the app's IP address and the time). The URL is fetched as published, with no check of its host, and the
document is not checked against a checksum the contract may publish. Everything else in this module contacts only
the node in `grpcUrl`.

### Sign and verify messages

```js
const message = 'Hello, Concordium'
const signature = await account.sign(message)
const valid = await account.verify(message, signature)
```

Verification reads the account's public keys from the node. Signatures are
JSON-encoded strings.

### Recover accounts for an identity

Recover accounts under a single known identity using only the gRPC node:

```js
const accounts = await manager.recoverAccountsForIdentity({
  providerIndex: 0,
  identityIndex: 0,
  startIndex: 0,
  gapLimit: 3,
  maxIndex: 50,
})

for (const account of accounts) {
  console.log(account.path, await account.getAddress())
  console.log(await account.getBalance(), 'microCCD')
}
```

The method requires explicit non-negative safe integer `providerIndex` and
`identityIndex`. It derives credential registration IDs using the seed and the
node's cryptographic parameters, then looks up each credential through the node.
It does not recover identities or create on-chain accounts.

Results are `WalletAccountConcordium` instances with known addresses, tracked for
manager disposal. Each recovered path has its own instance, even when multiple
paths refer to the same address. Credential membership does not guarantee that
one derived key is sufficient to authorize transactions on that account.

Scanning stops after `gapLimit` consecutive missing credentials (default `3`) or
at the inclusive `maxIndex` (default `50`). Gaps and caps can omit accounts. Only
an explicit node `NOT_FOUND` response counts as a miss. Other errors reject the
operation without returning partial results or registering recovered instances.

### Sponsored PLT transfers

A sponsor pays the CCD fee while the sender transfers PLTs. Both parties sign
the same transaction; either party can sign first. This API does not provide a
sponsor service or choose a sponsor for you.

```js
// sender and sponsor are WalletAccountConcordium instances.
const unsigned = await sender.buildSponsorableTransfer({
  token: 'plt:TOKEN',
  recipient: recipientAddress,
  amount: 1n,
  sponsorAddress: await sponsor.getAddress(),
})

// Sender signs first, then sponsor completes the transaction.
const senderSigned = await sender.signAsAccountToBeSponsored(unsigned)
const complete = await sponsor.signAsSponsorSigned(senderSigned)
const { hash, fee } = await sender.submitSponsored(complete)
```

For sponsor-first signing, use `sponsor.signAsSponsorToBeSigned(unsigned)` followed
by `sender.signAsAccountPreSponsored(sponsorSigned)`. Treat the returned transaction
JSON as opaque. Sponsored transfers support PLTs, not CIS-2 tokens.

## Account creation

Concordium accounts require an identity and an on-chain credential deployment.
This package works with existing accounts; deriving keys does not create an
account. Integrate production onboarding at the host-application layer, then use
the account's derivation path and account recovery API to locate the resulting account.

## API and limitations

See [`types/index.d.ts`](types/index.d.ts) for request, result, and option types.

| API | Notes |
| --- | --- |
| `account.getBalanceForAddress(address)` | Reads any account's CCD balance without deriving its keys. |
| `account.getTransactionReceipt(hash)` | Returns the native node status, or `null` when the node does not know the hash. If the node cannot be asked, the node's error is thrown (not `null`). |
| `account.keyPair` | Exposes public and private key bytes; treat the private key as secret. |
| `manager.dispose()` | Disposes tracked accounts and clears the manager's seed. |
| `getAccount()` | Unsupported; use `getAccountByPath()` with all three identity coordinates. |
| `getFeeRates()` | Unsupported; use the transaction-specific quote methods. |
| Named signers | Unsupported; use seed-based accounts. |
| `getTransaction()` / `waitForTransaction()` | Unsupported; use `getTransactionReceipt()`. |
| `toReadOnlyAccount()` | Returns a `WalletAccountReadOnlyConcordium` for the same address: it reads (balances, quotes, receipts, metadata, signature checks) but holds no keys, so it cannot sign or send. |
| `new WalletAccountReadOnlyConcordium(address, config)` | A read-only account for any address, with a configuration such as `CONCORDIUM_TESTNET_CONFIG`. |

`getAccountByPath()` throws `AccountNotCreatedError` when the credential is not
on-chain. Address-based balance reads also use this error for a missing account,
with `error.address` set. Submission methods throw
`TransactionRejectedError` when a transaction finalizes with a rejected outcome;
its `hash` and `rejectReason` identify the failure. A rejected transaction can
still incur a fee.

The errors the module throws itself are WDK errors (`WdkError` and its subclasses from `@tetherto/wdk-wallet`): invalid
input (configuration, identity numbers, account paths) is a `ValueError`; an account without a node connection, a
`ProviderRequiredError`; a disposed manager or account, a `DisposalError`; `AccountNotCreatedError`,
`TransactionRejectedError`, `TransactionResultUnknownError` and `Cis2MetadataError` extend `WdkError`.

Once a transaction has been sent, every result and every error has its hash: success returns `{ hash, fee }`; a
refusal on chain is `TransactionRejectedError` (`hash`, `rejectReason` and the `fee` paid); and if the result cannot
be read (the node cannot be asked while waiting, or its answer is incomplete), `TransactionResultUnknownError`
(`hash`, `cause`). The transaction may then be on chain: look it up with `getTransactionReceipt(error.hash)` before
sending it again. An error from a sending method without a hash means nothing was sent (invalid input, or the
node refused the transaction). Errors from the node or from Concordium's SDK come through as they are.

## Security

- Keep seeds and private keys out of source control, logs, errors, and telemetry.
- Never send real funds to the public test mnemonic used in repository fixtures.
- Do not expose `keyPair` to untrusted code. Give code that only needs to read a `toReadOnlyAccount()` result: it holds
  no keys.
- Report vulnerabilities privately: see [SECURITY.md](SECURITY.md).
- Call `dispose()` when finished. Disposal releases key references; it is not a
  guarantee that every JavaScript or WebAssembly memory copy has been erased.
- Review recipients, token identifiers, amounts, and the selected network before signing.

## Examples

Examples are in [`examples/`](examples/). From a repository checkout:

```bash
npm ci
npm run example            # Address and CCD balance
npm run example:verify     # Message signing and verification
npm run example:send       # CCD transfer
npm run example:token      # Token balances, quotes, and transfers
npm run example:sponsored  # Sponsored transfers
```

Inspect each script's configuration before running it. Transfer examples submit
transactions; they are not read-only demonstrations.
Examples are not included in the npm package.

## Development and testing

```bash
npm ci
npm test
npx tsc --noEmit types/index.d.ts
```

Unit tests use local derivation and mocked services. CI runs them on pull
requests and pushes to `main`, including a run without external networking.

Live integration tests require environment-supplied testnet credentials (every variable is listed in
[`.env.example`](.env.example)):

| Variable | Purpose |
| --- | --- |
| `TESTNET_SEED` | Required mnemonic for the test account. |
| `TESTNET_ADDRESS` | Required address corresponding to credential counter `0`. |
| `TESTNET_PROVIDER_INDEX` | Provider index; defaults to fixture value `0`. |
| `TESTNET_IDENTITY_INDEX` | Identity index; defaults to fixture value `899424164`. |
| `PLT_TOKEN` | Held PLT identifier; defaults to `TN`. |
| `CIS2_TOKEN` | Held CIS-2 identifier; defaults to `cis2:12754:0:01`. |
| `WALLET_PROXY` | Optional endpoint override used only by internal test utilities for transaction-status checks. |

Configure these securely in your shell, then run:

```bash
npm run test:integration           # Reads, quotes, and signing; no submission
WRITE=1 npm run test:integration   # Also submits transactions and spends testnet funds
```

The live test files run one after another (`--test-concurrency=1`, Node.js 18.19 or later): they send from the same
test account, and transactions sent from one account at the same time would collide on its nonce.

Write tests cover transfers, sponsored submission, and rejection handling, with
fee comparisons for PLT and CIS-2 transfers. They require a funded account holding
the configured tokens. Live integration tests are not run in CI.

## Bare

WDK applications can run wallet operations on [Bare](https://github.com/holepunchto/bare), so the package has a Bare
entry (`bare.js`, the `bare` export), as Tether's modules do. It does not run there yet:

- **Concordium's SDK does not load on Bare** (`@concordium/web-sdk` 12.0.2). It imports `RpcError` by name from
  `@protobuf-ts/runtime-rpc`, which ships only CommonJS, and Bare gives no named exports from CommonJS. This fails
  before any of this package's code runs.
- **Then the node connection.** The package opens its own connection with the SDK's Node.js client, which needs
  http2; Bare has none. On Bare it would need the SDK's gRPC-web client (`ConcordiumGRPCWebClient`, over fetch).

The reproducer is `npm run test:bare` (`test/bare/bare-runtime.test.mjs`); it stops at step 1.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for release notes and unreleased changes.

## Support

Report bugs and request help through
[GitHub issues](https://github.com/Concordium/tether-wdk-concordium/issues).

## License

[Apache-2.0](LICENSE).
