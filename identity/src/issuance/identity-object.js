/**
 * Small helpers about an issued identity as the provider returns it (`{ v, value: { preIdentityObject,
 * attributeList, signature } }`), and the label it is held under inside IdentityManagerConcordium.
 */
import { IdentityError, IdentityErrorReason } from '@tetherto/wdk-wallet/identity'

/** The label an identity is held under inside IdentityManagerConcordium, e.g. "0/334563111" (provider 0, identity index 334563111). */
export const providerIdentityLabel = (providerIndex, identityIndex) => `${providerIndex}/${identityIndex}`

/**
 * The content of an issued identity (without its version wrapper), checked to have the parts an issued identity has.
 *
 * @param {Record<string, unknown>} identityObject - The identity, as the provider returns it.
 * @param {string} problem - The error's message if it does not have them.
 * @param {(message: string) => Error} [makeError] - Makes the error (default: an IdentityError PROVIDER_ERROR).
 * @returns {Record<string, unknown>} The identity's content.
 * @throws {IdentityError} If it does not have the parts (or the error `makeError` makes).
 */
export function identityContent (identityObject, problem,
  makeError = (message) => new IdentityError(message, { reason: IdentityErrorReason.PROVIDER_ERROR })) {
  const content = identityObject?.value ?? identityObject
  if (!content?.preIdentityObject || !content?.attributeList || !content?.signature) throw makeError(problem)
  return content
}

/**
 * Whether an identity has expired. `validTo` is a year and month ("202709"): the identity is valid until
 * the end of that month (UTC).
 */
export function hasExpired (content, now = new Date()) {
  const thisMonth = now.getUTCFullYear() * 100 + now.getUTCMonth() + 1
  return thisMonth > Number(content.attributeList.validTo)
}

/** The summary a wallet gets about an identity: no personal data. */
export function summaryOf (content, providerIndex, identityIndex) {
  const { createdAt, validTo, maxAccounts } = content.attributeList
  return { providerIndex, identityIndex, createdAt, validTo, maxAccounts }
}
