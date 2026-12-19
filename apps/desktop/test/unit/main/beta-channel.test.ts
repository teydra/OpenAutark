// The beta channel of the desktop updater (to-do 2.1.21): who hears of a beta, which version ranks higher, and what the
// switch does while an update is on its way – with the pinned electron-updater's own GitHub provider on a scripted GitHub.
// Owns: these assertions only. Never: network access.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installedPackageVersion } from '../../../src/main/linux-package.ts';
import { offersBetas } from '../../../src/shared/model/autark-releases.ts';
import { compareAppVersions } from '../../../src/shared/model/devices.ts';
import { harness, settle } from './update-fakes.ts';

const require = createRequire(import.meta.url);

/** The version the real provider finds on a GitHub with these releases, newest first, for an app running `current`. */
async function found(releases: readonly string[], current: string, allowPrerelease: boolean): Promise<string> {
  const { GitHubProvider } = require('electron-updater/out/providers/GitHubProvider.js');
  const official = releases.find((tag) => /^v\d+\.\d+\.\d+$/.test(tag));
  const request = async (options: { path: string }): Promise<string> => {
    if (options.path.endsWith('/releases.atom')) {
      return `<feed>${releases.map((tag) => `<entry><title>${tag}</title><link rel="alternate" href="https://github.com/teydra/OpenAutark/releases/tag/${tag}"/><content>-</content></entry>`).join('')}</feed>`;
    }
    if (options.path.endsWith('/releases/latest')) return JSON.stringify({ tag_name: official });
    const file = /\/releases\/download\/v([^/]+)\/latest\.yml$/.exec(options.path);
    if (!file) throw new Error(`404 ${options.path}`); // a beta release carries the usual latest.yml, no beta.yml
    return `version: ${file[1]}\nfiles:\n  - url: autark-windows-x64.exe\n    sha512: x\n    size: 1\npath: autark-windows-x64.exe\nsha512: x\nreleaseDate: '2026-12-19T00:00:00.000Z'\n`;
  };
  const provider = new GitHubProvider({ provider: 'github', owner: 'teydra', repo: 'OpenAutark' }, { allowPrerelease, currentVersion: current, channel: null, fullChangelog: false }, { executor: { request }, platform: 'win32', isUseMultipleRangeRequest: false });
  return (await provider.getLatestVersion()).version;
}

test('a beta reaches only a person with the switch on, an official version everyone', async () => {
  const beta = ['v0.3.70-beta.2', 'v0.3.70-beta.1', 'v0.3.69'];
  assert.equal(await found(beta, '0.3.69', false), '0.3.69');
  assert.equal(await found(beta, '0.3.69', true), '0.3.70-beta.2');
  assert.equal(await found(beta, '0.3.70-beta.1', true), '0.3.70-beta.2');
  const official = ['v0.3.70', ...beta];
  for (const [current, on] of [['0.3.69', false], ['0.3.69', true], ['0.3.70-beta.2', true], ['0.3.70-beta.2', false]] as const) {
    assert.equal(await found(official, current, on), '0.3.70', `${current}, switch ${on ? 'on' : 'off'}`);
  }
});

test('an official version ranks above its own betas and below the next ones, for the app and for electron-updater', () => {
  const semver = createRequire(require.resolve('electron-updater'))('semver');
  const order = ['0.3.69', '0.3.70-beta.1', '0.3.70-beta.2', '0.3.70-beta.10', '0.3.70', '0.3.71-beta.1', '0.3.71'];
  for (let i = 1; i < order.length; i++) {
    assert.ok(compareAppVersions(order[i]!, order[i - 1]!) > 0, `${order[i]} > ${order[i - 1]}`);
    assert.ok(semver.gt(order[i], order[i - 1]), `semver: ${order[i]} > ${order[i - 1]}`);
  }
});

test('an installed Linux beta package reads as the app writes its version, so the official one is newer', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'autark-beta-'));
  try {
    mkdirSync(path.join(root, 'var', 'lib', 'dpkg'), { recursive: true });
    writeFileSync(path.join(root, 'var', 'lib', 'dpkg', 'status'), 'Package: autark\nStatus: install ok installed\nVersion: 0.3.70~beta.1\n');
    assert.equal(installedPackageVersion(root), '0.3.70-beta.1');
    assert.ok(compareAppVersions('0.3.70', installedPackageVersion(root)!) > 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Apple devices have no betas', () => {
  assert.deepEqual(['win32', 'linux', 'android', 'darwin', 'ios'].filter(offersBetas), ['win32', 'linux', 'android']);
});

test('every check asks the switch; nobody gets an older version', async () => {
  let on = false;
  const h = harness({ beta: () => on, script: { version: null } });
  await h.service.check();
  assert.equal(h.updater.allowPrerelease, false);
  on = true;
  await h.service.channelChanged();
  assert.equal(h.updater.allowPrerelease, true);
  assert.equal(h.calls.check, 2, 'turned on, it looks at once');
  assert.equal(h.updater.allowDowngrade, false);
});

test('switched off, a downloaded beta is let go and never installs by itself; the official version still comes', async () => {
  let on = true;
  const script: { version: string | null } = { version: '0.3.0-beta.1' };
  const h = harness({ beta: () => on, autoDownload: () => true, script });
  await h.service.check();
  await settle();
  assert.equal(h.service.state.status, 'downloaded');
  assert.match(h.service.state.downloadURL ?? '', /\/download\/v0\.3\.0-beta\.1\//);
  on = false;
  script.version = null;
  await h.service.channelChanged();
  assert.equal(h.service.state.status, 'current');
  assert.equal(h.service.state.availableVersion, undefined);
  assert.match(h.service.state.downloadURL ?? '', /\/latest\/download\//);
  await h.clock.advance(10 * 60_000);
  assert.equal(h.calls.install, 0);
  script.version = '0.3.0';
  await h.service.check();
  await settle();
  assert.equal(h.service.state.availableVersion, '0.3.0');
  assert.equal(h.service.state.status, 'downloaded');
});

test('switched off while the check runs, the beta it finds is not downloaded', async () => {
  let on = true;
  let release = () => {};
  const script: { version: string | null; hold?: Promise<void> } = { version: '0.3.0-beta.1', hold: new Promise((resolve) => { release = resolve; }) };
  const h = harness({ beta: () => on, autoDownload: () => true, script });
  const check = h.service.check();
  on = false;
  await h.service.channelChanged();
  assert.equal(h.calls.check, 1, 'the running check comes back to it');
  h.updater.checkForUpdates = async () => { h.calls.check += 1; assert.equal(h.updater.allowPrerelease, false); h.emit('update-not-available'); return null; };
  release();
  await check;
  assert.equal(h.calls.check, 2);
  assert.equal(h.calls.download, 0);
  assert.equal(h.service.state.status, 'current');
});
