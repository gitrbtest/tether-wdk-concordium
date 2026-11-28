/**
 * ConcordiumOnboarding — DEV / TESTNET UTILITY (not the production path)
 * -------------------------------------------------------------------
 * Creates on-chain Concordium accounts by driving an identity provider's HTTP
 * flow directly (identity request -> issuance -> credential deployment).
 *
 * IMPORTANT — this is NOT how production onboarding works. In production,
 * account creation goes through the Concordium **ID App** (@concordium/id-app-sdk),
 * an app-layer flow (browser/mobile popup + WalletConnect) that a headless Node
 * library cannot drive. In production, WDK's onboarding role is limited to:
 *   - exposing the account's public key (WalletAccountConcordium.keyPair /
 *     ConcordiumHdWallet.getAccountPublicKey), and
 *   - recovering existing accounts from explicit identity coordinates through
 *     node credential-ID lookup.
 *
 * Internal test setup only; instantiate directly with a manager.
 *
 * The flow has an unavoidable interactive step (the user verifies with the
 * provider in a browser), so it is split into three calls:
 *
 *   1. createIdentityRequest(opts)  -> { issuanceUrl, identityIndex, ... }
 *        Open issuanceUrl in a browser; the provider redirects to your
 *        redirect_uri with "#code_uri=..." on completion.
 *   2. retrieveIdentity(callbackUrl) -> identityObject
 *        Polls the provider until the identity is issued.
 *   3. createAccount({ identityObject, identityIndex, ... }) -> { address }
 *        Deploys the credential; the account then exists on-chain.
 */

import * as sdk from '@concordium/web-sdk'
import { validateIdentityCoordinates } from '../../src/identity-coordinates.js'

export default class ConcordiumOnboarding {
  /** @param {import('../../src/WalletManagerConcordium.js').default} manager */
  constructor (manager, walletProxy = process.env.WALLET_PROXY || 'https://wallet-proxy.testnet.concordium.com') {
    this._m = manager
    this._proxy = walletProxy.replace(/\/+$/, '')
  }

  get _network () { return this._m._ccd.derivationNetwork }
  get _seedHex () { return this._m._seedHex }
  get _walletProxy () { return this._proxy }

  async _ctx () {
    return {
      sdk,
      client: await this._m._getClient(),
      global: await this._m._getGlobal()
    }
  }

  /** List the identity providers available on this network. */
  async listIdentityProviders () {
    const list = await (await fetch(this._walletProxy + '/v0/ip_info')).json()
    return list.map((e) => ({
      index: e.ipInfo?.ipIdentity,
      name: e.ipInfo?.ipDescription?.name
    }))
  }

  async _provider (providerIndex) {
    const list = await (await fetch(this._walletProxy + '/v0/ip_info')).json()
    return list.find((x) => x.ipInfo?.ipIdentity === providerIndex) ?? list[0]
  }

  /**
   * Step 1: build the identity request and the browser issuance URL.
   */
  async createIdentityRequest ({
    providerIndex,
    identityIndex,
    arThreshold,
    redirectUri = 'http://localhost:4000/callback'
  } = {}) {
    validateIdentityCoordinates(providerIndex, identityIndex)
    const { sdk, global } = await this._ctx()
    const entry = await this._provider(providerIndex)
    const { ipInfo, arsInfos, metadata } = entry

    const wallet = sdk.ConcordiumHdWallet.fromHex(this._seedHex, this._network)
    const idCredSec = toHex(wallet.getIdCredSec(providerIndex, identityIndex))
    const prfKey = toHex(wallet.getPrfKey(providerIndex, identityIndex))
    const blindingRandomness = toHex(wallet.getSignatureBlindingRandomness(providerIndex, identityIndex))
    const arThresholdFinal = arThreshold ?? Math.max(1, Object.keys(arsInfos).length - 1)

    const idRequest = sdk.createIdentityRequestWithKeys({
      ipInfo,
      globalContext: global,
      arsInfos,
      arThreshold: arThresholdFinal,
      idCredSec,
      prfKey,
      blindingRandomness
    })

    // v1 request must go to the v1 endpoint; state is WRAPPED under idObjectRequest.
    const issuanceStart = (metadata?.issuanceStart ||
      'https://id-service.testnet.concordium.com/api/v1/identity')
    const params = new URLSearchParams({
      state: JSON.stringify({ idObjectRequest: idRequest }),
      response_type: 'code',
      scope: 'identity',
      redirect_uri: redirectUri
    })
    return {
      providerIndex,
      identityIndex,
      issuanceUrl: issuanceStart + '?' + params.toString()
    }
  }

