// Starts the finished app once and lets its own main process load the packages that lie beside its bundles.
// 0.3.77-beta.8 went out for Windows without its updater, its browser, its PDF text and its speech: the guard packed in
// the app (src/host/own-archives.ts) refused the app's own files. So the look has to come from inside the running app: a
// script that brings the guard of the source along passes on an app whose own guard is broken.
//   node scripts/packaged-smoke.mjs [dist/win-unpacked/Autark.exe]   (windows-release-unpacked.yml, before the upload)
// Owns: exact packaged executable smoke in a newly allocated disposable profile.
// Never: starts the source Electron binary or loads production accounts.
import { testNetworkEnv } from './test-network-env.mjs';
import { pathToFileURL } from 'node:url';
import { _electron } from 'playwright-core';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
// The packages build.mjs leaves outside the bundles (nodeExternal), and the speech addon the runtime requires.
const NAMES = ['electron-updater', 'playwright-core', 'pdfjs-dist/legacy/build/pdf.mjs', '@thednp/dommatrix', 'sherpa-onnx-node'];

/** Runs inside the app's main process: which of these packages it does not load from its own archive, each with the reason.
 *  A build folder lies inside the checkout, so an app that cannot open its archive still finds the checkout's node_modules
 *  above it: where a package came from counts as much as whether it loaded. */
function notLoaded(_electron, names) {
  const path = process.getBuiltinModule('path');
  const load = process.getBuiltinModule('module').createRequire(path.join(process.resourcesPath, 'app.asar', 'app', 'main.cjs'));
  return names.flatMap((name) => {
    try {
      const file = load.resolve(name);
      load(name);
      return file.toLowerCase().startsWith(process.resourcesPath.toLowerCase() + path.sep) ? [] : [`${name} (from ${file})`];
    } catch (error) { return [`${name} (${error.code ?? error.message})`]; }
  });
}

export async function packagedSmoke(executable, electron = _electron) {
const executablePath = path.resolve(executable);
const profile = await mkdtemp(path.join(tmpdir(), 'autark-packaged-smoke-'));
const env = testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' });
delete env.ELECTRON_RUN_AS_NODE;
let desktop;
try {
  desktop = await electron.launch({ executablePath, args: [], env, timeout: 60000 });
  const window = await desktop.firstWindow({ timeout: 60000 });
  await window.waitForLoadState('domcontentloaded');
  const state = await desktop.evaluate(({ app }) => ({ packaged: app.isPackaged, exe: app.getPath('exe'), profile: app.getPath('userData'), ready: app.isReady() }));
  if (!state.packaged || !state.ready || path.resolve(state.profile) !== profile || state.exe.toLowerCase() !== executablePath.toLowerCase()) throw new Error('Packaged identity/profile/ready mismatch');
  await window.locator('body').waitFor({ state: 'visible', timeout: 30000 });
  const missing = await desktop.evaluate(notLoaded, NAMES);
  if (missing.length) throw new Error(`The packaged app does not load: ${missing.join(', ')}`);
  await mkdir('test-results', { recursive: true });
  await writeFile('test-results/windows-packaged-smoke.json', JSON.stringify({ ...state, sha256: createHash('sha256').update(await readFile(executablePath)).digest('hex'), fakeEngine: true, productionAccounts: false }, null, 2));
  console.log(`Started ${state.exe}; it loaded from its own folder: ${NAMES.join(', ')}`);
} finally {
  // Playwright closes only its own Electron application, not other desktop sessions.
  if (desktop) await desktop.close();
  if (path.dirname(profile) === path.resolve(tmpdir()) && path.basename(profile).startsWith('autark-packaged-smoke-')) await rm(profile, { recursive: true, force: true });
}

}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await packagedSmoke(process.argv[2] ?? 'dist/win-unpacked/Autark.exe');
