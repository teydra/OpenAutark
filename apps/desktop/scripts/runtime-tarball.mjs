// Packs the headless runtime for Linux PCs without the desktop app – cloud VMs (Claude Code, Codex Cloud) that join a
// company as linked PCs – into dist/autark-runtime-linux-x64.tar.gz and its .sha256 (sha256sum format), with
// dist/install-runtime.sh beside them: the three files a release carries for such a PC.
//   node scripts/build.mjs --only cli,wf,pluginhost   (the release runs the full --release build first)
//   node scripts/runtime-tarball.mjs
// Inside, under autark-runtime/: app/runtime-cli.mjs, app/wf.mjs, the agents' own `wf`, which git asks for the
// GitHub sign-in (both built for Node 22), app/plugin-host.mjs, the program a plugin's own code runs in, resources/, install-runtime.sh, package.json,
// README.txt and node_modules with only the pure-JS externals the runtime loads lazily: for PDFs pdfjs-dist's legacy build
// and @thednp/dommatrix; for the Company ID's QR code (22.12.2026: a phone's page may be driven by such a PC) qrcode with its two. Started by any Node >= 22.16 (node:sqlite with isTransaction and timeout); no Electron,
// no display.
// Not inside: app/ui (the VM is driven from the linked PC, not a browser), playwright-core (no browser on such a VM;
// the browser tool says so), sherpa-onnx-node (local voice). Installed by scripts/install-runtime.sh.
// Owns: the tarball's contents and bytes. Never: builds the bundle, uploads or publishes anything. Runs on Linux (GNU tar).

import { cp, mkdir, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const name = 'autark-runtime-linux-x64.tar.gz';
const stage = path.join(dist, 'autark-runtime-stage');
const top = path.join(stage, 'autark-runtime');
const modules = path.join(root, 'node_modules');

const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const bundle = path.join(root, 'app', 'runtime-cli.mjs');
const built = JSON.parse(await readFile(path.join(root, 'app', 'build.json'), 'utf8').catch(() => {
  throw new Error('app/runtime-cli.mjs is not built: run node scripts/build.mjs --only cli,wf,pluginhost first');
}));
await stat(bundle);
const own = ['wf.mjs', 'plugin-host.mjs']; // Autark's own code alone: no licence file beside them
for (const file of own) await stat(path.join(root, 'app', file)).catch(() => { throw new Error(`app/${file} is not built: run node scripts/build.mjs --only cli,wf,pluginhost first`); });
if (built.version !== pkg.version) throw new Error(`app/ was built for ${built.version}, package.json is ${pkg.version}: build again`);

await rm(stage, { recursive: true, force: true });
await mkdir(path.join(top, 'app'), { recursive: true });
await cp(bundle, path.join(top, 'app', 'runtime-cli.mjs'));
await cp(`${bundle}.LEGAL.txt`, path.join(top, 'app', 'runtime-cli.mjs.LEGAL.txt')); // the licences of what is inside: no archive without them
for (const file of own) await cp(path.join(root, 'app', file), path.join(top, 'app', file));
await cp(path.join(root, 'app', 'build.json'), path.join(top, 'app', 'build.json'));
await cp(path.join(root, 'resources'), path.join(top, 'resources'), { recursive: true, dereference: true });
await cp(path.join(root, 'scripts', 'install-runtime.sh'), path.join(top, 'install-runtime.sh'));

// Only the files the runtime imports: pdfjs-dist is 35 MB, its legacy build's two modules about 3 MB.
const pdfjs = path.join(modules, 'pdfjs-dist');
for (const file of ['package.json', 'LICENSE', 'legacy/build/pdf.mjs', 'legacy/build/pdf.worker.mjs']) {
  await mkdir(path.dirname(path.join(top, 'node_modules', 'pdfjs-dist', file)), { recursive: true });
  await cp(path.join(pdfjs, file), path.join(top, 'node_modules', 'pdfjs-dist', file), { dereference: true });
}
for (const [name, ...files] of [['qrcode', 'package.json', 'license', 'lib'], ['dijkstrajs', 'package.json', 'LICENSE.md', 'dijkstra.js'], ['pngjs', 'package.json', 'LICENSE', 'lib']]) {
  for (const file of files) await cp(path.join(modules, name, file), path.join(top, 'node_modules', name, file), { recursive: true, dereference: true });
}
await cp(path.join(modules, '@thednp', 'dommatrix'), path.join(top, 'node_modules', '@thednp', 'dommatrix'), { recursive: true, dereference: true });

await writeFile(path.join(top, 'package.json'), `${JSON.stringify({
  name: 'autark-runtime', version: pkg.version, private: true, license: pkg.license,
  description: 'Autark headless runtime for Linux PCs without the desktop app', engines: { node: '>=22.16' },
}, null, 2)}\n`);
await writeFile(path.join(top, 'README.txt'), [
  `Autark ${pkg.version} headless runtime (Linux x64, Node >= 22.16).`,
  'Install: sh install-runtime.sh (with AUTARK_TARBALL=<this .tar.gz>), then: autark-runtime --fake (test) or AUTARK_START=1 AUTARK_JOIN=<code> sh install-runtime.sh.',
  'Direct: node --disable-warning=ExperimentalWarning app/runtime-cli.mjs --data <dir> [--peer off] [--fake]',
  '',
].join('\n'));

// Same bytes for the same inputs: sorted names, root owner, one modification time, gzip without a name or time.
const mtime = Math.floor(Date.parse(built.builtAt) / 1000) || 0;
const tar = spawn('tar', ['--sort=name', '--owner=0', '--group=0', '--numeric-owner', `--mtime=@${mtime}`,
  '--mode=u=rwX,go=rX', '-C', stage, '-cf', '-', 'autark-runtime'], { stdio: ['ignore', 'pipe', 'inherit'] });
const exited = new Promise((resolve, reject) => tar.on('error', reject).on('close', (code) => code === 0 ? resolve() : reject(new Error(`tar exited ${code}`))));
const out = path.join(dist, name);
await pipeline(tar.stdout, createGzip({ level: 9 }), createWriteStream(out));
await exited;
await rm(stage, { recursive: true, force: true });

const hash = createHash('sha256');
await pipeline(createReadStream(out), hash);
const digest = hash.digest('hex');
await writeFile(`${out}.sha256`, `${digest}  ${name}\n`);
await cp(path.join(root, 'scripts', 'install-runtime.sh'), path.join(dist, 'install-runtime.sh'));
console.log(`${name}: ${(await stat(out)).size} bytes, sha256 ${digest}`);
