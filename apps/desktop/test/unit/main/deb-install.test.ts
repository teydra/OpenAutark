// A Linux .deb install belongs to the system's package manager: Autark finds that out from resources/package-type; where
// it cannot install a package itself (deb-self-update.test.ts has where it can) it only offers the new .deb as a download
// with the terminal command, takes no build from a file, and the repair screen offers .deb files. The AppImage keeps its
// names and its self-update.
// Owns: these assertions. Never: electron, network, dpkg or a real install.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installedFromDeb } from '../../../src/host/package-format.ts';
import { downloadURL } from '../../../src/main/updates/release.ts';
import { DesktopUpdates } from '../../../src/main/updates-wiring.ts';
import { listRepairReleases, repairReleaseUrl } from '../../../src/runtime/repair/releases.ts';
import { aboutUpdateAction, autoDownloadApplies, updateControl } from '../../../src/ui/shell/update-control.ts';
import { desktopDeps, harness, settle } from './update-fakes.ts';

const LATEST = 'https://github.com/teydra/OpenAutark/releases/latest/download/';

test('only a Linux app with the deb marker beside it counts as a .deb install', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-deb-'));
  try {
    const exe = path.join(dir, 'autark');
    assert.equal(installedFromDeb('linux', exe), false, 'an AppImage has no marker');
    mkdirSync(path.join(dir, 'resources'));
    writeFileSync(path.join(dir, 'resources', 'package-type'), 'deb\n');
    assert.equal(installedFromDeb('linux', exe), true);
    assert.equal(installedFromDeb('win32', exe), false);
    writeFileSync(path.join(dir, 'resources', 'package-type'), 'rpm');
    assert.equal(installedFromDeb('linux', exe), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('.deb without self-update: the new package is offered as a download, even with automatic downloads on', async () => {
  const h = harness({ platform: 'linux', deb: true, autoDownload: () => true });
  assert.equal(h.service.state.automaticInstall, false);
  assert.equal(h.service.state.downloadURL, `${LATEST}autark-linux-x64.deb`);
  await h.service.check();
  await settle();
  assert.equal(h.service.state.status, 'available');
  assert.deepEqual(h.opened, []);
  await h.service.apply();
  assert.deepEqual(h.opened, [`${LATEST}autark-linux-x64.deb`]);
  assert.equal(h.calls.download, 0, 'electron-updater never downloads the package');
  assert.equal(h.calls.install, 0, 'and never installs it (that would ask for root)');
  assert.equal(updateControl(h.service.state, 'linux')?.label, 'Download');
  assert.match(aboutUpdateAction(h.service.state)?.hint ?? '', /run in a terminal: sudo apt install "\$\(ls -t ~\/Downloads\/autark-linux-x64\*\.deb \| head -n1\)"/);
  assert.equal(autoDownloadApplies(h.service.state), false);
  h.service.dispose();
});

test('AppImage: still updates itself and downloads the AppImage', () => {
  const h = harness({ platform: 'linux' });
  assert.equal(h.service.state.automaticInstall, true);
  assert.equal(h.service.state.downloadURL, downloadURL('linux', 'x64'));
  assert.equal(h.service.state.downloadURL, `${LATEST}autark-linux-x64.AppImage`);
  h.service.dispose();
});

test('.deb: a build from a file is refused before anything drains', async () => {
  const { deps, order } = desktopDeps({ platform: 'linux', deb: true });
  let spawned = false;
  deps.install = {
    pid: 1, exe: '/opt/Autark/autark', appImage: '/home/me/Other.AppImage', logs: '/tmp/logs', quit: () => {},
    exists: () => true, spawn: () => { spawned = true; },
  };
  const updates = new DesktopUpdates(deps);
  await assert.rejects(updates.installFile('/home/me/new.AppImage'), /installed from a \.deb package/);
  await settle();
  assert.equal(spawned, false, 'an AppImage path inherited from another program is never overwritten');
  assert.deepEqual(order, ['resume'], 'only the cancel the runtime always hears');
  updates.dispose();
});

test('.deb: the repair screen offers .deb files, and the release page where a version has none', async () => {
  const mock: typeof fetch = async () => Response.json([
    { tag_name: 'v0.3.37', assets: [{ name: 'autark-linux-x64.AppImage' }, { name: 'autark-linux-x64.deb' }] },
    { tag_name: 'v0.3.36', assets: [{ name: 'autark-linux-x64.AppImage' }] },
  ]);
  const { versions } = await listRepairReleases(1, undefined, mock, 'linux', 'x64', true);
  assert.deepEqual(versions.map((item) => item.downloadable), [true, false]);
  assert.match(repairReleaseUrl('0.3.37', true, 'linux', 'x64', true), /download\/v0\.3\.37\/autark-linux-x64\.deb$/);
});

test('the Linux build makes the AppImage and the .deb, and switches no sandbox off', () => {
  const pkg = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8')) as {
    build: { linux: { target: string[]; artifactName: string; executableArgs?: string[] }; deb: { depends: string[]; executableArgs?: string[]; afterInstall?: string } };
  };
  assert.deepEqual(pkg.build.linux.target, ['AppImage', 'deb']);
  assert.equal(pkg.build.linux.artifactName, 'autark-linux-x64.${ext}', 'the AppImage keeps its name');
  assert.ok(pkg.build.deb.depends.includes('libsecret-1-0'));
  assert.ok(pkg.build.deb.depends.includes('libasound2t64 | libasound2'));
  assert.equal(pkg.build.linux.executableArgs, undefined);
  assert.equal(pkg.build.deb.executableArgs, undefined);
  assert.equal(pkg.build.deb.afterInstall, undefined, "electron-builder's own install script (AppArmor profile) runs");
});
