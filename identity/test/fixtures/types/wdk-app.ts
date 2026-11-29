// Type-checked by test/unit/1-setup/types.test.mjs: a TypeScript app registers the module with WDK, as the README
// shows, and catches the module's errors by the proposed reason and Concordium's.
import WDK from '@tetherto/wdk';
import IdentityManagerConcordium, {
  IdentityProtocolConcordium, CONCORDIUM_TESTNET_IDENTITY_CONFIG, AccountCreationError, IdentityErrorReason,
  type IdentityReference, type VerificationStart,
} from '@concordium/wdk-identity-concordium';
import { ConcordiumGRPCWebClient } from '@concordium/web-sdk';

declare const identityProviders: any;
const node = new ConcordiumGRPCWebClient('https://grpc.testnet.concordium.com', 20000);
const wdk = new WDK('seed phrase')
  .registerIdentity('concordium', IdentityManagerConcordium, { ...CONCORDIUM_TESTNET_IDENTITY_CONFIG, identityProviders, node })
  .registerIdentityProtocol('concordium', 'concordium-id', IdentityProtocolConcordium);

async function journey(): Promise<void> {
  const identities = wdk.getIdentity('concordium');
  const start: VerificationStart = await identities.startVerification({ provider: '0', returnUrl: 'https://wallet.example/return' });
  const identity: IdentityReference = start.identity;
  try {
    await identities.createAccount(identity);
  } catch (e) {
    if (e instanceof AccountCreationError && e.reason === IdentityErrorReason.IDENTITY_EXPIRED && e.concordiumReason === 'identity-expired') return;
    throw e;
  }
}
void journey;
