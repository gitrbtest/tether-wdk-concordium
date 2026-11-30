/**
 * IdentityManagerConcordium.completeVerification: collecting an issued identity from the provider's reply, by
 * polling its code_uri. Polling replies are scripted;
 * the issued identity is a real one recorded from the testnet identity provider
 * (test/fixtures/identity-done.testnet.json); no external services.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  IdentityManagerConcordium,
  IdentityIssuanceError,
  CONCORDIUM_TESTNET_IDENTITY_CONFIG,
} from '@concordium/wdk-identity-concordium';
import { walletProxyFetch, testnetConfig, monthEnd, identitySummary, replyWith } from '../../helpers.mjs';

const TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const CODE_URI = 'https://id-service.testnet.concordium.com/api/v1/identity/51cf6074722e6685934b4d06fba5baf0045d1d8130ead5ba7fac04dabff9ba3a';
/** The provider and identity index the recorded identity was issued for. */
const ISSUED_FOR = { providerIndex: 0, identityIndex: 334563111 };
const FAST = { intervalMs: 5 };

const issuedReply = () => JSON.parse(readFileSync(new URL('../../fixtures/identity-done.testnet.json', import.meta.url), 'utf8'));
const PENDING_REPLY = { status: 'pending', token: null, detail: '' };

/**
 * An identity whose (fake) fetch answers the wallet-proxy from recorded data,
 * and each poll of the code_uri with the next of `replies` (the last one repeats).
 * A reply can be a response body, an Error (network failure) or { httpStatus } (HTTP failure).
 */
function identityWithProviderReplies(replies) {
  const { fetch: fakeWalletProxy } = walletProxyFetch('testnet');
  const pollRequests = [];
  const fakeFetch = async (url, options) => {
    if (url !== CODE_URI) return fakeWalletProxy(url, options);
    const reply = replies[Math.min(pollRequests.length, replies.length - 1)];
    pollRequests.push(url);
    if (reply instanceof Error) throw reply;
    if (reply.httpStatus) return { ok: false, status: reply.httpStatus, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => reply };
  };
  return { identity: new IdentityManagerConcordium(TEST_PHRASE, { ...testnetConfig(), fetch: fakeFetch }), pollRequests };
}

test('polls until the identity is issued, keeps it inside, and returns only a summary', async () => {
  const { identity, pollRequests } = identityWithProviderReplies([PENDING_REPLY, PENDING_REPLY, issuedReply()]);
  const summary = await identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI), FAST);

  assert.deepEqual(summary, identitySummary(ISSUED_FOR, { createdAt: '202609', validTo: '202709', maxAccounts: 200 }));
  assert.equal(pollRequests.length, 3);
  const exported = JSON.parse(await identity.exportIdentity(ISSUED_FOR));
  assert.deepEqual(exported.identityObject, issuedReply().token.identityObject, 'held, exactly as issued');
  assert.doesNotMatch(JSON.stringify(summary), /John|Doe|19700101/, 'the summary carries no personal data');
});

test('an identity object without the version wrapper is accepted too', async () => {
  const done = issuedReply();
  done.token.identityObject = done.token.identityObject.value;
  const { identity } = identityWithProviderReplies([done]);
  assert.equal((await identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI), FAST)).maxAccounts, 200);
});

test('an identity issued for a different seed, provider or identity index is refused and not kept', async () => {
  const { identity } = identityWithProviderReplies([issuedReply()]);
  await assert.rejects(() => identity.completeVerification({ providerIndex: 0, identityIndex: 7 }, replyWith(CODE_URI)),
    /does not belong to this wallet for provider 0, identity 7/);
  await assert.rejects(identity.exportIdentity({ providerIndex: 0, identityIndex: 7 }), (e) => e.reason === 'IDENTITY_NOT_FOUND' && e.message === 'No identity is held for provider 0, identity 7: ' +
    'collect it (completeVerification), recover it (recover or recoverIdentity) or import it (importIdentity) first.');
});

