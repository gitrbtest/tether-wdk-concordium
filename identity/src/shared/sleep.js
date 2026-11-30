/**
 * Wait `ms`, or stop early when `signal` aborts: then reject with the error `cancelled()` returns.
 * Used while polling (the identity provider, the node) so a wallet can cancel a wait at any time.
 *
 * @param {number} ms - How long to wait, in milliseconds.
 * @param {AbortSignal | undefined} signal - Stops the wait early when it aborts.
 * @param {() => Error} cancelled - Returns the error to reject with when the wait is stopped.
 * @returns {Promise<void>} Resolves when the time is up.
 */
export function sleep (ms, signal, cancelled) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms)
    function done () { signal?.removeEventListener('abort', abort); resolve() }
    function abort () { clearTimeout(timer); reject(cancelled()) }
    signal?.addEventListener('abort', abort, { once: true })
  })
}