  /**
   * Step 2: poll the provider (via the code_uri in the browser callback) until
   * the identity object is issued.
   * @param {string} callbackUrlOrCodeUri  the full redirect URL (with #code_uri=)
   */
  async retrieveIdentity (callbackUrlOrCodeUri, { timeoutMs = 180000, intervalMs = 3000 } = {}) {
    const codeUri = extractCodeUri(callbackUrlOrCodeUri)
    if (!codeUri) throw new Error('No code_uri found in the provided callback URL.')
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const r = await (await fetch(codeUri)).json()
      if (r.status === 'done') return r.token?.identityObject ?? r.token
      if (r.status === 'error') throw new Error('Identity issuance failed: ' + (r.detail || ''))
      await sleep(intervalMs)
    }
    throw new Error('Timed out waiting for the identity to be issued.')
  }

  /**
   * Step 3: create the on-chain account by deploying a credential from the
   * issued identity object. Submits the deployment, waits for it to finalize,
   * and confirms an account was actually created before returning.
   * @returns {Promise<{address: string, providerIndex: number, identityIndex: number, credNumber: number}>}
   * @throws {Error} If submission is rejected by the node, or the deployment does
   *   not finalize as an account creation (i.e. the account was not created).
   */
  async createAccount ({
    identityObject,
    providerIndex,
    identityIndex,
    credNumber = 0,
    revealedAttributes = []
  } = {}) {
    validateIdentityCoordinates(providerIndex, identityIndex)
    const { sdk, client, global } = await this._ctx()
    const entry = await this._provider(providerIndex)

    const credInput = {
      ipInfo: entry.ipInfo,
      globalContext: global,
      arsInfos: entry.arsInfos,
      idObject: identityObject.value ?? identityObject,
      revealedAttributes,
      seedAsHex: this._seedHex,
      net: this._network,
      identityIndex,
      credNumber
    }

    const expiryDate = new Date(Date.now() + 3600_000)
    const expiry = sdk.TransactionExpiry.fromDate(expiryDate)

    const credentialDeployment = sdk.createCredentialPayload(credInput, expiry)

    const wallet = sdk.ConcordiumHdWallet.fromHex(this._seedHex, this._network)
    const signingKey = wallet.getAccountSigningKey(providerIndex, identityIndex, credNumber)
    const signatures = [await sdk.signCredentialTransaction(credentialDeployment, signingKey)]

    const address = sdk.getAccountAddress(credentialDeployment.unsignedCdi.credId).toString()
    const payload = sdk.serializeCredentialDeploymentPayload(signatures, credentialDeployment)

    // Submit, then WAIT for finalization and confirm the account was actually
    // created. On success a credential deployment finalizes as an AccountCreation
    // summary; anything else means the deployment did not create an account, and
    // the caller must know rather than receive an address that doesn't exist.
    // (A submission the node rejects outright throws here as well.)
    const hash = await client.sendCredentialDeploymentTransaction(payload, expiry)
    const { summary } = await client.waitForTransactionFinalization(hash)
    if (summary?.type !== sdk.TransactionSummaryType.AccountCreation) {
      throw new Error(
        `Credential deployment ${hash.toString()} did not create account ${address} ` +
        `(finalized as "${summary?.type ?? 'unknown'}").`
      )
    }

    return { address, providerIndex, identityIndex, credNumber }
  }
}

function toHex (x) {
  if (typeof x === 'string') return x
  if (x instanceof Uint8Array || Buffer.isBuffer(x)) return Buffer.from(x).toString('hex')
  return x
}

function extractCodeUri (arg) {
  if (!arg) return null
  if (typeof arg === 'string' && arg.includes('code_uri=')) {
    const frag = arg.split('#')[1] ?? arg.split('?')[1] ?? ''
    return new URLSearchParams(frag).get('code_uri')
  }
  return arg // assume a raw code_uri was passed
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
