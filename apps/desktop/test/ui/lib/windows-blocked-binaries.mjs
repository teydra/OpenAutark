// Window tests on a Windows PC with Smart App Control (R21, 20.12.2026: "UI tests cannot start on Windows"). Windows refuses
// to start unsigned downloaded programs and native modules there. Two of them stopped every window test before its first line:
// - esbuild's esbuild.exe (`spawn UNKNOWN`): scripts/esbuild-api.mjs falls back to esbuild-wasm, and the resolve hook below
//   hands that module to every test file that imports 'esbuild' itself;
// - Electron's installer unpacks its zip with an unsigned native module, so node_modules/electron/dist never appeared and
//   `require('electron')` threw. ensureElectron unpacks the same zip with Windows' own tar.exe, as electron's install.js would;
// - Playwright's chrome-headless-shell.exe (page tests): chooseChromium hands them the signed Chrome or Edge instead.
// electron.exe itself is unsigned in some versions (45.4.1 on 20.12.2026); no test file can work around that, so ensureElectron
// says so once instead of every window test failing with "Process failed to launch!".
// On every other PC this file does nothing.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const esbuildApi = pathToFileURL(path.join(desktop, 'scripts/esbuild-api.mjs')).href;

/** Test files that import 'esbuild' get scripts/esbuild-api.mjs (native esbuild where it starts, esbuild-wasm where not). */
export function redirectEsbuild() {
  registerHooks({
    resolve(specifier, context, next) {
      const fromTest = context.parentURL?.startsWith(pathToFileURL(path.join(desktop, 'test')).href);
      return specifier === 'esbuild' && fromTest ? { url: esbuildApi, shortCircuit: true } : next(specifier, context);
    },
  });
}

function cachedZip(version) {
  const name = `electron-v${version}-win32-${process.arch}.zip`;
  const cache = process.env.electron_config_cache || process.env.ELECTRON_CACHE || path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'electron', 'Cache');
  if (!existsSync(cache)) return null;
  for (const dir of readdirSync(cache)) {
    const file = path.join(cache, dir, name);
    if (existsSync(file)) return file;
  }
  return null;
}

/** Unpacks Electron into node_modules/electron/dist when its own installer could not (Windows only). Returns why it did not. */
export function ensureElectron() {
  if (process.platform !== 'win32') return 'not windows';
  const electron = path.join(desktop, 'node_modules', 'electron');
  const exe = path.join(electron, 'dist', 'electron.exe');
  if (!existsSync(path.join(electron, 'package.json'))) return 'electron not installed';
  const version = JSON.parse(readFileSync(path.join(electron, 'package.json'), 'utf8')).version;
  let state = 'present';
  if (!existsSync(exe) || !existsSync(path.join(electron, 'path.txt'))) {
    const zip = cachedZip(version);
    if (!zip) return `no cached electron-v${version} zip (run once: npx install-electron --no, or download it into the electron cache)`;
    mkdirSync(path.join(electron, 'dist'), { recursive: true });
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    const result = spawnSync(tar, ['-xf', zip, '-C', path.join(electron, 'dist')], { stdio: 'ignore', windowsHide: true });
    if (result.status !== 0 || !existsSync(exe)) return `tar.exe could not unpack ${zip}`;
    writeFileSync(path.join(electron, 'path.txt'), 'electron.exe');
    state = 'unpacked';
  }
  // electron.exe of some versions is unsigned too; then Playwright only says "Process failed to launch!".
  const probe = spawnSync(exe, ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 20_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  if (probe.error) return `Windows refuses ${exe} (${probe.error.code || probe.error.message}; Smart App Control?) – window tests cannot start on this PC, page tests still run`;
  return state;
}

/** Page tests launch Playwright's own headless shell, which is unsigned too: where Windows refuses it, they get the signed
 * Chrome or Edge of this PC through AUTARK_TEST_CHROMIUM (the variable they already read). Returns what it chose. */
export async function chooseChromium() {
  if (process.platform !== 'win32' || process.env.AUTARK_TEST_CHROMIUM) return 'unchanged';
  let shell;
  try { shell = (await import('playwright-core')).chromium.executablePath(); } catch { return 'no playwright'; }
  if (existsSync(shell)) {
    const probe = spawnSync(shell, ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 10_000 });
    if (!probe.error) return 'headless shell';
  }
  // Its own temporary profile each launch: the person's browser profile is never opened.
  const signed = [['ProgramFiles', 'Google', 'Chrome'], ['ProgramFiles(x86)', 'Google', 'Chrome'], ['LOCALAPPDATA', 'Google', 'Chrome'],
    ['ProgramFiles(x86)', 'Microsoft', 'Edge'], ['ProgramFiles', 'Microsoft', 'Edge']]
    .map(([root, vendor, name]) => process.env[root] && path.join(process.env[root], vendor, name, 'Application', name === 'Edge' ? 'msedge.exe' : 'chrome.exe'))
    .find((file) => file && existsSync(file));
  if (!signed) return 'no headless shell, Chrome or Edge';
  process.env.AUTARK_TEST_CHROMIUM = signed;
  return signed;
}