test('a rejection by the provider becomes IdentityIssuanceError (rejected) with its detail', async () => {
  const { identity } = identityWithProviderReplies([PENDING_REPLY, { status: 'error', token: null, detail: 'Identity verification failed' }]);
  await assert.rejects(() => identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI), FAST), (e) =>
    e instanceof IdentityIssuanceError && e.concordiumReason === 'rejected' && e.detail === 'Identity verification failed'
    && /did not issue the identity: Identity verification failed/.test(e.message));
});

test('waiting stops with a timeout error, which says the same code_uri can be waited on again', async () => {
  const { identity } = identityWithProviderReplies([PENDING_REPLY]);
  await assert.rejects(() => identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI), { timeoutMs: 40, intervalMs: 10 }), (e) =>
    e instanceof IdentityIssuanceError && e.concordiumReason === 'timeout' && /Wait again with the same code_uri/.test(e.message));
});

test('waiting can be cancelled, before or during polling', async () => {
  const before = identityWithProviderReplies([PENDING_REPLY]);
  const aborted = AbortSignal.abort();
  await assert.rejects(() => before.identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI), { signal: aborted }),
    (e) => e instanceof IdentityIssuanceError && e.concordiumReason === 'cancelled');
  assert.equal(before.pollRequests.length, 0, 'no polling once already cancelled');

  const during = identityWithProviderReplies([PENDING_REPLY]);
  const controller = new AbortController();
  const waiting = during.identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI), { intervalMs: 50, signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(() => waiting, (e) => e instanceof IdentityIssuanceError && e.concordiumReason === 'cancelled');
});

test('brief network or HTTP failures while polling are tolerated', async () => {
  const { identity, pollRequests } = identityWithProviderReplies([new Error('ECONNRESET'), { httpStatus: 503 }, issuedReply()]);
  assert.equal((await identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI), FAST)).maxAccounts, 200);
  assert.equal(pollRequests.length, 3);
});

test('repeated failures while polling are reported', async () => {
  const { identity } = identityWithProviderReplies([new Error('ECONNRESET'), { httpStatus: 503 }, new Error('ETIMEDOUT')]);
  await assert.rejects(() => identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI), FAST), /ETIMEDOUT/);
});

test('an unexpected status from the provider is reported', async () => {
  const { identity } = identityWithProviderReplies([{ status: 'processing' }]);
  await assert.rejects(() => identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI), FAST), /unexpected status: "processing"/);
});

test('an issued identity in an unexpected format is the provider\'s error, and nothing is held', async () => {
  const { identity } = identityWithProviderReplies([{ status: 'done', token: { identityObject: { value: {} } } }]);
  await assert.rejects(() => identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI), FAST), (e) =>
    e instanceof IdentityIssuanceError && e.concordiumReason === 'provider-error' && e.reason === 'PROVIDER_ERROR' &&
    /unexpected format/.test(e.message));
  await assert.rejects(identity.exportIdentity(ISSUED_FOR), (e) => e.reason === 'IDENTITY_NOT_FOUND' && e.message === 'No identity is held for provider 0, identity 334563111: ' +
    'collect it (completeVerification), recover it (recover or recoverIdentity) or import it (importIdentity) first.');
});

test('invalid inputs are rejected before any request', async () => {
  const cases = [
    [ISSUED_FOR, 'https://wallet.example/return#code_uri=%2Fapi%2Fv1%2Fidentity%2Fabc', {}, /code_uri is not an absolute HTTP\(S\) URL/],
    [{ identityIndex: 0 }, replyWith(CODE_URI), {}, /An identity is referred to as \{ providerIndex, identityIndex \}/],
    [{ providerIndex: -1, identityIndex: 0 }, replyWith(CODE_URI), {}, /providerIndex is required/],
    [ISSUED_FOR, replyWith(CODE_URI), { timeoutMs: 0 }, /timeoutMs must be a positive number/],
    [ISSUED_FOR, replyWith(CODE_URI), { intervalMs: -1 }, /intervalMs must be a positive number/],
  ];
  for (const [ref, reply, options, expected] of cases) {
    const { identity, pollRequests } = identityWithProviderReplies([issuedReply()]);
    await assert.rejects(() => identity.completeVerification(ref, reply, options), expected);
    assert.equal(pollRequests.length, 0);
  }
});

