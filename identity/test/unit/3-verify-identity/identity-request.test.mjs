/**
 * IdentityManagerConcordium.startVerification: real identity requests built from
 * recorded wallet-proxy data (test/fixtures) for real testnet and mainnet
 * providers; no external services.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  IdentityManagerConcordium,
  IdentityProviderError,
  CONCORDIUM_MAINNET_IDENTITY_CONFIG,
  CONCORDIUM_TESTNET_IDENTITY_CONFIG,
} from '@concordium/wdk-identity-concordium';
import { ipInfoFixture, walletProxyFetch, testnetConfig, mainnetConfig, recordedNode } from '../../helpers.mjs';

const TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const CONFIG = { testnet: testnetConfig, mainnet: mainnetConfig }; // each with the recorded provider list
const REDIRECT = 'https://wallet.example/identity/return';

/** The providers used in testing (testnet 5 is published but deliberately not used). */
const PROVIDERS = [['testnet', 0], ['testnet', 3], ['mainnet', 1], ['mainnet', 2]];

/**
 * An identity that sees one network's recorded data; `requests` records every URL asked for over HTTP, `node` the
 * pretend node. `identityProviders` replaces the provider list the wallet passes in (e.g. an edited one); `parameters`
 * the node's cryptographic parameters.
 */
function offlineIdentity(network, { identityProviders, parameters } = {}) {
  const { fetch, requests } = walletProxyFetch(network);
  const node = recordedNode(network, { parameters });
  const config = CONFIG[network]({ node, ...(identityProviders ? { identityProviders } : {}) });
  return { identity: new IdentityManagerConcordium(TEST_PHRASE, { ...config, fetch }), requests, node };
}

const published = (network, index) => ipInfoFixture(network).find((e) => e.ipInfo.ipIdentity === index).metadata;
const requestOf = (issuanceUrl) => JSON.parse(new URL(issuanceUrl).searchParams.get('state')).idObjectRequest;
/** The fields of an identity request (version 0), as the provider expects them. */
const REQUEST_FIELDS = ['choiceArData', 'idCredPub', 'idCredSecCommitment', 'ipArData', 'prfKeyCommitmentWithIP',
  'prfKeySharingCoeffCommitments', 'proofsOfKnowledge'];
/** The identity public key (idCredPub) the test phrase gives, per network and provider (identity 0; deterministic). */
const ID_CRED_PUB = {
  'testnet 0': '84d49124f713098214f6ccf02bf88de5f26b8fdf9b1e3d090f2dbb6c09dedf1df6a8eef42ac75781c6481403fe98d5c1',
  'testnet 3': '8c1452b5c1589ab302860042ca2ed9276ffd0aef2bf5061ee9585cb4ceefab492017fec6905d927984228e03fe8327df',
  'mainnet 1': '8471dfbf731b11bfd640a130a3c737b1f84012c9460e4bf5dfacfec24f5d4c46bec3c1d57fdc760594f5e0867ef64c16',
  'mainnet 2': 'a96b9d58c8d0afc7d2de709b4118753cd29fc564f0c389b554753d1db87b7833ce99072adbee0939886b9164aade0344',
};

for (const [network, index] of PROVIDERS) {
  test(`${network} provider ${index}: the link opens its published issuance address with the request`, async () => {
    const { identity, requests, node } = offlineIdentity(network);
    const result = await identity.startVerification({ provider: index, identityIndex: 0, returnUrl: REDIRECT });

    const url = new URL(result.url);
    assert.equal(url.origin + url.pathname, published(network, index).issuanceStart);
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.equal(url.searchParams.get('scope'), 'identity');
    assert.equal(url.searchParams.get('redirect_uri'), REDIRECT);
    const request = requestOf(result.url);
    assert.equal(request.v, 0);
    assert.deepEqual(Object.keys(request.value).sort(), REQUEST_FIELDS);
    assert.equal(request.value.idCredPub, ID_CRED_PUB[`${network} ${index}`], 'the key from this seed, for this provider');
    assert.deepEqual(result.identity,
      { providerIndex: index, identityIndex: 0 });
    assert.deepEqual(requests, [], 'nothing over HTTP: the provider list is passed in, the parameters come from the node');
    assert.equal(node.calls, 1, 'the parameters, from the node');
  });
}

