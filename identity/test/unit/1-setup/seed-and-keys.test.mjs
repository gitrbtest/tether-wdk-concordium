/** IdentityManagerConcordium: seed, configuration and key derivation; no external services. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as sdk from '@concordium/web-sdk';
import IdentityManagerConcordium from '../../../src/identity-manager-concordium.js';
import { CONCORDIUM_MAINNET_IDENTITY_CONFIG, CONCORDIUM_TESTNET_IDENTITY_CONFIG } from '../../../src/shared/config.js';
import { testnetConfig, mainnetConfig, walletProxyFetch, recordedNode } from '../../helpers.mjs';

/** The public all-"abandon" BIP-39 test phrase (no value is ever held under it on mainnet). */
const TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
/** Its 64-byte BIP-39 seed. */
const TEST_SEED_BYTES = Buffer.from(sdk.ConcordiumHdWallet.fromSeedPhrase(TEST_PHRASE, 'Testnet').seedAsHex, 'hex');

/**
 * The identity public keys (idCredPub) the test phrase gives, as its identity requests carry them: deterministic, and
 * public (the request is sent to the provider). Testnet keys for provider 0, mainnet keys for provider 1.
 */
const ID_CRED_PUB = {
  testnetProvider0Identity0: '84d49124f713098214f6ccf02bf88de5f26b8fdf9b1e3d090f2dbb6c09dedf1df6a8eef42ac75781c6481403fe98d5c1',
  testnetProvider0Identity1: '93876175167f1af9e94608ced974d6fdbd17733a779a27dbe05d116bfb8a53ae97602eaf5ec22b38aa585fb80f06f14c',
  mainnetProvider1Identity0: '8471dfbf731b11bfd640a130a3c737b1f84012c9460e4bf5dfacfec24f5d4c46bec3c1d57fdc760594f5e0867ef64c16',
};

/** The identity public key (idCredPub) in the request startVerification builds, offline (recorded provider list and node). */
async function idCredPubOf (seed, network, provider, identityIndex = 0) {
  const { fetch } = walletProxyFetch(network);
  const config = (network === 'testnet' ? testnetConfig : mainnetConfig)({ node: recordedNode(network) });
  const identity = new IdentityManagerConcordium(seed, { ...config, fetch });
  try {
    const { url } = await identity.startVerification({ provider, identityIndex, returnUrl: 'https://wallet.example/return' });
    return JSON.parse(new URL(url).searchParams.get('state')).idObjectRequest.value.idCredPub;
  } finally {
    identity.dispose();
  }
}

test('a seed phrase gives its identity keys', async () => {
  assert.equal(await idCredPubOf(TEST_PHRASE, 'testnet', 0), ID_CRED_PUB.testnetProvider0Identity0);
});

test('the 64-byte seed gives the same identity keys as its phrase', async () => {
  assert.equal(await idCredPubOf(Uint8Array.from(TEST_SEED_BYTES), 'testnet', 0), ID_CRED_PUB.testnetProvider0Identity0);
});

test('keys follow the configured derivation network: mainnet keys with the mainnet configuration', async () => {
  assert.equal(await idCredPubOf(TEST_PHRASE, 'mainnet', 1), ID_CRED_PUB.mainnetProvider1Identity0);
});

test('an invalid seed phrase is rejected', () => {
  for (const phrase of ['hello world', 'abandon '.repeat(12).trim(), '']) {
    assert.throws(() => new IdentityManagerConcordium(phrase, testnetConfig()), /^ValueError: Invalid seed phrase\.$/);
  }
});

test('a raw seed must be exactly 64 bytes, and the error never repeats it', () => {
  for (const seed of [new Uint8Array(32).fill(7), new Uint8Array(65).fill(7), [1, 2, 3], 42, undefined]) {
    assert.throws(() => new IdentityManagerConcordium(seed, testnetConfig()), (e) => {
      assert.equal(e.message, 'The seed must be a BIP-39 seed phrase or a 64-byte seed.');
      assert.doesNotMatch(e.message, /0707/);
      return true;
    });
  }
});

test('the configuration is checked before the seed', () => {
  assert.throws(() => new IdentityManagerConcordium('not a valid phrase', { identityProviders: [] }),
    /useMainnetKeyDerivation is required/);
});

test('the identity keeps its own copy of a raw seed', async () => {
  const seed = Uint8Array.from(TEST_SEED_BYTES);
  const { fetch } = walletProxyFetch('testnet');
  const identity = new IdentityManagerConcordium(seed, { ...testnetConfig({ node: recordedNode('testnet') }), fetch });
  seed.fill(0); // the caller reuses or wipes its own array
  const { url } = await identity.startVerification({ provider: 0, identityIndex: 0, returnUrl: 'https://wallet.example/return' });
  assert.equal(JSON.parse(new URL(url).searchParams.get('state')).idObjectRequest.value.idCredPub, ID_CRED_PUB.testnetProvider0Identity0);
  identity.dispose();
});
