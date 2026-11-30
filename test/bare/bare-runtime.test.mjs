// The main flow from the packed Bare entry, run with Bare itself (not Node.js):
//
//   npm run test:bare          (Bare runs this file; on Windows a script cannot call `bare` next to bare.js)
//
// No network: the account lookup is replaced, as in the unit tests.
//
//   1. load the module from bare.js (the "bare" export)
//   2. create the wallet manager from the public test phrase
//   3. get an account by its path, with its address worked out from the seed
//   4. a read-only account for the same address
//
// KNOWN GAP: on Bare, step 1 fails inside Concordium's SDK (@concordium/web-sdk 12.0.2), before any of this module's
// code runs. The SDK imports `RpcError` by name from @protobuf-ts/runtime-rpc, which ships only CommonJS (no
// "exports" field), and Bare does not provide named exports from CommonJS. A second gap would follow: this module
// opens its own node connection with the SDK's Node.js client (@grpc/grpc-js, which needs http2), and Bare has no
// http2; on Bare it would need the SDK's gRPC-web client (ConcordiumGRPCWebClient, which uses fetch). This file is the
// reproducer; see the README's "Bare" section.
import 'bare-node-runtime/global'

const assert = {
  equal: (a, b) => { if (a !== b) throw new Error(`expected ${b}, got ${a}`) },
  ok: (value, message) => { if (!value) throw new Error(message ?? 'expected a true value') }
}

const step = (n, text) => console.log(`${n}. ${text}`)

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const PATH = '0/899424164/0'
const ADDRESS = '3GEmZc57STNxVqWykUceXAeCVsDzaogq6wNZhDLAV8bRNYzUYd'

step(1, 'load the module from bare.js')
const { default: WalletManagerConcordium, WalletAccountReadOnlyConcordium, CONCORDIUM_TESTNET_CONFIG } = await import('../../bare.js')

step(2, 'create the wallet manager')
const manager = new WalletManagerConcordium(PHRASE, CONCORDIUM_TESTNET_CONFIG)
manager._lookupAccountInfo = async () => ({ accountAddress: ADDRESS })

step(3, 'an account by its path')
const account = await manager.getAccountByPath(PATH)
assert.equal(await account.getAddress(), ADDRESS)

step(4, 'a read-only account for the same address')
const readOnly = await account.toReadOnlyAccount()
assert.ok(readOnly instanceof WalletAccountReadOnlyConcordium)
assert.equal(await readOnly.getAddress(), ADDRESS)

manager.dispose()
console.log('ok: the main flow runs on Bare')
