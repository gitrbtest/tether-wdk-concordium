/**
 * Concordium's identity protocol for WDK: proving facts to websites from an account. A WDK app registers it with
 * `wdk.registerIdentityProtocol`; WDK builds it for an account with the chain's identity manager (a
 * `IdentityManagerConcordium`), which holds the account's identity.
 *
 *   account.getIdentityProtocol('concordium-id')
 *     │  WDK passes the account and the identity manager
 *     ▼
 *   describeRequest(request)  describeProofRequest + describeProofContext: what the website asks, for the consent screen
 *   prove(request)            the account's path '<provider>/<identity>/<account>' → the manager proves from that account
 */
import { IdentityProtocol, IdentityError, IdentityErrorReason } from '@tetherto/wdk-wallet/protocols'
import { describeProofRequest, describeProofContext } from './proofs/proof-request.js'
import IdentityManagerConcordium from './identity-manager-concordium.js'

/** @typedef {import('@tetherto/wdk-wallet/protocols').ProofRequestDescription} ProofRequestDescription */
/** @typedef {import('./proofs/proof-request.js').AnyProofRequest} AnyProofRequest */
/** @typedef {import('./identity-manager-concordium.js').ConcordiumIdentityReference} ConcordiumIdentityReference */
/** @typedef {import('@concordium/web-sdk').VerifiablePresentationV1} ConcordiumPresentation */

/**
 * Reads an account's path, '<providerIndex>/<identityIndex>/<credNumber>', as the Concordium wallet module gives it.
 *
 * @param {string} path - The account's path.
 * @returns {{ identity: ConcordiumIdentityReference, credNumber: number }} The account's identity and number.
 * @throws {IdentityError} With reason IDENTITY_NOT_FOUND if it is not a Concordium account path.
 */
function readPath (path) {
  const parts = String(path ?? '').split('/')
  const numbers = parts.map(Number)
  if (parts.length !== 3 || !numbers.every(Number.isSafeInteger)) {
    throw new IdentityError(`Not a Concordium account path: ${JSON.stringify(path)} (expected '<provider>/<identity>/<account>').`,
      { reason: IdentityErrorReason.IDENTITY_NOT_FOUND })
  }
  const [providerIndex, identityIndex, credNumber] = numbers
  return { identity: { providerIndex, identityIndex }, credNumber }
}

/**
 * Concordium's identity protocol: proving facts to websites from an account, with the identity the account was
 * created from (held by `IdentityManagerConcordium`).
 *
 * @example
 * wdk.registerIdentityProtocol('concordium', 'concordium-id', IdentityProtocolConcordium)
 * const account = await wdk.getAccountByPath('concordium', '0/0/0')
 * const proof = await account.getIdentityProtocol('concordium-id').prove(question)
 */
export default class IdentityProtocolConcordium extends IdentityProtocol {
  /**
   * Describes a website's request for the user's consent, without answering it.
   *
   * @param {AnyProofRequest} request - The website's question (Concordium's VerificationRequestV1), as it arrived.
   * @returns {Promise<ProofRequestDescription>} Who asks and why, as the question says, and what it asks, in plain words.
   * @throws {ProofError} If the question is not valid.
   */
  async describeRequest (request) {
    const { website, purpose } = describeProofContext(request)
    const asks = describeProofRequest(request).flatMap((part) => part.asks.map(({ kind, attribute, text }) => ({
      kind: kind === 'reveal' ? 'reveal' : 'prove', attribute, text
    })))
    return { ...(website ? { requester: website } : {}), ...(purpose ? { purpose } : {}), asks }
  }

  /**
   * Proves facts to a website from this account (the answer names the account), with the identity the identity
   * manager holds for it. Signing is not needed, so a read-only account can prove too.
   *
   * @param {AnyProofRequest} request - The website's question (Concordium's VerificationRequestV1), as it arrived.
   * @returns {Promise<ConcordiumPresentation>} The answer, for the website to check.
   * @throws {IdentityError} With reason IDENTITY_NOT_FOUND if no Concordium identity manager is registered, or the
   *   account's path is not a Concordium path.
   * @throws {DisposalError} If the identity manager has been disposed.
   * @throws {ProofError} If the question is not valid, or the account's identity cannot prove it.
   */
  async prove (request) {
    if (!(this._identityManager instanceof IdentityManagerConcordium)) {
      throw new IdentityError('No Concordium identity manager: register one with wdk.registerIdentity first.',
        { reason: IdentityErrorReason.IDENTITY_NOT_FOUND })
    }
    const { identity, credNumber } = readPath(this._account.path)
    return this._identityManager.prove(identity, request, { credNumber })
  }
}
