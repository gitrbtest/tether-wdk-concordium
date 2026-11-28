import { ValueError } from '@tetherto/wdk-wallet'

/** @typedef {import('@tetherto/wdk-wallet').WalletConfig} WalletConfig */

/**
 * The wallet manager's configuration: WDK's wallet configuration plus the Concordium node to use and which network's
 * keys to derive.
 *
 * @typedef {Object} WalletManagerConcordiumConfig
 * @property {boolean} useMainnetKeyDerivation - Derive mainnet keys (true) or testnet keys (false). It does not check
 *   which chain the node is on.
 * @property {string} grpcUrl - The Concordium node's gRPC address: an absolute HTTP(S) URL with no credentials, path,
 *   query or fragment; HTTPS uses TLS (default ports: 443 for HTTPS, 80 for HTTP).
 * @property {number | bigint} [transactionMaxFee] - Accepted as WDK's wallet configuration has it, but not applied by
 *   this module: fees are not capped.
 * @property {number | bigint} [transferMaxFee] - Accepted as WDK's wallet configuration has it, but not applied by this
 *   module: fees are not capped.
 */

/**
 * The Concordium node's address, read from `grpcUrl`.
 *
 * @typedef {Object} GrpcEndpoint
 * @property {string} host - The node's host name.
 * @property {number} port - The node's port.
 * @property {boolean} secure - Whether the connection uses TLS (HTTPS).
 */

/**
 * What `parseConfig` works out from the configuration.
 *
 * @typedef {Object} ParsedConcordiumConfig
 * @property {'Mainnet' | 'Testnet'} derivationNetwork - The network whose keys are derived.
 * @property {GrpcEndpoint} grpcEndpoint - The node's address.
 */

/**
 * The configuration for Concordium's mainnet: mainnet key derivation and Concordium's public mainnet node.
 *
 * @type {Pick<WalletManagerConcordiumConfig, 'useMainnetKeyDerivation' | 'grpcUrl'>}
 */
export const CONCORDIUM_MAINNET_CONFIG = {
  useMainnetKeyDerivation: true,
  grpcUrl: 'https://grpc.mainnet.concordium.software:20000'
}

/**
 * The configuration for Concordium's testnet: testnet key derivation and Concordium's public testnet node.
 *
 * @type {Pick<WalletManagerConcordiumConfig, 'useMainnetKeyDerivation' | 'grpcUrl'>}
 */
export const CONCORDIUM_TESTNET_CONFIG = {
  useMainnetKeyDerivation: false,
  grpcUrl: 'https://grpc.testnet.concordium.com:20000'
}

/**
 * Reads an absolute HTTP(S) URL from the configuration.
 *
 * @param {unknown} value - The configured value.
 * @param {string} field - The configuration field's name, for the error message.
 * @returns {URL} The URL.
 * @throws {ValueError} If the value is not an absolute HTTP(S) URL (the message does not repeat the value).
 */
function parseHttpUrl (value, field) {
  try {
    if (typeof value !== 'string' || !value.trim()) throw new Error()
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) throw new Error()
    return url
  } catch {
    // Do not echo configuration URLs: they may contain credentials.
    throw new ValueError(`config.${field} must be an absolute HTTP(S) URL.`)
  }
}

/**
 * Checks the wallet manager's configuration and works out the node address and the key derivation network from it,
 * without contacting any service.
 *
 * @param {WalletManagerConcordiumConfig} config - The configuration to check.
 * @returns {WalletManagerConcordiumConfig & ParsedConcordiumConfig} The configuration, with what was worked out.
 * @throws {ValueError} If the configuration is missing, or not an object.
 * @throws {ValueError} If it uses the old fields `network` or `endpoint`.
 * @throws {ValueError} If `useMainnetKeyDerivation` is not a boolean.
 * @throws {ValueError} If `grpcUrl` is not an absolute HTTP(S) URL, has credentials, a path, a query or a fragment, or a port
 *   outside 1–65535.
 */
export function parseConfig (config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new ValueError('A configuration with useMainnetKeyDerivation and grpcUrl is required.')
  }
  if ('network' in config || 'endpoint' in config) {
    throw new ValueError('config.network and config.endpoint are no longer supported. Use useMainnetKeyDerivation and grpcUrl.')
  }
  if (typeof config.useMainnetKeyDerivation !== 'boolean') {
    throw new ValueError('config.useMainnetKeyDerivation is required and must be a boolean.')
  }
  const grpc = parseHttpUrl(config.grpcUrl, 'grpcUrl')
  if (grpc.username || grpc.password || grpc.href.includes('?') || grpc.href.includes('#') || grpc.pathname !== '/') {
    throw new ValueError('config.grpcUrl must not contain credentials, query parameters, fragments, or a non-root path.')
  }
  const secure = grpc.protocol === 'https:'
  const port = Number(grpc.port || (secure ? 443 : 80))
  if (port < 1 || port > 65535) {
    throw new ValueError('config.grpcUrl port must be between 1 and 65535.')
  }
  return {
    ...config,
    // The SDK uses network-specific derivation even for custom chains.
    derivationNetwork: config.useMainnetKeyDerivation ? 'Mainnet' : 'Testnet',
    grpcEndpoint: { host: grpc.hostname, port, secure }
  }
}