test('the reply is read from the full return address, then the identity is collected', async () => {
  const { identity } = identityWithProviderReplies([PENDING_REPLY, issuedReply()]);
  const callback = `http://localhost:4000/callback#code_uri=${encodeURIComponent(CODE_URI)}`;
  assert.deepEqual((await identity.completeVerification(ISSUED_FOR, callback, FAST)).validTo, monthEnd('202709'));
});

test("a provider's error reply is reported without polling", async () => {
  const { identity, pollRequests } = identityWithProviderReplies([issuedReply()]);
  const error = encodeURIComponent(JSON.stringify({ error: { code: 'INVALID_REQUEST', detail: 'refused' } }));
  await assert.rejects(() => identity.completeVerification(ISSUED_FOR, `http://localhost:4000/callback#error=${error}`),
    (e) => e instanceof IdentityIssuanceError && e.concordiumReason === 'provider-error' && e.code === 'INVALID_REQUEST');
  assert.equal(pollRequests.length, 0);
});

test('dispose zeroes the identities held inside, and a disposed identity cannot wait', async () => {
  const { identity } = identityWithProviderReplies([issuedReply()]);
  await identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI), FAST);
  // Wiping the held bytes cannot be seen through the public API: this one test reads the held store directly.
  const held = identity._held._bytes.get(`${ISSUED_FOR.providerIndex}/${ISSUED_FOR.identityIndex}`);
  identity.dispose();
  assert.deepEqual(held, new Uint8Array(held.length), 'every byte that held the identity is now 0');
  await assert.rejects(() => identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI)), /The identity manager has been disposed/);
});

test('startVerification gives the reference that completeVerification takes, with the reply', async () => {
  const { identity } = identityWithProviderReplies([PENDING_REPLY, issuedReply()]);
  const started = await identity.startVerification({ provider: '0', identityIndex: ISSUED_FOR.identityIndex, returnUrl: 'http://localhost:4000/callback' });
  assert.deepEqual(started.identity, ISSUED_FOR);
  const callback = `http://localhost:4000/callback#code_uri=${encodeURIComponent(CODE_URI)}`;
  const summary = await identity.completeVerification(started.identity, callback, FAST);
  assert.deepEqual(summary.identity, ISSUED_FOR);
});

test('the reference is always needed: there is no remembered request to fall back on', async () => {
  const { identity, pollRequests } = identityWithProviderReplies([issuedReply()]);
  await identity.startVerification({ provider: '0', identityIndex: ISSUED_FOR.identityIndex, returnUrl: 'http://localhost:4000/callback' });
  await assert.rejects(() => identity.completeVerification(undefined, replyWith(CODE_URI)), (e) =>
    e.name === 'ValueError' && /An identity is referred to as \{ providerIndex, identityIndex \}/.test(e.message));
  assert.equal(pollRequests.length, 0);
});

test("a rejection by the provider, after verification started, is reported with the provider's words", async () => {
  // the testnet provider's reply when verification fails
  const { identity } = identityWithProviderReplies([PENDING_REPLY, { status: 'error', token: null, detail: 'Identity object has failed' }]);
  const started = await identity.startVerification({ provider: '0', identityIndex: ISSUED_FOR.identityIndex, returnUrl: 'http://localhost:4000/callback' });
  const callback = `http://localhost:4000/callback#code_uri=${encodeURIComponent(CODE_URI)}`;
  await assert.rejects(() => identity.completeVerification(started.identity, callback, FAST),
    (e) => e instanceof IdentityIssuanceError && e.concordiumReason === 'rejected' && e.detail === 'Identity object has failed');
});

test("the provider's error reply (as for proofs that do not verify) is reported without polling", async () => {
  const { identity, pollRequests } = identityWithProviderReplies([issuedReply()]);
  const started = await identity.startVerification({ provider: '0', identityIndex: ISSUED_FOR.identityIndex, returnUrl: 'http://localhost:4000/callback' });
  await assert.rejects(() => identity.completeVerification(started.identity, 'http://localhost:4000/callback#error=Invalid%20proofs', FAST),
    (e) => e instanceof IdentityIssuanceError && e.concordiumReason === 'provider-error' && e.detail === 'Invalid proofs');
  assert.equal(pollRequests.length, 0);
});
