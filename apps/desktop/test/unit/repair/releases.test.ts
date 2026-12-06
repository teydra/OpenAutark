import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listRepairReleases, repairReleaseUrl } from '../../../src/runtime/repair/releases.ts';

test('picks the desktop asset for the platform, uses safe official URLs and allows another page', async () => {
  const mock: typeof fetch = async (input, init) => {
    assert.match(String(input), /^https:\/\/api\.github\.com\/repos\/teydra\/OpenAutark\/releases\?per_page=\d+&page=2$/);
    assert.equal(init?.redirect, 'error');
    return Response.json([
      { tag_name: 'v0.3.20', assets: [{ name: 'autark-linux-x64.AppImage', state: 'uploaded' }, { name: 'autark-windows-x64.exe', state: 'new' }] },
      { tag_name: 'v0.3.19-rc.1', prerelease: true, assets: [{ name: 'autark-android.apk' }] },
      { tag_name: 'v0.3.18', draft: true },
      { tag_name: 'v0.3.17/other' },
    ], { headers: { Link: '<https://api.github.com/ignored>; rel="next"' } });
  };
  assert.deepEqual(await listRepairReleases(2, undefined, mock, 'linux', 'x64'), {
    versions: [
      { version: '0.3.20', downloadable: true, prerelease: false },
      { version: '0.3.19-rc.1', downloadable: false, prerelease: true },
    ],
    more: true,
  });
  assert.equal((await listRepairReleases(2, undefined, mock, 'win32', 'x64')).versions[0].downloadable, false);
  assert.match(repairReleaseUrl('0.3.20', true, 'linux', 'x64'), /download\/v0.3.20\/autark-linux-x64\.AppImage$/);
  assert.match(repairReleaseUrl('0.3.20', true, 'win32', 'x64'), /download\/v0.3.20\/autark-windows-x64\.exe$/);
  assert.match(repairReleaseUrl('0.3.14', true, 'darwin', 'arm64'), /download\/v0.3.14\/autark-mac-universal\.dmg$/);
  assert.match(repairReleaseUrl('0.3.20', true, 'linux', 'arm64'), /tag\/v0.3.20$/);
  assert.throws(() => repairReleaseUrl('foo/bar', false), /Choose an Autark version/);
});

test('release feed failure and invalid pages have useful errors', async () => {
  await assert.rejects(listRepairReleases(0), /Choose a release list page/);
  await assert.rejects(listRepairReleases(1, undefined, async () => new Response(null, { status: 403 })), /open GitHub releases/);
});
