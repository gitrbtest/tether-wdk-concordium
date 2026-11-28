/**
 * Building and signing the credential that creates an account (src/account/credential.js), offline, from
 * the recorded testnet identity and network data. Nothing is sent.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as sdk from '@concordium/web-sdk';
import { buildAccountCredential } from '../../../src/account/credential.js';
import { ipInfoFixture, globalFixture } from '../../helpers.mjs';

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const IDENTITY_INDEX = 334563111; // the identity the recorded one was issued for, with provider 0
const idObject = JSON.parse(readFileSync(new URL('../../fixtures/identity-done.testnet.json', import.meta.url), 'utf8')).token.identityObject.value;
const provider = ipInfoFixture('testnet').find((entry) => entry.ipInfo.ipIdentity === 0);
const globalContext = globalFixture('testnet').value;
const hdWallet = () => sdk.ConcordiumHdWallet.fromSeedPhrase(PHRASE, 'Testnet');
const inAnHour = () => new Date(Date.now() + 3600_000);

const build = (options = {}) => buildAccountCredential({
  provider, globalContext, hdWallet: hdWallet(), idObject, identityIndex: IDENTITY_INDEX, credNumber: 0, expiry: inAnHour(), ...options,
});

test('the address is the one the SDK gives when it is handed the seed itself', async () => {
  const { address } = await build();
  const withSeed = sdk.createCredentialPayload({
    ipInfo: provider.ipInfo, globalContext, arsInfos: provider.arsInfos, idObject, revealedAttributes: [],
    seedAsHex: hdWallet().seedAsHex, net: 'Testnet', identityIndex: IDENTITY_INDEX, credNumber: 0,
  }, sdk.TransactionExpiry.fromDate(inAnHour()));
  assert.equal(address, sdk.getAccountAddress(withSeed.unsignedCdi.credId).toString());
  assert.equal(address, '3Z4WkEMb5msvBRPAZyneFcntHWqceHf7Q9JitSjBAegvQXSB5t'); // account 0 of this identity, exists on testnet
});

test('the signed credential, with the account key and nothing revealed; its bytes for the node carry the same', async () => {
  const expiry = inAnHour();
  const { credInfo, payload, transactionHash, expiryEpochSeconds, expiry: transactionExpiry } = await build({ expiry });
  assert.deepEqual(Object.keys(credInfo).sort(),
    ['arData', 'credId', 'credentialPublicKeys', 'ipIdentity', 'policy', 'proofs', 'revocationThreshold']);
  assert.equal(credInfo.ipIdentity, 0);
  assert.deepEqual(credInfo.credentialPublicKeys, {
    keys: { 0: { schemeId: 'Ed25519', verifyKey: hdWallet().getAccountPublicKey(0, IDENTITY_INDEX, 0).toString('hex') } },
    threshold: 1,
  });
  assert.deepEqual(credInfo.policy.revealedAttributes, {});
  assert.equal(credInfo.policy.createdAt, idObject.attributeList.createdAt);
  assert.equal(credInfo.policy.validTo, idObject.attributeList.validTo);
  assert.deepEqual(Object.keys(credInfo.proofs).sort(), ['challenge', 'commitments', 'credCounterLessThanMaxAccounts',
    'proofIdCredPub', 'proofIpSig', 'proofRegId', 'sig'], 'the proofs of the credential (made fresh each time)');
  assert.equal(credInfo.credId, 'aa4a1ab281ef406e7d8a0e3c6029b439225685444a7d34b22141dc9abdd0e4224bb8f0c06a50afe76c3cd1f1176715d8',
    'account 0\'s credential id (deterministic)');
  // The hash, worked out in plain JavaScript, is the one Concordium's SDK gives for the signed credential (the
  // signature is deterministic, so it can be made again here).
  const { getDeploymentDetails } = await import('@concordium/rust-bindings/wallet');
  const signature = await sdk.signCredentialTransaction({ unsignedCdi: credInfo, expiry: transactionExpiry },
    hdWallet().getAccountSigningKey(0, IDENTITY_INDEX, 0).toString('hex'));
  assert.equal(transactionHash,
    JSON.parse(getDeploymentDetails([signature], JSON.stringify(credInfo), BigInt(expiryEpochSeconds))).transactionHash);
  assert.equal(expiryEpochSeconds, Math.floor(expiry.getTime() / 1000));
  assert.equal(Number(transactionExpiry.expiryEpochSeconds), expiryEpochSeconds);
  // The bytes sent to the node are exactly this credential with its signature, as Concordium's SDK serializes it.
  assert.deepEqual(payload, new Uint8Array(sdk.serializeCredentialDeploymentPayload([signature], { unsignedCdi: credInfo, expiry: transactionExpiry })));
});

test('chosen attributes are revealed on the account, with the identity\'s values; no others', async () => {
  const { credInfo } = await build({ revealAttributes: ['countryOfResidence'] });
  assert.deepEqual(credInfo.policy.revealedAttributes, {
    countryOfResidence: idObject.attributeList.chosenAttributes.countryOfResidence,
  });
});

test('each account number under the identity is a different account', async () => {
  const [first, second] = [await build({ credNumber: 0 }), await build({ credNumber: 1 })];
  assert.equal(first.address, '3Z4WkEMb5msvBRPAZyneFcntHWqceHf7Q9JitSjBAegvQXSB5t');
  assert.equal(second.address, '3K1RwiwvRXSjLXCY6HURKiXSrxvCpGtahTkSioCdqsttwZ5EQf');
  assert.equal(second.credInfo.credId, 'b9640f7d3a901ac589819e70c7806aab5fab17e210afff9acb72afdf230971c0d129742ac5233fe7095ed5562e041550');
  assert.deepEqual(second.credInfo.credentialPublicKeys.keys[0].verifyKey, hdWallet().getAccountPublicKey(0, IDENTITY_INDEX, 1).toString('hex'));
});

test('the signing key is zeroed after use', async () => {
  const wallet = hdWallet();
  const handedOut = [];
  const spy = new Proxy(wallet, {
    get(target, name) {
      if (name !== 'getAccountSigningKey') return typeof target[name] === 'function' ? target[name].bind(target) : target[name];
      return (...args) => { const key = target.getAccountSigningKey(...args); handedOut.push(key); return key; };
    },
  });
  await build({ hdWallet: spy });
  assert.equal(handedOut.length, 1);
  assert.deepEqual([...handedOut[0]], new Array(handedOut[0].length).fill(0), 'every byte of the key is now 0');
});
