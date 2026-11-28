/**
 * Getting an identity from a provider: building the request and the link to the provider's verification
 * page, reading the provider's callback, and collecting the issued identity (checked to be this wallet's).
 * Internal: IdentityManagerConcordium is the public face and hands each call on to this.
 *
 *   createRequest ─► (user verifies in the browser) ─► collect: read the reply ─► wait for the identity ─► held
 */
import { ValueError } from '@tetherto/wdk-wallet'
import { IdentityIssuanceError, IdentityProviderError } from '../shared/errors.js'
import { requireIndex, requirePositive, requireRedirectUri, httpUrlOrNull, IDENTITY_INDEX_HINT } from '../shared/inputs.js'
import { buildIdentityRequest, issuanceLink, expectedIdCredPub } from './identity-request.js'
import { pollIdentityProvider, cancelledError, DEFAULT_TIMEOUT_MS, DEFAULT_INTERVAL_MS } from './identity-polling.js'
import { parseIdentityCallback } from './identity-callback.js'
import { identityContent, summaryOf } from './identity-object.js'
import { isSignedByProvider } from './identity-signature.js'

/** @typedef {import('../providers/identity-providers.js').default} IdentityProviders */
/** @typedef {import('../chain/chain-node.js').default} ChainNode */
/** @typedef {import('../shared/held-identities.js').default} HeldIdentities */
/** @typedef {import('../shared/cryptography.js').ConcordiumKeyDerivation} ConcordiumKeyDerivation */
/** @typedef {import('../shared/cryptography.js').ConcordiumCryptography} ConcordiumCryptography */

/**
 * What an IdentityIssuance works with.
 *
 * @typedef {Object} IdentityIssuanceCollaborators
 * @property {IdentityProviders} providers - The identity provider list, checked against the chain.
 * @property {ChainNode} node - The wallet's node connection.
 * @property {typeof fetch} fetch - The HTTP function for the providers.
 * @property {() => ConcordiumKeyDerivation | Promise<ConcordiumKeyDerivation>} hdWallet - Returns the key derivation for the wallet's
 *   seed (throws DisposalError once the seed is disposed).
 * @property {HeldIdentities} held - The identities held in memory.
 * @property {'Testnet' | 'Mainnet'} network - The network whose keys are derived.
 * @property {typeof isSignedByProvider} [isSigned] - The provider-signature check (default: isSignedByProvider).
 * @property {ConcordiumCryptography} cryptography - The cryptography steps in use (Concordium's SDK, or a plug-in's).
 */

/**
 * Getting an identity from a provider: the identity request and the provider's link, then the issued identity
 * collected and checked to be this wallet's and genuine before it is held. Internal.
 */
export default class IdentityIssuance {
  #providers
  #node
  #fetch
  #hdWallet
  #held
  #network
  #isSigned
  #cryptography // the cryptography steps in use (src/shared/cryptography.js)

  /**
   * Creates a new identity issuance.
   *
   * @param {IdentityIssuanceCollaborators} collaborators - What it works with.
   */
  constructor ({ providers, node, fetch, hdWallet, held, network, isSigned = isSignedByProvider, cryptography }) {
    this.#providers = providers
    this.#node = node
    this.#fetch = fetch
    this.#hdWallet = hdWallet
    this.#held = held
    this.#network = network
    this.#isSigned = isSigned
    this.#cryptography = cryptography
  }

