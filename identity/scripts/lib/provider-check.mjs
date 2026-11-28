/**
 * Live check of identity providers: build a real identity request for a
 * provider and open its link, following the provider's redirects one at a time
 * (never to the return address), to see whether it serves its verification
 * page or answers with an error. Used by `npm run check:providers` and the
 * integration test. Nothing is filled in and no identity is issued, but each
 * accepted check opens a verification session at the provider.
 *
 * Not part of the published package.
 */
import { randomBytes } from 'node:crypto'
import { IdentityManagerConcordium, IdentityProviderError } from '../../index.js'
import IdentityProviders from '../../src/providers/identity-providers.js' // internal: lists every provider, unchecked
import { parseIdentityCallback } from '../../src/issuance/identity-callback.js'

/** The return address sent with check requests. Nothing listens there; the check never goes there. */
export const CHECK_REDIRECT_URI = 'http://localhost:4000/callback'

const MAX_REDIRECTS = 5
const snippet = (text) => text.replace(/\s+/g, ' ').trim().slice(0, 160)

/**
 * Check one provider.
 * @returns {Promise<{ outcome: 'accepted' | 'provider-error' | 'http-error' | 'unreachable' | 'no-issuance-address', detail: string }>}
 *   'accepted': the provider served its verification page (detail: that page's host).
 */
export async function checkProvider (identity, providerIndex, { fetch: fetchFn = fetch } = {}) {
  let issuanceUrl
  try {
    // Identity number 0: this request only checks the provider answers; nothing is verified or issued.
    ({ url: issuanceUrl } = await identity.startVerification({ provider: providerIndex, identityIndex: 0, returnUrl: CHECK_REDIRECT_URI }))
  } catch (e) {
    if (e instanceof IdentityProviderError) return { outcome: 'no-issuance-address', detail: e.message }
    throw e
  }

  // Follow the provider's redirects one at a time (never to our own return address),
  // until it serves its verification page or answers otherwise.
  let url = issuanceUrl
  for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
    let response
    try {
      response = await fetchFn(url, { redirect: 'manual' })
    } catch (e) {
      return { outcome: 'unreachable', detail: `${new URL(url).host}: ${e.cause?.code ?? e.message}` }
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) return { outcome: 'http-error', detail: `HTTP ${response.status} without a location` }
      const next = new URL(location, url)
      // A redirect back to our own return address is the provider's answer, not its verification page.
      if (next.href.startsWith(CHECK_REDIRECT_URI)) return providerAnswer(identity, next.href)
      url = next.href
      continue
    }
    if (response.ok) return { outcome: 'accepted', detail: new URL(url).host }

    const body = await response.text().catch(() => '')
    return { outcome: 'http-error', detail: `HTTP ${response.status}${body ? ` ${snippet(body)}` : ''}` }
  }
  return { outcome: 'http-error', detail: `more than ${MAX_REDIRECTS} redirects` }
}

/** The provider sent the browser straight back to the return address: report its error. */
function providerAnswer (identity, callbackUrl) {
  try {
    parseIdentityCallback(callbackUrl)
    return { outcome: 'provider-error', detail: 'returned to the return address without verification' }
  } catch (e) {
    return { outcome: 'provider-error', detail: e.message }
  }
}

/**
 * Check every provider in a network's provider list (fetched from `listUrl`, e.g. the wallet-proxy's /v2/ip_info), with
 * a fresh random seed that is never stored. The package does not fetch the list, so this check (an operator's tool)
 * fetches it, as a wallet would, and passes it in.
 */
export async function checkNetwork (config, { listUrl, fetch: fetchFn = fetch } = {}) {
  const response = await fetchFn(listUrl)
  if (!response.ok) throw new Error(`The wallet-proxy answered HTTP ${response.status} for the identity provider list.`)
  const withList = { ...config, identityProviders: await response.json() }
  const providers = await new IdentityProviders(withList.identityProviders).list()
  const identity = new IdentityManagerConcordium(randomBytes(64), { ...withList, fetch: fetchFn })
  try {
    const results = []
    for (const { index, name } of providers) {
      results.push({ index, name, ...(await checkProvider(identity, index, { fetch: fetchFn })) })
    }
    return results
  } finally {
    identity.dispose()
  }
}
