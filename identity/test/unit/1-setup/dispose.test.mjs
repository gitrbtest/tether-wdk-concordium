/** IdentityManagerConcordium disposal removes the seed; no external services. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IdentityManagerConcordium, CONCORDIUM_TESTNET_IDENTITY_CONFIG } from '@concordium/wdk-identity-concordium';
import { walletProxyFetch, testnetConfig } from '../../helpers.mjs';

const TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

test('dispose zeroes the seed bytes, and the seed can no longer be read', () => {
  const identity = new IdentityManagerConcordium(TEST_PHRASE, testnetConfig());
  const seed = identity.seed;
  assert.ok(seed.some((byte) => byte !== 0), 'the seed starts out non-zero');

  identity.dispose();
  assert.throws(() => identity.seed, (e) => e.name === 'DisposalError');
  assert.ok(seed.every((byte) => byte === 0), 'the bytes that held the seed are now zero');
});

test('disposed reports whether dispose has been called', () => {
  const identity = new IdentityManagerConcordium(TEST_PHRASE, testnetConfig());
  assert.equal(identity.disposed, false);
  identity.dispose();
  assert.equal(identity.disposed, true);
});

test('a disposed identity refuses to start verification, before any request', async () => {
  const { fetch, requests } = walletProxyFetch('testnet');
  const identity = new IdentityManagerConcordium(TEST_PHRASE, { ...testnetConfig(), fetch });
  identity.dispose();
  await assert.rejects(
    () => identity.startVerification({ provider: 0, returnUrl: 'https://wallet.example/return' }),
    /The identity manager has been disposed/,
  );
  assert.deepEqual(requests, []);
});

test('disposing twice is harmless', () => {
  const identity = new IdentityManagerConcordium(TEST_PHRASE, testnetConfig());
  identity.dispose();
  identity.dispose();
  assert.equal(identity.disposed, true);
});

test('after dispose, every method throws DisposalError, before doing anything', async () => {
  const { fetch, requests } = walletProxyFetch('testnet')
  const identity = new IdentityManagerConcordium(TEST_PHRASE, { ...testnetConfig(), fetch })
  identity.dispose()
  const ref = { providerIndex: 0, identityIndex: 0 }
  const calls = {
    getProviders: () => identity.getProviders(),
    startVerification: () => identity.startVerification({ provider: '0', returnUrl: 'https://wallet.example/return' }),
    completeVerification: () => identity.completeVerification(ref, 'https://wallet.example/return#code_uri=https%3A%2F%2Fid.example'),
    recover: () => identity.recover(),
    createAccount: () => identity.createAccount(ref),
    exportIdentity: () => identity.exportIdentity(ref),
    importIdentity: () => identity.importIdentity('{}'),
    prove: () => identity.prove(ref, {}),
    recoverIdentity: () => identity.recoverIdentity(ref),
    recoverAll: () => identity.recoverAll(),
    findAccounts: () => identity.findAccounts(ref),
    nextIdentityIndex: () => identity.nextIdentityIndex(0),
    nextCredNumber: () => identity.nextCredNumber(ref),
    accountsThatCanAnswer: () => identity.accountsThatCanAnswer(ref, {})
  }
  for (const [name, call] of Object.entries(calls)) {
    await assert.rejects(call, (e) => {
      assert.equal(e.name, 'DisposalError', `${name}: ${e.name}: ${e.message}`)
      assert.equal(e.message, 'The identity manager has been disposed.')
      return true
    }, name)
  }
  assert.deepEqual(requests, [], 'nothing was asked of the network')
})
