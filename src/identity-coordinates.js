import { ValueError } from '@tetherto/wdk-wallet'

// The ranges Concordium's key derivation supports. Outside them, Concordium's SDK does not refuse every number: it
// silently reduces some (an account number of 9999 gives account 15's address, but not its signing key), so they
// are checked here first.

/**
 * The largest provider or identity number Concordium's key derivation supports (they are hardened steps of the key
 * path).
 *
 * @type {number}
 */
export const MAX_IDENTITY_COORDINATE = 2 ** 31 - 1

/**
 * The largest account number under an identity (the credential counter, one byte).
 *
 * @type {number}
 */
export const MAX_CRED_NUMBER = 255

/**
 * Checks an identity's provider and identity numbers, before any key is derived or any service is contacted.
 *
 * @param {number} providerIndex - The identity provider's number.
 * @param {number} identityIndex - The identity's number with that provider.
 * @throws {ValueError} If either is not a whole number from 0 to MAX_IDENTITY_COORDINATE.
 */
export function validateIdentityCoordinates (providerIndex, identityIndex) {
  for (const [name, value] of Object.entries({ providerIndex, identityIndex })) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new ValueError(`${name} is required and must be a non-negative safe integer.`)
    }
    if (value > MAX_IDENTITY_COORDINATE) {
      throw new ValueError(`${name} must be at most ${MAX_IDENTITY_COORDINATE} (the largest Concordium's key derivation supports).`)
    }
  }
}

/**
 * Checks an account number under an identity (the credential counter).
 *
 * @param {number} credNumber - The account number.
 * @param {string} [name] - What to call the number in the error message (default: 'credNumber').
 * @throws {ValueError} If it is not a whole number from 0 to MAX_CRED_NUMBER.
 */
export function validateCredNumber (credNumber, name = 'credNumber') {
  if (!Number.isSafeInteger(credNumber) || credNumber < 0 || credNumber > MAX_CRED_NUMBER) {
    throw new ValueError(`${name} must be an integer from 0 to ${MAX_CRED_NUMBER} (Concordium's account numbers under an identity).`)
  }
}
