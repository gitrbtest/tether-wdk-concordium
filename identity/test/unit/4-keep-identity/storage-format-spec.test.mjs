/**
 * docs/storage-format.md is exact: an independent reader written from the document alone (not the package's code)
 * reads the test vector (the golden file), and checks its ownership the way the document says, with Concordium's SDK.
 * If the code or the document changes and they disagree, this fails.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as sdk from '@concordium/web-sdk';
import { ipInfoFixture, globalFixture } from '../../helpers.mjs';

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const fixture = (name) => readFileSync(new URL(`../../fixtures/${name}`, import.meta.url));

test('the test vector reads as documented: the fields, and the identity as the provider issued it', () => {
  const text = fixture('golden/identity-plain-v1.json').toString('utf8');
  assert.equal(text.length, 13931, 'the documented size');
  const record = JSON.parse(text);
  assert.deepEqual(Object.keys(record), ['format', 'v', 'network', 'providerIndex', 'identityIndex', 'identityObject']);
  assert.deepEqual([record.format, record.v, record.network, record.providerIndex, record.identityIndex],
    ['concordium-wdk-identity', 1, 'testnet', 0, 334563111]);
  assert.deepEqual(record.identityObject, JSON.parse(fixture('identity-done.testnet.json')).token.identityObject);
});

test('as documented, it is not encrypted: the person\'s details are readable in the text', () => {
  const text = fixture('golden/identity-plain-v1.json').toString('utf8');
  // The details, in plain JSON: anyone with the text can read them.
  assert.deepEqual(JSON.parse(text).identityObject.value.attributeList.chosenAttributes, { countryOfResidence: 'DK', dob: '19700101', firstName: 'John', idDocExpiresAt: '20300101',
    idDocIssuedAt: '20200101', idDocIssuer: 'DK', idDocNo: '12345', idDocType: '1', lastName: 'Doe', nationalIdNo: 'N-1234',
    nationality: 'DK', sex: '0', taxIdNo: 'T-1234' });
});

test('the documented ownership check: idCredPub is the public key the seed phrase gives for the provider and identity', () => {
  const record = JSON.parse(fixture('golden/identity-plain-v1.json').toString('utf8'));
  const hdWallet = sdk.ConcordiumHdWallet.fromSeedPhrase(PHRASE, 'Testnet');
  const provider = ipInfoFixture('testnet').find((p) => p.ipInfo.ipIdentity === record.providerIndex);
  const idCredSec = hdWallet.getIdCredSec(record.providerIndex, record.identityIndex).toString('hex');
  const ours = sdk.createIdentityRecoveryRequestWithKeys({
    ipInfo: provider.ipInfo, globalContext: globalFixture('testnet').value, idCredSec, timestamp: 0,
  }).value.idCredPub;
  assert.equal(ours, '92dce92be3ab71e575e4ce0830ecadc9edece8558954cf5c8c443c3925d1b1fee11b6899871f62e322ca9df618977d39');
  assert.equal(record.identityObject.value.preIdentityObject.idCredPub, ours, 'this seed phrase\'s identity');

  const other = sdk.ConcordiumHdWallet.fromSeedPhrase('zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong', 'Testnet');
  const theirs = sdk.createIdentityRecoveryRequestWithKeys({
    ipInfo: provider.ipInfo, globalContext: globalFixture('testnet').value,
    idCredSec: other.getIdCredSec(record.providerIndex, record.identityIndex).toString('hex'), timestamp: 0,
  }).value.idCredPub;
  assert.equal(theirs, '8b7c03266977c75cae72d42ce5b46cc832949e18f4b69a7960f9b25b543677249a3b4e76a283d30d144b853e0e721fcd',
    'another seed phrase gives another key, so its check fails');
});
