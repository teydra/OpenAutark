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
/** What electron-updater's own requests fail with. */
const httpError = (status: number): Error => {
  const { createHttpError } = createRequire(require.resolve('electron-updater'))('builder-util-runtime');
  return createHttpError({ statusCode: status, statusMessage: 'scripted', headers: {} });
};

/**
 * The version the real provider finds on a GitHub with these releases, newest first, for an app running `current`. A
 * release in `hidden` is in the feed while its files are not public (a draft whose tag is pushed) or cannot be read.
 */
async function found(releases: readonly string[], current: string, allowPrerelease: boolean, hidden: Record<string, Error> = {}): Promise<string> {
  const { GitHubProvider } = require('electron-updater/out/providers/GitHubProvider.js');
  const official = releases.find((tag) => /^v\d+\.\d+\.\d+$/.test(tag) && !hidden[tag]);
  const request = async (options: { path: string }): Promise<string> => {
    if (options.path.endsWith('/releases.atom')) {
      return `<feed>${releases.map((tag) => `<entry><title>${tag}</title><link rel="alternate" href="https://github.com/teydra/OpenAutark/releases/tag/${tag}"/><content>-</content></entry>`).join('')}</feed>`;
    }
    if (options.path.endsWith('/releases/latest')) return JSON.stringify({ tag_name: official });
    const unread = releases.find((tag) => options.path.includes(`/releases/download/${tag}/`) && hidden[tag]);
    if (unread) throw hidden[unread];
    const file = /\/releases\/download\/v([^/]+)\/latest\.yml$/.exec(options.path);
    if (!file) throw httpError(404); // a beta release carries the usual latest.yml, no beta.yml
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

/** The service of an app running `version`, switch on, whose checks go through the real provider (found). */
function onGitHub(version: string, releases: readonly string[], hidden: Record<string, Error>) {
  const h = harness({ beta: () => true, version });
  const asked: boolean[] = [];
  h.updater.checkForUpdates = async () => {
    asked.push(h.updater.allowPrerelease);
    h.emit('checking-for-update');
    try {
      const newest = await found(releases, version, h.updater.allowPrerelease, hidden);
      if (compareAppVersions(newest, version) > 0) h.emit('update-available', { version: newest });
      else h.emit('update-not-available');
      return null;
    } catch (error) { h.emit('error', error); throw error; }
  };
  return { ...h, asked };
}

test('a release in the making on top of the feed is no failed check: the official version holds, nobody gets an older one', async () => {
  for (const [version, releases, status, offered] of [
    ['0.3.69', ['v0.3.70-beta.1', 'v0.3.69'], 'current', undefined],
    ['0.3.68', ['v0.3.70-beta.1', 'v0.3.69', 'v0.3.68'], 'available', '0.3.69'],
    ['0.3.69', ['v0.3.70', 'v0.3.69'], 'current', undefined],
    ['0.3.70-beta.1', ['v0.3.70', 'v0.3.70-beta.1', 'v0.3.69'], 'current', undefined],
    ['0.3.70-beta.1', ['v0.3.70-beta.2', 'v0.3.70-beta.1', 'v0.3.69'], 'current', undefined],
    ['0.3.69', ['library-catalog', 'v0.3.69'], 'current', undefined], // a release that is no version
  ] as const) {
    const hidden = { [releases[0]]: httpError(404) };
    await assert.rejects(found(releases, version, true, hidden), { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' });
    const h = onGitHub(version, releases, hidden);
    await h.service.check();
    assert.deepEqual([h.service.state.status, h.service.state.availableVersion, h.service.state.failure], [status, offered, undefined], `${version} under ${releases[0]}`);
    assert.deepEqual(h.asked, [true, false], 'once with betas, once without');
    await h.service.check();
    assert.deepEqual(h.asked.slice(2), [true, false], 'the next check looks for betas again');
  }
});

test('a check that cannot reach GitHub stays a failed check', async () => {
  for (const error of [Object.assign(new Error('reset'), { code: 'ECONNRESET' }), httpError(503)]) {
    const h = onGitHub('0.3.68', ['v0.3.70-beta.1', 'v0.3.69'], { 'v0.3.70-beta.1': error });
    await h.service.check();
    assert.deepEqual([h.service.state.status, h.service.state.failure], ['error', 'check']);
    assert.deepEqual(h.asked, [true]);
  }
});

test('an app that starts with the switch on checks once, and again only when the first check came before its settings', async () => {
  let on = true; // the settings are read before the first check
  const early = harness({ beta: () => on, script: { version: null } });
  early.service.start();
  await early.service.channelChanged();
  assert.equal(early.calls.check, 0, 'the first check asks the switch itself');
  await early.clock.advance(3000);
  assert.deepEqual([early.calls.check, early.updater.allowPrerelease], [1, true]);
  on = false;
  const late = harness({ beta: () => on, script: { version: null } });
  late.service.start();
  await late.clock.advance(3000);
  assert.deepEqual([late.calls.check, late.updater.allowPrerelease], [1, false]);
  on = true;
  await late.service.channelChanged();
  assert.deepEqual([late.calls.check, late.updater.allowPrerelease], [2, true]);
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

test('a beta that the official feed names by mistake is neither offered nor downloaded with the switch off', async () => {
  const script = { version: '0.3.0-beta.1' };
  const h = harness({ autoDownload: () => true, script });
  await h.service.check();
  await settle();
  assert.deepEqual([h.service.state.status, h.service.state.availableVersion, h.calls.check, h.calls.download], ['current', undefined, 1, 0]);
  script.version = '0.3.0';
  await h.service.check();
  await settle();
  assert.deepEqual([h.service.state.status, h.service.state.availableVersion], ['downloaded', '0.3.0']);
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