  /**
   * Whether an identity is genuine: its provider's signature fits it exactly as it is (see identity-signature.js).
   * @param {object} content - the identity's content (identityContent)
   */
  async isGenuine (content, providerIndex, identityIndex) {
    return this.#isSigned({
      content,
      provider: await this.#providers.get(providerIndex),
      identityIndex,
      hdWallet: await this.#hdWallet(),
      globalContext: await this.#node.globalContext(),
      network: this.#network,
      cryptography: this.#cryptography
    })
  }

  // ---- Starting verification ----

  /** See IdentityManagerConcordium.startVerification. */
  async createRequest ({ providerIndex, identityIndex, redirectUri } = {}) {
    requireIndex(providerIndex, 'providerIndex')
    requireIndex(identityIndex, 'identityIndex', IDENTITY_INDEX_HINT)
    requireRedirectUri(redirectUri)

    const provider = await this.#providers.get(providerIndex)
    if (!provider.issuanceStart) {
      throw new IdentityProviderError(
        `Identity provider ${providerIndex} publishes no issuance address on this network.`, providerIndex)
    }
    const globalContext = await this.#node.globalContext()
    const idObjectRequest = await buildIdentityRequest({ provider, globalContext, hdWallet: await this.#hdWallet(), identityIndex, cryptography: this.#cryptography })
    return { issuanceUrl: issuanceLink(provider.issuanceStart, idObjectRequest, redirectUri), providerIndex, identityIndex }
  }

  // ---- Collecting the issued identity ----

  /**
   * Reads the provider's reply from the return address (see identity-callback.js), then collects the identity it
   * points to: IdentityManagerConcordium.completeVerification.
   */
  async collect (callbackUrl, options = {}) {
    const { codeUri } = parseIdentityCallback(callbackUrl)
    return this.#waitForIdentity(codeUri, options)
  }

  /** The idCredPub an identity for this seed, provider and identity index must carry. */
  async expectedIdCredPub (providerIndex, identityIndex) {
    const provider = await this.#providers.get(providerIndex)
    const globalContext = await this.#node.globalContext()
    return expectedIdCredPub({ provider, globalContext, hdWallet: await this.#hdWallet(), identityIndex, cryptography: this.#cryptography })
  }

  /** Collects the issued identity from its code_uri: waits until the provider has issued (or refused) it. */
  async #waitForIdentity (codeUri, options) {
    const { pollUrl, providerIndex, identityIndex, timeoutMs, intervalMs, signal } = this.#checkWaitOptions(codeUri, options)
    const ownersIdCredPub = await this.expectedIdCredPub(providerIndex, identityIndex)
    const reply = await pollIdentityProvider({ fetch: this.#fetch, url: pollUrl, timeoutMs, intervalMs, signal })
    if (reply.status === 'error') {
      throw new IdentityIssuanceError(
        `The identity provider did not issue the identity${reply.detail ? `: ${reply.detail}` : '.'}`,
        { concordiumReason: 'rejected', detail: reply.detail || undefined })
    }
    return await this.#checkAndKeep(reply.token?.identityObject, { providerIndex, identityIndex, ownersIdCredPub })
  }

  /** Check the wait's inputs before any network call. */
  #checkWaitOptions (codeUri, { providerIndex, identityIndex, timeoutMs = DEFAULT_TIMEOUT_MS, intervalMs = DEFAULT_INTERVAL_MS, signal } = {}) {
    const pollUrl = httpUrlOrNull(codeUri)
    if (!pollUrl) throw new ValueError('codeUri must be an absolute HTTP(S) URL.')
    requireIndex(providerIndex, 'providerIndex')
    requireIndex(identityIndex, 'identityIndex', 'the identity number the request was made for.')
    requirePositive(timeoutMs, 'timeoutMs')
    requirePositive(intervalMs, 'intervalMs')
    if (signal?.aborted) throw cancelledError()
    return { pollUrl, providerIndex, identityIndex, timeoutMs, intervalMs, signal }
  }

  /** Check an issued identity is this wallet's and genuine, hold it, and return its summary. */
  async #checkAndKeep (identityObject, { providerIndex, identityIndex, ownersIdCredPub }) {
    const content = identityContent(identityObject, 'The identity provider returned an identity in an unexpected format.',
      (message) => new IdentityIssuanceError(message, { concordiumReason: 'provider-error' }))
    if (content.preIdentityObject.idCredPub !== ownersIdCredPub) {
      throw new IdentityIssuanceError(
        `The issued identity does not belong to this wallet for provider ${providerIndex}, identity ${identityIndex}.`,
        { concordiumReason: 'not-yours' })
    }
    if (!await this.isGenuine(content, providerIndex, identityIndex)) {
      throw new IdentityIssuanceError(`The identity collected for provider ${providerIndex}, identity ${identityIndex}, is ` +
        'not as its provider issued it: its signature does not fit (a forged or changed identity).', { concordiumReason: 'not-genuine' })
    }
    this.#held.hold(providerIndex, identityIndex, identityObject)
    return summaryOf(content, providerIndex, identityIndex)
  }
}
