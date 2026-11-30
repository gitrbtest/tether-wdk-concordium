// The main flow from the packed Bare entry, run with Bare itself (not Node.js):
//
//   npm run test:bare          (Bare runs this file; on Windows a script cannot call `bare` next to bare.js)
//
// No network: the recorded testnet provider list and a recorded node, as in the unit tests.
//
//   1. load the module from bare.js (the "bare" export)
//   2. create the identity manager from the public test phrase
//   3. the providers, checked against the (recorded) chain
//   4. start a verification: the provider's page for the user, and the new identity's reference
//
// KNOWN GAP: on Bare 1.39, step 1 fails inside Concordium's SDK (@concordium/web-sdk 12.0.2), before any of this
// module's code runs. The SDK imports `RpcError` by name from @protobuf-ts/runtime-rpc, which ships only CommonJS
// (no "exports" field), and Bare does not provide named exports from CommonJS. The SDK's Node.js client also needs
// http2, which Bare does not have (this module takes the node client from the app, so that one is the app's choice).
// This file is the reproducer for that report; see the README's "Bare" section.
import 'bare-node-runtime/global'

const assert = {
  equal: (a, b) => { if (a !== b) throw new Error(`expected ${b}, got ${a}`) },
  match: (s, re) => { if (!re.test(s)) throw new Error(`expected ${s} to match ${re}`) },
  deepEqual: (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) }
}

const step = (n, text) => console.log(`${n}. ${text}`)

step(1, 'load the module from bare.js')
const { default: IdentityManagerConcordium, CONCORDIUM_TESTNET_IDENTITY_CONFIG } = await import('../../bare.js')
const { ipInfoFixture, recordedNode } = await import('../helpers.mjs', { with: { imports: 'bare-node-runtime/imports' } })

step(2, 'create the identity manager')
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const manager = new IdentityManagerConcordium(PHRASE, {
  ...CONCORDIUM_TESTNET_IDENTITY_CONFIG, identityProviders: ipInfoFixture('testnet'), node: recordedNode('testnet')
})

step(3, 'the providers')
const providers = await manager.getProviders()
assert.equal(providers[0].id, '0')

step(4, 'start a verification')
const { url, identity } = await manager.startVerification({ provider: '0', identityIndex: 0, returnUrl: 'https://wallet.example/return' })
assert.match(url, /^https:\/\//)
assert.deepEqual(identity, { providerIndex: 0, identityIndex: 0 })

manager.dispose()
console.log('ok: the main flow runs on Bare')
