// Does the finished app load the packages it names? Run by the packaged program itself as Node, after the archive guard
// its processes start with (src/host/own-archives.ts). 0.3.77-beta.8 went out for Windows without its updater, its
// browser, its PDF text and its speech, because nothing looked into the finished app. Windows (windows-release-unpacked.yml):
//   $env:ELECTRON_RUN_AS_NODE='1'; dist/win-unpacked/Autark.exe --experimental-import-meta-resolve scripts/packaged-imports.mjs
// Owns: this look only. Never: starts the app or writes anything.

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { onlyOwnArchives } from '../src/host/own-archives.ts';

// The packages build.mjs leaves outside the bundles (nodeExternal), and the speech addon the runtime requires.
const NAMES = ['electron-updater', 'playwright-core', 'pdfjs-dist/legacy/build/pdf.mjs', '@thednp/dommatrix', 'sherpa-onnx-node'];

if (!onlyOwnArchives()) throw new Error('The archive guard is not in force: run this with the packaged app as Node.');
const main = pathToFileURL(path.join(process.resourcesPath, 'app.asar', 'app', 'main.cjs')).href;
const missing = [];
for (const name of NAMES) {
  try {
    const file = import.meta.resolve(name, main);
    await import(file);
    console.log(`loaded ${name}: ${file.split('/node_modules/')[1]}`);
  } catch (error) { missing.push(`${name} (${error.code ?? error.message})`); }
}
if (missing.length) console.error(`The packaged app does not load: ${missing.join(', ')}`);
process.exit(missing.length ? 1 : 0);
