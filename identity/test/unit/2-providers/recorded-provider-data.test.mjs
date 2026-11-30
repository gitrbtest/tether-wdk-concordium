/**
 * The recorded wallet-proxy data (provider lists and cryptographic parameters)
 * has the shape this package relies on; no external services. If a re-capture
 * (`npm run fixtures`) breaks one of these, the published data has changed
 * shape: review it before changing the code.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ipInfoFixture, globalFixture } from '../../helpers.mjs';

/** The recorded providers (v1 list): index, name, number of anonymity revokers, issuance and recovery addresses. */
const RECORDED_PROVIDERS = {
  testnet: [
    [0, 'Concordium testnet IP', 3, 'https://id-service.testnet.concordium.com/api/v1/identity',
      'https://id-service.testnet.concordium.com/api/v1/recover'],
    [3, 'Digital Trust Solutions TestNet', 3, 'https://concordium.staging.digitaltrustsolutions.nl/entry/v1/stg',
      'https://concordium.staging.digitaltrustsolutions.nl/api/concordium-recovery/v1'],
    [5, 'Dataspike', 3, 'https://api.dataspike.io/api/concordium/testnet/identity',
      'https://api.dataspike.io/api/concordium/testnet/recovery'],
  ],
  mainnet: [
    [2, 'Digital Trust Solutions', 3, 'https://concordium.digitaltrustsolutions.nl/entry/v1/prod',
      'https://concordium.digitaltrustsolutions.nl/api/concordium-recovery/v1'],
    [1, 'Notabene', 3, 'https://idiss.notabene.id/idiss/authorize/v1', 'https://idiss.notabene.id/idiss/recover'],
  ],
};

for (const network of ['testnet', 'mainnet']) {
  test(`${network}: the recorded providers, with their revokers and published addresses`, () => {
    const list = ipInfoFixture(network).map((entry) => [entry.ipInfo.ipIdentity, entry.ipInfo.ipDescription.name,
      Object.keys(entry.arsInfos).length, entry.metadata.issuanceStart, entry.metadata.recoveryStart]);
    assert.deepEqual(list, RECORDED_PROVIDERS[network]);
  });
}

for (const network of ['testnet', 'mainnet']) {
  test(`${network}: the cryptographic parameters carry what an identity request is built against`, () => {
    const { v, value } = globalFixture(network);
    assert.equal(v, 0, 'versioned response, version 0');
    assert.equal(value.genesisString, { testnet: 'Concordium Testnet Version 5', mainnet: 'Concordium Mainnet Genesis Version 1' }[network]);
    assert.equal(value.onChainCommitmentKey.length, 192, 'the commitment key, hex');
    assert.equal(value.bulletproofGenerators.length, 49160, 'the bulletproof generators, hex');
  });
}
