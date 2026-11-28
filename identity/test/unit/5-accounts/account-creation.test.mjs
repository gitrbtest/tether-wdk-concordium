/**
 * IdentityManagerConcordium.createAccount: the checks made before anything is sent, "already exists", several
 * accounts, revealed attributes, and the whole path to a final account. Uses the recorded testnet identity
 * and a pretend node; nothing is sent anywhere.
 */
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  IdentityManagerConcordium,
  AccountCreationError,
  CONCORDIUM_TESTNET_IDENTITY_CONFIG,
} from '@concordium/wdk-identity-concordium';
import { hasExpired } from '../../../src/issuance/identity-object.js';
import { testnetConfig, recordedNode, IdentityManagerWithoutSignatureCheck, replyWith } from '../../helpers.mjs';

const TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const CODE_URI = 'https://id-service.testnet.concordium.com/api/v1/identity/51cf6074722e6685934b4d06fba5baf0045d1d8130ead5ba7fac04dabff9ba3a';
const ISSUED_FOR = { providerIndex: 0, identityIndex: 334563111 };
/** Account 0 of the recorded identity (it also exists on testnet, created before this work). */
const ACCOUNT_0 = '3Z4WkEMb5msvBRPAZyneFcntHWqceHf7Q9JitSjBAegvQXSB5t';
const issuedReply = () => JSON.parse(readFileSync(new URL('../../fixtures/identity-done.testnet.json', import.meta.url), 'utf8'));
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

/**
 * A IdentityManagerConcordium holding the recorded identity, with a pretend node (see recordedNode in helpers.mjs):
 * `exists` answers the account lookup (true, false, or an Error: the node unreachable), `send` the sending,
 * `statuses` the status checks. `editIdentity` can change the identity before it is collected (e.g. its validTo).
 * `node` records what was asked of it; `sent()` lists the credentials sent.
 */
async function identityHolding({ exists = false, send, statuses, editIdentity } = {}) {
  const fetch = async (url) => {
    if (url !== CODE_URI) throw new Error(`no network in this test: ${url}`);
    const reply = issuedReply();
    if (editIdentity) reply.token.identityObject = editIdentity(reply.token.identityObject);
    return json(200, reply);
  };
  const node = recordedNode('testnet', { accountExists: () => exists, send, statuses });
  const identity = new (editIdentity ? IdentityManagerWithoutSignatureCheck : IdentityManagerConcordium)(TEST_PHRASE, { ...testnetConfig({ node }), fetch });
  await identity.completeVerification(ISSUED_FOR, replyWith(CODE_URI), { intervalMs: 1 });
  return { identity, node, sent: () => node.sent };
}

/** Whether the sent credential bytes reveal the country of residence "DK" (attribute 4, length 2, "D", "K"). */
const revealsCountryDK = (payload) => {
  const look = [4, 2, 0x44, 0x4b];
  for (let i = 0; i + look.length <= payload.length; i++) if (look.every((b, j) => payload[i + j] === b)) return true;
  return false;
};
// Account 0 unless a test names another (without index, createAccount takes the next free one, as nextCredNumber gives it).
const create = (identity, options = {}) => identity.createAccount(ISSUED_FOR, { index: 0, intervalMs: 1, ...options });
const rejectsWith = (promise, reason, check = () => true) => assert.rejects(promise, (e) => {
  assert.ok(e instanceof AccountCreationError, e.message);
  assert.equal(e.concordiumReason, reason, e.message);
  return check(e) !== false;
});

test('an account is created from the held identity: sent, final, and its address returned', async () => {
  const { identity, sent } = await identityHolding();
  const account = await create(identity);
  assert.equal(account.address, ACCOUNT_0);
  assert.deepEqual({ ...account, transactionHash: undefined }, {
    ...ISSUED_FOR, credNumber: 0, path: '0/334563111/0', address: ACCOUNT_0, created: true, transactionHash: undefined, blockHash: 'b1'.repeat(32),
  });
  // The hash names exactly what was sent: SHA-256 of the block item (kind 1, the expiry as 8 bytes, the credential).
  // (The credential itself is checked in credential.test.mjs.)
  assert.equal(sent().length, 1, 'sent once');
  const [{ payload, expiry }] = sent();
  const expiryBytes = Buffer.alloc(8);
  expiryBytes.writeBigUInt64BE(expiry.expiryEpochSeconds);
  assert.equal(account.transactionHash, createHash('sha256').update(Buffer.concat([Buffer.from([1]), expiryBytes, payload])).digest('hex'));
  assert.equal(revealsCountryDK(payload), false, 'nothing revealed by default');
});

test('an account that already exists is returned, and nothing is sent', async () => {
  const { identity, sent } = await identityHolding({ exists: true });
  assert.deepEqual(await create(identity), { ...ISSUED_FOR, credNumber: 0, path: '0/334563111/0', address: ACCOUNT_0, created: false });
  assert.equal(sent().length, 0);
});

