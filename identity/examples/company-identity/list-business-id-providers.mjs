/**
 * Which identity providers issue company identities (Business ID), on testnet and mainnet. Read-only: it reads the
 * published provider lists and each chain's record of providers.
 *
 *   npm run example:company-providers
 *
 * The wallet-proxy's /v2/ip_info lists every provider, including the company ones; /v1/ip_info leaves those out, so a
 * wallet that wants to offer "verify your company" passes the /v2 list to the package. `getProviders` checks each
 * provider against the chain's record and says which ones issue company identities (`kind: 'company'`).
 *
 * Listing needs no identity: each network's identity manager here is made with a random seed that is never stored.
 */
import { randomBytes } from 'node:crypto';
import {
  IdentityManagerConcordium, CONCORDIUM_TESTNET_IDENTITY_CONFIG, CONCORDIUM_MAINNET_IDENTITY_CONFIG,
} from '@concordium/wdk-identity-concordium';
import { ConcordiumGRPCNodeClient, credentials } from '@concordium/web-sdk/nodejs';

const NETWORKS = {
  testnet: {
    list: 'https://wallet-proxy.testnet.concordium.com/v2/ip_info',
    node: 'grpc.testnet.concordium.com',
    config: CONCORDIUM_TESTNET_IDENTITY_CONFIG,
  },
  mainnet: {
    list: 'https://wallet-proxy.mainnet.concordium.software/v2/ip_info',
    node: 'grpc.mainnet.concordium.software',
    config: CONCORDIUM_MAINNET_IDENTITY_CONFIG,
  },
};

for (const [network, { list, node: host, config }] of Object.entries(NETWORKS)) {
  // The wallet fetches the list (the package never does) and hands it over, with its node connection.
  const identityProviders = await (await fetch(list)).json();
  const node = new ConcordiumGRPCNodeClient(host, 20000, credentials.createSsl());
  const identity = new IdentityManagerConcordium(randomBytes(64), { ...config, identityProviders, node });
  try {
    const providers = await identity.getProviders();
    console.log(`${network}:`);
    for (const p of providers) {
      const kind = p.kind === 'company' ? 'company (Business ID)' : 'person';
      console.log(`  ${p.id.padStart(2)}  ${p.name.padEnd(34)} ${kind}`);
    }
    const companies = providers.filter((p) => p.kind === 'company');
    console.log(`  → for a company: provider ${companies.map((p) => p.id).join(', ') || '(none)'}\n`);
  } finally {
    identity.dispose();
  }
}
