/** Package setup: entry point, published files and alignment with the wallet package; no external services. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const packageRoot = new URL('../../../', import.meta.url);
const repositoryRoot = new URL('../', packageRoot);
const readManifest = (root) => JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

const manifest = readManifest(packageRoot);
const walletManifest = readManifest(repositoryRoot);

/** What each entry point exports, by name. */
const MAIN_EXPORTS = ['AccountCreationError', 'CONCORDIUM_MAINNET_IDENTITY_CONFIG', 'CONCORDIUM_TESTNET_IDENTITY_CONFIG',
  'CRYPTOGRAPHY_STEPS', 'IdentityError', 'IdentityErrorReason', 'IdentityIssuanceError', 'IdentityManagerConcordium',
  'IdentityProtocolConcordium', 'IdentityProviderError', 'IdentityRecoveryError', 'IdentityStorageError', 'ProofError',
  'SIGNATURE_CHECK_UNAVAILABLE', 'default', 'describeProofContext', 'describeProofRequest', 'sdkCryptography'];
const NODE_EXPORTS = ['listenForIdentityCallback'];
const VERIFY_EXPORTS = ['ProofError', 'checkPresentation', 'connectToNode', 'describeProofContext', 'describeProofRequest',
  'requestFor'];

test('the package entry point loads, with exactly its exports', async () => {
  const api = await import('@concordium/wdk-identity-concordium');
  assert.deepEqual(Object.keys(api).sort(), MAIN_EXPORTS);
});

