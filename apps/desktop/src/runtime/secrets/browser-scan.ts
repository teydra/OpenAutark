// Finds the browsers on this PC and their profiles (owner 09.12.2026, "Find browser passwords"; design cuts): Chromium
// browsers (Chrome, Chromium, Brave, Edge, Vivaldi, Opera) are read directly on Linux and Mac – every profile of Local State's
// profile.info_cache is its own source – and are guided on Windows; Firefox is guided everywhere. The folders come from a
// `home` and an environment passed in, so a test (or a proof) never looks at the real home. Nothing is opened but
// Local State and a directory listing; no key is touched, no password read (browser-count.ts counts the rows afterwards).
// Owns: where to look and what it finds. Never: reads a Login Data, a password or a key.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { exportAddress, type BrowserKind, type BrowserSource } from '../../shared/model/browser-export.ts';

/** Where to look: the home folder, the OS and the variables Windows names its data folders by. */
export interface ScanEnv { home: string; platform: NodeJS.Platform; env?: Record<string, string | undefined> }

/** A found source with the file a direct read needs (never part of an RPC answer). */
export interface FoundSource extends BrowserSource { loginData?: string; dirs?: string[] }

const NAMES: Record<BrowserKind, string> = { chrome: 'Chrome', chromium: 'Chromium', brave: 'Brave', edge: 'Edge', vivaldi: 'Vivaldi', opera: 'Opera', firefox: 'Firefox' };
export const browserName = (browser: BrowserKind): string => NAMES[browser];

/** Every channel of a Windows browser under `vendor` ("Chrome", "Chrome Beta", "Edge", "Edge Internal" – an Edge that came with Windows, no installer): each keeps its profiles in its own "User Data". */
function channels(vendor: string, name: RegExp, browser: BrowserKind): Array<[BrowserKind, string]> {
  try {
    return readdirSync(vendor, { withFileTypes: true }).filter((entry) => entry.isDirectory() && name.test(entry.name)).map((entry): [BrowserKind, string] => [browser, path.join(vendor, entry.name, 'User Data')]);
  } catch { return []; }
}

/** The user-data folders of the Chromium browsers per OS. */
function chromiumFolders(scan: ScanEnv): Array<[BrowserKind, string]> {
  const { home, platform } = scan;
  const env = scan.env ?? {};
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
    const roaming = env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
    return [
      ...channels(path.join(local, 'Google'), /^Chrome/i, 'chrome'), ['chromium', path.join(local, 'Chromium', 'User Data')],
      ['brave', path.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data')], ...channels(path.join(local, 'Microsoft'), /^Edge/i, 'edge'),
      ['vivaldi', path.join(local, 'Vivaldi', 'User Data')], ['opera', path.join(roaming, 'Opera Software', 'Opera Stable')],
    ];
  }
  if (platform === 'darwin') {
    const support = path.join(home, 'Library', 'Application Support');
    return [
      ['chrome', path.join(support, 'Google', 'Chrome')], ['chrome', path.join(support, 'Google', 'Chrome Beta')], ['chrome', path.join(support, 'Google', 'Chrome Canary')],
      ['chromium', path.join(support, 'Chromium')], ['brave', path.join(support, 'BraveSoftware', 'Brave-Browser')],
      ['edge', path.join(support, 'Microsoft Edge')], ['edge', path.join(support, 'Microsoft Edge Beta')], ['edge', path.join(support, 'Microsoft Edge Dev')], ['vivaldi', path.join(support, 'Vivaldi')], ['opera', path.join(support, 'com.operasoftware.Opera')],
    ];
  }
  const config = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const flatpak = path.join(home, '.var', 'app');
  return [
    ['chrome', path.join(config, 'google-chrome')], ['chrome', path.join(config, 'google-chrome-beta')], ['chrome', path.join(config, 'google-chrome-unstable')], ['chrome', path.join(flatpak, 'com.google.Chrome', 'config', 'google-chrome')],
    ['chromium', path.join(config, 'chromium')], ['chromium', path.join(home, 'snap', 'chromium', 'common', 'chromium')], ['chromium', path.join(flatpak, 'org.chromium.Chromium', 'config', 'chromium')],
    ['brave', path.join(config, 'BraveSoftware', 'Brave-Browser')], ['edge', path.join(config, 'microsoft-edge')], ['edge', path.join(config, 'microsoft-edge-beta')], ['edge', path.join(config, 'microsoft-edge-dev')],
    ['vivaldi', path.join(config, 'vivaldi')], ['opera', path.join(config, 'opera')],
  ];
}

