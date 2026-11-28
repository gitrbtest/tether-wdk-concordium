/**
 * Polling the identity provider's code_uri until it has an answer: patient, careful polling that knows
 * nothing about seeds or ownership (IdentityManagerConcordium.waitForIdentity checks the identity afterwards).
 */
import { IdentityIssuanceError } from '../shared/errors.js'
import { sleep } from '../shared/sleep.js'

export const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000
export const DEFAULT_INTERVAL_MS = 3000
const MAX_FAILURES_IN_A_ROW = 3 // network or HTTP failures tolerated in a row

export function cancelledError () {
  return new IdentityIssuanceError('Waiting for the identity was cancelled.', { concordiumReason: 'cancelled' })
}

/**
 * Ask the provider at `url` (the code_uri) every `intervalMs` until it answers 'done' or 'error'.
 * Brief network or HTTP failures are retried; MAX_FAILURES_IN_A_ROW in a row are reported.
 *
 * @param {{ fetch: typeof fetch, url: string, timeoutMs: number, intervalMs: number, signal?: AbortSignal }} options
 * @returns {Promise<{ status: 'done' | 'error', token?: object, detail?: string }>}  the provider's final answer
 * @throws {IdentityIssuanceError} concordiumReason 'timeout' or 'cancelled'
 * @throws {IdentityIssuanceError} If the provider could not be asked after repeated failures, or answers with an unexpected status (concordiumReason 'provider-error').
 */
export async function pollIdentityProvider ({ fetch, url, timeoutMs, intervalMs, signal }) {
  const deadline = Date.now() + timeoutMs
  // Checks that failed one after another (network failure or an HTTP error). Any check that gets an
  // answer resets it to 0, so occasional blips are retried; MAX_FAILURES_IN_A_ROW in a row are reported.
  let failuresInARow = 0

  while (true) {
    if (signal?.aborted) throw cancelledError()
    let reply
    try {
      const response = await fetch(url, { signal })
      if (!response.ok) throw new Error(`The identity provider answered HTTP ${response.status}.`)
      reply = await response.json()
      failuresInARow = 0
    } catch (e) {
      if (signal?.aborted) throw cancelledError()
      if (++failuresInARow >= MAX_FAILURES_IN_A_ROW) {
        throw new IdentityIssuanceError(`The identity provider could not be asked: ${e.message}`, { concordiumReason: 'provider-error', cause: e })
      }
    }

    if (reply?.status === 'done' || reply?.status === 'error') return reply
    if (reply && reply.status !== 'pending') {
      throw new IdentityIssuanceError(`The identity provider answered with an unexpected status: ${JSON.stringify(reply.status)}.`,
        { concordiumReason: 'provider-error' })
    }

    if (Date.now() + intervalMs > deadline) {
      throw new IdentityIssuanceError(
        `The identity was not issued within ${timeoutMs} ms; the provider may still be verifying. ` +
        'Wait again with the same code_uri later.', { concordiumReason: 'timeout' })
    }
    await sleep(intervalMs, signal, cancelledError)
  }
}