test('the optional Node.js extras load from their own entry point, and the main entry does not load them', async () => {
  const extras = await import('@concordium/wdk-identity-concordium/node');
  assert.deepEqual(Object.keys(extras).sort(), NODE_EXPORTS);
  const main = await import('@concordium/wdk-identity-concordium');
  assert.equal(main.listenForIdentityCallback, undefined);

  // Node-only code (web server, file system) lives in src/node, so the main entry stays usable without it.
  const { readdirSync } = await import('node:fs');
  const sourcesIn = (dir) => readdirSync(new URL(dir, packageRoot), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? sourcesIn(`${dir}${entry.name}/`) : [`${dir}${entry.name}`]));
  const nodeOnly = ['index.js', ...sourcesIn('src/')]
    .filter((file) => /from 'node:(http|https|net|fs)/.test(readFileSync(new URL(file, packageRoot), 'utf8')));
  assert.deepEqual(nodeOnly, ['src/node/identity-callback-listener.js'], 'only the callback listener uses Node-only modules');
  for (const file of ['index.js', ...sourcesIn('src/').filter((f) => !f.startsWith('src/node/'))]) {
    assert.doesNotMatch(readFileSync(new URL(file, packageRoot), 'utf8'), /\/node\//, `${file} does not import src/node`);
  }
});

test('the main entry uses no Node.js-only features, so it can run in browsers and mobile runtimes too', async () => {
  const { readdirSync } = await import('node:fs');
  // Everything the main entry loads: index.js and all of src/, except the optional Node extras and the website's
  // side of proofs (src/verify: servers only).
  const sourcesIn = (dir) => readdirSync(new URL(dir, packageRoot), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? sourcesIn(`${dir}${entry.name}/`) : [`${dir}${entry.name}`]));
  const mainEntryFiles = ['index.js', ...sourcesIn('src/')
    .filter((file) => !file.startsWith('src/node/') && !file.startsWith('src/verify/'))];
  assert.ok(mainEntryFiles.includes('src/storage/identity-export.js'), 'the check reaches files in subfolders');
  const nodeOnly = [
    [/\bBuffer\b/, 'Node\'s Buffer (use Uint8Array, and @noble/hashes/utils for hex)'],
    [/\bprocess\.(env|argv|exit|cwd|platform|version|versions|nextTick|on)\b/, 'Node\'s process'],
    [/from ['"](node:[\w/]+|fs|path|os|http|https|net|crypto)['"]/, 'a Node.js built-in module'],
    [/@concordium\/web-sdk\/nodejs/, 'the SDK\'s Node.js node connection (gRPC)'],
  ];
  for (const file of mainEntryFiles) {
    const code = readFileSync(new URL(file, packageRoot), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '') // ignore comments: only code counts
      .replace(/(^|\s)\/\/.*$/gm, '$1');
    for (const [pattern, what] of nodeOnly) assert.doesNotMatch(code, pattern, `${file} uses ${what}`);
  }
});

test('the website side of proofs loads from its own entry point (/verify), and the main entry does not load it', async () => {
  const verify = await import('@concordium/wdk-identity-concordium/verify');
  assert.deepEqual(Object.keys(verify).sort(), VERIFY_EXPORTS);
  const main = await import('@concordium/wdk-identity-concordium');
  for (const name of ['requestFor', 'checkPresentation', 'connectToNode']) {
    assert.equal(main[name], undefined, `${name} is for websites, not wallets`);
  }
  const { readdirSync } = await import('node:fs');
  const sourcesIn = (dir) => readdirSync(new URL(dir, packageRoot), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? sourcesIn(`${dir}${entry.name}/`) : [`${dir}${entry.name}`]));
  for (const file of ['index.js', ...sourcesIn('src/').filter((f) => !f.startsWith('src/verify/'))]) {
    assert.doesNotMatch(readFileSync(new URL(file, packageRoot), 'utf8'), /\/verify\//, `${file} does not import src/verify`);
  }
});

test('the package stores nothing: no store classes, no testing entry; export and import instead', async () => {
  const main = await import('@concordium/wdk-identity-concordium');
  assert.equal(main.MemoryIdentityStore, undefined);
  const node = await import('@concordium/wdk-identity-concordium/node');
  assert.equal(node.FileIdentityStore, undefined);
  await assert.rejects(import('@concordium/wdk-identity-concordium/testing'), /not defined by "exports"/);
  // exportIdentity and importIdentity themselves are tested in 4-keep-identity.
});

test('no file at the top of the package is named after a command its scripts run', async () => {
  // On Windows, npm runs scripts through cmd.exe, which looks in the current folder first and runs .js
  // files: a top-level node.js would be opened instead of Node.js itself, and the script does nothing.
  const { readdirSync } = await import('node:fs');
  const commands = new Set(Object.values(manifest.scripts).map((script) => script.trim().split(/\s+/)[0]));
  commands.add('npm').add('npx');
  for (const name of readdirSync(packageRoot)) {
    assert.ok(!commands.has(name.split('.')[0]), `${name} would be run instead of the ${name.split('.')[0]} command`);
  }
});

test('every file the package would publish exists', () => {
  const entries = [manifest.main, manifest.types, ...manifest.files];
  for (const entry of entries) {
    assert.ok(existsSync(new URL(entry, packageRoot)), `${entry} exists`);
  }
});

test('the package supports the same Node.js versions as the wallet package', () => {
  assert.equal(manifest.engines.node, walletManifest.engines.node,
    'keep engines.node in identity/package.json and the root package.json in line');
});

test('the Rust bindings are the exact version the SDK uses: one copy, upgraded together', () => {
  // src/account/credential.js calls the SDK's own Rust bindings directly (getDeploymentDetails). If the SDK
  // is upgraded without them, two different versions of Concordium's cryptography would be installed.
  const lock = JSON.parse(readFileSync(new URL('package-lock.json', packageRoot), 'utf8')).packages;
  const pinned = manifest.dependencies['@concordium/rust-bindings'];
  assert.equal(`^${pinned}`, lock['node_modules/@concordium/web-sdk'].dependencies['@concordium/rust-bindings'],
    'pinned to exactly the version the SDK asks for');
  assert.equal(lock['node_modules/@concordium/rust-bindings'].version, pinned, 'the installed version is the pinned one');
  assert.equal(lock['node_modules/@concordium/web-sdk/node_modules/@concordium/rust-bindings'], undefined,
    `the SDK needs a different version (${lock['node_modules/@concordium/web-sdk'].dependencies['@concordium/rust-bindings']}): `
    + 'update the pin in package.json to the one the SDK uses');
});
