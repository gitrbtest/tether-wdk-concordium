/**
 * Pack the identity package from this repository into ./packages, so the app installs it as npm would install the
 * published package (npm install then picks it up from package.json).
 *
 *   npm run pack-packages && npm install
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('../', import.meta.url));
const identity = fileURLToPath(new URL('../../../', import.meta.url));
const packages = fileURLToPath(new URL('../packages/', import.meta.url));
mkdirSync(packages, { recursive: true });
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const out = execFileSync(npm, ['pack', '--pack-destination', packages], { cwd: identity, encoding: 'utf8', shell: process.platform === 'win32' });
const file = out.trim().split('\n').pop();
console.log(`Packed into ${packages}: ${file} (from ${identity}; app in ${here})`);

// The packed file keeps its name from one version to the next, and package-lock.json records its checksum, so a plain
// `npm install` would keep the copy installed before. Installing the file by its path takes the new one.
execFileSync(npm, ['install', `./packages/${file}`], { cwd: here, stdio: 'inherit', shell: process.platform === 'win32' });
console.log(`Installed the new ${file} in the app.`);