/** Where Firefox keeps its profiles.ini per OS (a folder that holds it means Firefox is installed). */
function firefoxFolders(scan: ScanEnv): string[] {
  const { home, platform } = scan;
  if (platform === 'win32') return [path.join(scan.env?.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'Mozilla', 'Firefox')];
  if (platform === 'darwin') return [path.join(home, 'Library', 'Application Support', 'Firefox')];
  // Firefox 162 on a fresh user keeps its profiles in the XDG config folder; older ones, and the snap and flatpak builds, in their own .mozilla
  return [
    path.join(home, '.mozilla', 'firefox'), path.join(scan.env?.XDG_CONFIG_HOME || path.join(home, '.config'), 'mozilla', 'firefox'),
    path.join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox'), path.join(home, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'),
  ];
}

/** The profiles of a Chromium user-data folder: its folder and the name the person gave it (Local State's info_cache), else the folder's own. */
export function profilesOf(dir: string): Array<{ folder: string; name: string }> {
  const found = new Map<string, string>();
  try {
    const cache = (JSON.parse(readFileSync(path.join(dir, 'Local State'), 'utf8')) as { profile?: { info_cache?: Record<string, { name?: unknown }> } }).profile?.info_cache ?? {};
    for (const [folder, info] of Object.entries(cache)) found.set(folder, typeof info?.name === 'string' && info.name.trim() ? info.name.trim().slice(0, 40) : folder);
  } catch { /* no Local State (a fresh install, Opera's layout): the folders below */ }
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && /^(Default|Profile \d+)$/.test(entry.name) && !found.has(entry.name)) found.set(entry.name, entry.name);
    }
  } catch { /* no folder */ }
  return [...found].map(([folder, name]) => ({ folder, name })).sort((a, b) => a.folder.localeCompare(b.folder, 'en', { numeric: true }));
}

/** Every source on this PC: a direct one per Chromium profile with a Login Data (Linux, Mac), a guided one per browser otherwise. */
export function scanBrowsers(scan: ScanEnv): FoundSource[] {
  const out: FoundSource[] = [];
  const direct = scan.platform === 'linux' || scan.platform === 'darwin';
  const guided = (browser: BrowserKind, dirs: string[]): FoundSource => ({ id: browser, browser, label: NAMES[browser], method: 'guided', page: exportAddress(browser), dirs });
  const folders = chromiumFolders(scan);
  for (const browser of new Set(folders.map(([kind]) => kind))) {
    const dirs = folders.filter(([kind, dir]) => kind === browser && existsSync(dir)).map(([, dir]) => dir);
    if (!dirs.length) continue;
    if (!direct) { out.push(guided(browser, dirs)); continue; }
    const profiles = dirs.flatMap((dir) => profilesOf(dir).map((profile) => ({ ...profile, dir })))
      .filter((profile) => existsSync(path.join(profile.dir, profile.folder, 'Login Data')));
    for (const profile of profiles) {
      out.push({
        id: `${browser}:${profile.folder.replace(/ /g, '_')}`, browser, method: 'direct', loginData: path.join(profile.dir, profile.folder, 'Login Data'),
        label: profiles.length > 1 ? `${NAMES[browser]} (${profile.name})` : NAMES[browser],
      });
    }
  }
  const firefox = firefoxFolders(scan).filter((dir) => existsSync(path.join(dir, 'profiles.ini')));
  if (firefox.length) out.push(guided('firefox', firefox.flatMap((dir) => [dir, path.join(dir, 'Profiles')]))); // Windows and Mac keep the profiles one folder deeper
  return out;
}

/** What the RPC and the panel see of a source: no file path. */
export const publicSource = ({ loginData: _loginData, dirs: _dirs, ...source }: FoundSource): BrowserSource => source;