test('each identity index gives a different identity, and the same index the same one', async () => {
  const { identity } = offlineIdentity('testnet');
  const pub = async (identityIndex) =>
    requestOf((await identity.startVerification({ provider: 0, identityIndex, returnUrl: REDIRECT })).url)
      .value.idCredPub;
  assert.equal(await pub(0), ID_CRED_PUB['testnet 0']);
  assert.equal(await pub(0), ID_CRED_PUB['testnet 0'], 'the same again: deterministic for the same seed, provider and index');
  assert.equal(await pub(1), '93876175167f1af9e94608ced974d6fdbd17733a779a27dbe05d116bfb8a53ae97602eaf5ec22b38aa585fb80f06f14c',
    'identity 1: another identity');
});

test('the return address is passed on exactly as given, including an app scheme', async () => {
  for (const redirectUri of ['https://wallet.example', 'concordium-wallet://identity/return?flow=1']) {
    const { identity } = offlineIdentity('testnet');
    const { url: issuanceUrl } = await identity.startVerification({ provider: 0, identityIndex: 0, returnUrl: redirectUri });
    assert.equal(new URL(issuanceUrl).searchParams.get('redirect_uri'), redirectUri);
  }
});

test('invalid inputs are rejected before any request', async () => {
  const cases = [
    [{ returnUrl: REDIRECT, identityIndex: 0 }, /The provider must be one of getProviders\(\)' ids/],
    [{ provider: -1, returnUrl: REDIRECT, identityIndex: 0 }, /The provider must be one of getProviders\(\)' ids/],
    [{ provider: '0', identityIndex: 1.5, returnUrl: REDIRECT }, /identityIndex is required/],
    [{ provider: '0', identityIndex: 0 }, /returnUrl is required and must be an absolute URL/],
    [{ provider: '0', identityIndex: 0, returnUrl: '/identity/return' }, /returnUrl is required and must be an absolute URL/],
    [{ provider: '0', identityIndex: 0, returnUrl: ' https://wallet.example' }, /returnUrl is required and must be an absolute URL/],
  ];
  for (const [options, expected] of cases) {
    const { identity, requests } = offlineIdentity('testnet');
    await assert.rejects(() => identity.startVerification(options), expected);
    assert.deepEqual(requests, [], `no request for ${JSON.stringify(options)}`);
  }
  const { identity } = offlineIdentity('testnet');
  await assert.rejects(() => identity.startVerification(), /The provider must be one of getProviders\(\)' ids/);
});

test('a provider that is not in the list fails clearly, before anything is fetched', async () => {
  const { identity, requests } = offlineIdentity('mainnet');
  await assert.rejects(
    () => identity.startVerification({ provider: 0, identityIndex: 0, returnUrl: REDIRECT }),
    (e) => e instanceof IdentityProviderError && e.providerIndex === 0,
  );
  assert.deepEqual(requests, [], 'the provider list is passed in, never fetched');
});

test('a provider without an issuance address fails clearly, before any cryptographic work', async () => {
  const ipInfo = ipInfoFixture('testnet');
  delete ipInfo.find((e) => e.ipInfo.ipIdentity === 0).metadata.issuanceStart;
  const { identity, requests } = offlineIdentity('testnet', { identityProviders: ipInfo });
  await assert.rejects(
    () => identity.startVerification({ provider: 0, identityIndex: 0, returnUrl: REDIRECT }),
    (e) => e instanceof IdentityProviderError && e.providerIndex === 0 && /no issuance address/.test(e.message),
  );
  assert.deepEqual(requests, [], 'nothing was fetched: not the parameters, not the list');
});

test('cryptographic parameters in an unexpected format are reported', async () => {
  const { identity } = offlineIdentity('testnet', { parameters: {} });
  await assert.rejects(() => identity.startVerification({ provider: 0, identityIndex: 0, returnUrl: REDIRECT }),
    /cryptographic parameters in an unexpected format/);
});