test('several accounts under one identity: each account number has its own address', async () => {
  const { identity } = await identityHolding();
  const second = await create(identity, { index: 1 });
  assert.equal(second.credNumber, 1);
  assert.equal(second.path, '0/334563111/1', "the path the wallet package's getAccountByPath takes");
  assert.equal(second.address, '3K1RwiwvRXSjLXCY6HURKiXSrxvCpGtahTkSioCdqsttwZ5EQf', 'account 1 of this identity');
});

test('an account number not below maxAccounts is refused before anything is sent', async () => {
  const { identity, node } = await identityHolding();
  await rejectsWith(create(identity, { index: 200 }), 'max-accounts', (e) => /200 accounts/.test(e.message));
  assert.deepEqual([node.accountsAsked.length, node.sent.length], [0, 0], 'nothing asked, nothing sent');
});

test('chosen attributes are revealed; an attribute the identity does not hold is refused before sending', async () => {
  const { identity, sent } = await identityHolding();
  await create(identity, { revealAttributes: ['countryOfResidence', 'countryOfResidence'] });
  assert.equal(revealsCountryDK(sent()[0].payload), true, 'the country of residence (DK) is shown on the account');

  const other = await identityHolding();
  await rejectsWith(create(other.identity, { revealAttributes: ['favouriteColour'] }), 'unknown-attribute',
    (e) => e.detail === 'favouriteColour');
  assert.equal(other.sent().length, 0);
});

test('an expired identity is refused before anything is sent', async () => {
  const expired = (identityObject) => {
    identityObject.value.attributeList.validTo = '202509';
    return identityObject;
  };
  const { identity, node } = await identityHolding({ editIdentity: expired });
  await rejectsWith(create(identity), 'identity-expired', (e) => /2025-09/.test(e.message));
  assert.deepEqual([node.accountsAsked.length, node.sent.length], [0, 0], 'nothing asked, nothing sent');
});

test('an identity is valid until the end of its validTo month', () => {
  const identity = { attributeList: { validTo: '202610' } };
  assert.equal(hasExpired(identity, new Date(Date.UTC(2026, 9, 31, 23, 59))), false); // 31 Oct 2026
  assert.equal(hasExpired(identity, new Date(Date.UTC(2026, 10, 1))), true);         // 1 Nov 2026
  assert.equal(hasExpired(identity, new Date(Date.UTC(2025, 11, 31))), false);        // Dec 2025
});

test('a node that cannot say whether the account exists stops it before sending', async () => {
  const unreachable = Object.assign(new Error('connection refused'), { name: 'RpcError', code: 'UNAVAILABLE' });
  const { identity, sent } = await identityHolding({ exists: unreachable });
  await rejectsWith(create(identity), 'node', (e) => e.address === ACCOUNT_0 && /connection refused/.test(e.detail));
  assert.equal(sent().length, 0);
});

test('a refusal while sending is reported with the account and the reason', async () => {
  const refused = Object.assign(new Error('Credential deployment rejected'), { name: 'RpcError', code: 'INVALID_ARGUMENT' });
  const { identity } = await identityHolding({ send: refused });
  await rejectsWith(create(identity), 'rejected', (e) => e.address === ACCOUNT_0);
});

test('after a restart: import the exported identity in a new object, then create the account', async () => {
  const first = await identityHolding();
  const kept = await first.identity.exportIdentity(ISSUED_FOR); // what the wallet keeps, its own way
  first.identity.dispose();

  const restarted = new IdentityManagerConcordium(TEST_PHRASE, {
    ...testnetConfig(), fetch: async (url) => { throw new Error(`no network in this test: ${url}`); },
  });
  await restarted.importIdentity(kept);
  assert.equal((await create(restarted)).address, ACCOUNT_0);
});

test('clear errors: no identity held, bad inputs, a disposed identity', async () => {
  const empty = new IdentityManagerConcordium(TEST_PHRASE, { ...testnetConfig(), fetch: async () => { throw new Error('no network'); } });
  await assert.rejects(create(empty), /No identity is held for provider 0, identity 334563111/);
  await assert.rejects(create(empty, { index: -1 }), /credNumber/);
  // No account number: the identity is needed first; the next free one is not looked up without it.
  await assert.rejects(empty.createAccount(ISSUED_FOR), /No identity is held for provider 0, identity 334563111/);
  let lookups = 0;
  const counting = new IdentityManagerConcordium(TEST_PHRASE, {
    ...testnetConfig({ node: recordedNode('testnet', { accountExists: () => { lookups++; return false; } }) }),
    fetch: async () => { throw new Error('no network'); },
  });
  await assert.rejects(counting.createAccount(ISSUED_FOR), (e) => e.reason === 'IDENTITY_NOT_FOUND');
  assert.equal(lookups, 0, 'no account is looked up on chain for an identity that is not held');
  counting.dispose();
  await assert.rejects(empty.createAccount({ providerIndex: 0 }, { index: 0 }), /identityIndex is required/);
  await assert.rejects(create(empty, { revealAttributes: 'dob' }), /revealAttributes/);
  empty.dispose();
  await assert.rejects(create(empty), /disposed/);
});
