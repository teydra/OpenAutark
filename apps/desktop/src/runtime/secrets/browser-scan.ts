// Finds the browsers on this PC and their profiles (owner 09.12.2026, "Find browser passwords"; design cuts): Chromium
// browsers (Chrome, Chromium, Brave, Edge, Vivaldi, Opera) are read directly on Linux and Mac – every profile of Local State's
// profile.info_cache is its own source – and are guided on Windows; Firefox is guided everywhere. The folders come from a
// `home` and an environment passed in, so a test (or a proof) never looks at the real home. Nothing is opened but
// Local State and a directory listing; no key is touched, no password read (browser-count.ts counts the rows afterwards). The folder
// lists are also what the delete and search guards keep (files/delete-zones.ts), so a browser or channel is added here only.
// Owns: where to look and what it finds. Never: reads a Login Data, a password or a key.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { browserName, exportAddress, type BrowserKind, type BrowserSource } from '../../shared/model/browser-export.ts';

/** Where to look: the home folder, the OS and the variables Windows names its data folders by. */
export interface ScanEnv { home: string; platform: NodeJS.Platform; env?: Record<string, string | undefined> }

/** The path rules to join with: this host's, or another OS's for the guards (delete-zones.ts). */
type Paths = Pick<typeof path, 'join'>;

/** A found source with the file a direct read needs (never part of an RPC answer). */
export interface FoundSource extends BrowserSource { loginData?: string; dirs?: string[] }

/** Every channel of a Windows browser under `vendor` ("Chrome", "Chrome Beta", "Edge", "Edge Internal" – an Edge that came with Windows, no installer): each keeps its profiles in its own "User Data". `stable` is listed whether it is there or not. */
function channels(vendor: string, stable: string, name: RegExp, browser: BrowserKind, p: Paths): Array<[BrowserKind, string]> {
  const userData = (channel: string): string => p.join(vendor, channel, 'User Data');
  let more: string[] = [];
  try {
    more = readdirSync(vendor, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== stable && name.test(entry.name) && existsSync(userData(entry.name))).map((entry) => entry.name);
  } catch { /* the vendor has no folder here */ }
  return [stable, ...more].map((channel): [BrowserKind, string] => [browser, userData(channel)]);
}

/** Windows' roaming app data: %APPDATA%, else its place under the home folder. */
export const roamingOf = ({ home, env }: ScanEnv, p: Paths = path): string => env?.APPDATA || p.join(home, 'AppData', 'Roaming');

/** The user-data folders of the Chromium browsers per OS (whether they are there or not). */
export function chromiumFolders(scan: ScanEnv, p: Paths = path): Array<[BrowserKind, string]> {
  const { home, platform } = scan;
  const env = scan.env ?? {};
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || p.join(home, 'AppData', 'Local');
    const roaming = roamingOf(scan, p);
    return [
      ...channels(p.join(local, 'Google'), 'Chrome', /^Chrome/i, 'chrome', p), ['chromium', p.join(local, 'Chromium', 'User Data')],
      ['brave', p.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data')], ...channels(p.join(local, 'Microsoft'), 'Edge', /^Edge( |$)/i, 'edge', p),
      ['vivaldi', p.join(local, 'Vivaldi', 'User Data')], ['opera', p.join(roaming, 'Opera Software', 'Opera Stable')],
    ];
  }
  if (platform === 'darwin') {
    const support = p.join(home, 'Library', 'Application Support');
    return [
      ['chrome', p.join(support, 'Google', 'Chrome')], ['chrome', p.join(support, 'Google', 'Chrome Beta')], ['chrome', p.join(support, 'Google', 'Chrome Canary')],
      ['chromium', p.join(support, 'Chromium')], ['brave', p.join(support, 'BraveSoftware', 'Brave-Browser')],
      ['edge', p.join(support, 'Microsoft Edge')], ['edge', p.join(support, 'Microsoft Edge Beta')], ['edge', p.join(support, 'Microsoft Edge Dev')], ['vivaldi', p.join(support, 'Vivaldi')], ['opera', p.join(support, 'com.operasoftware.Opera')],
    ];
  }
  const config = env.XDG_CONFIG_HOME || p.join(home, '.config');
  const flatpak = p.join(home, '.var', 'app');
  return [
    ['chrome', p.join(config, 'google-chrome')], ['chrome', p.join(config, 'google-chrome-beta')], ['chrome', p.join(config, 'google-chrome-unstable')], ['chrome', p.join(flatpak, 'com.google.Chrome', 'config', 'google-chrome')],
    ['chromium', p.join(config, 'chromium')], ['chromium', p.join(home, 'snap', 'chromium', 'common', 'chromium')], ['chromium', p.join(flatpak, 'org.chromium.Chromium', 'config', 'chromium')],
    ['brave', p.join(config, 'BraveSoftware', 'Brave-Browser')], ['edge', p.join(config, 'microsoft-edge')], ['edge', p.join(config, 'microsoft-edge-beta')], ['edge', p.join(config, 'microsoft-edge-dev')],
    ['vivaldi', p.join(config, 'vivaldi')], ['opera', p.join(config, 'opera')],
  ];
}

/** Where Firefox keeps its profiles.ini per OS (a folder that holds it means Firefox is installed). */
export function firefoxFolders(scan: ScanEnv, p: Paths = path): string[] {
  const { home, platform } = scan;
  if (platform === 'win32') return [p.join(roamingOf(scan, p), 'Mozilla', 'Firefox')];
  if (platform === 'darwin') return [p.join(home, 'Library', 'Application Support', 'Firefox')];
  // Firefox 162 on a fresh user keeps its profiles in the XDG config folder; older ones, and the snap and flatpak builds, in their own .mozilla
  return [
    p.join(home, '.mozilla', 'firefox'), p.join(scan.env?.XDG_CONFIG_HOME || p.join(home, '.config'), 'mozilla', 'firefox'),
    p.join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox'), p.join(home, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'),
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
  const guided = (browser: BrowserKind, dirs: string[]): FoundSource => ({ id: browser, browser, label: browserName(browser), method: 'guided', page: exportAddress(browser), dirs });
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
        label: profiles.length > 1 ? `${browserName(browser)} (${profile.name})` : browserName(browser),
      });
    }
  }
  const firefox = firefoxFolders(scan).filter((dir) => existsSync(path.join(dir, 'profiles.ini')));
  if (firefox.length) out.push(guided('firefox', firefox.flatMap((dir) => [dir, path.join(dir, 'Profiles')]))); // Windows and Mac keep the profiles one folder deeper
  return out;
}

/** What the RPC and the panel see of a source: no file path. */
export const publicSource = ({ loginData: _loginData, dirs: _dirs, ...source }: FoundSource): BrowserSource => source;
