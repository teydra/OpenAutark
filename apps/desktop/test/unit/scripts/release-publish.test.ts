// scripts/release-publish.mjs: a release goes public only inside publish-release.yml on main. An official version only after
// Stanislaus approved that run in the environment "release" (owner 17.12.2026 #271: no release without his word); a beta
// without it (owner 22.12.2026, task 2.1.108), with every other gate the same; and only once the files people fetch are all
// there. It attaches SHA256SUMS.txt on the way. Synthetic API answers; no network.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { neededFiles, publishRelease, ReleasePublishError } from '../../../scripts/release-publish.mjs';

const script = fileURLToPath(new URL('../../../scripts/release-publish.mjs', import.meta.url));
const ACTIONS = {
  GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'teydra/OpenAutark', GITHUB_REF: 'refs/heads/main', GITHUB_RUN_ID: '42',
  GITHUB_WORKFLOW_REF: 'teydra/OpenAutark/.github/workflows/publish-release.yml@refs/heads/main', GITHUB_TOKEN: 'x',
};
const RUN = { path: '.github/workflows/publish-release.yml', head_branch: 'main', status: 'in_progress' };
const APPROVED = [{ state: 'approved', user: { login: 'teydra' }, environments: [{ name: 'release' }], comment: 'go' }];
const DRAFT = [{ id: 7, tag_name: 'v0.3.71', draft: true, prerelease: false }];
const BETA = 'v0.3.76-beta.1';
const BETA_DRAFT = [{ id: 8, tag_name: BETA, draft: true, prerelease: true }];

type Asset = { id: number; name: string; state: string; size: number; digest?: string; text?: string };
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
/** Names and sizes as in v0.3.77-beta.2 (a beta) and v0.3.76 (an official version), beside the interface files, named by their hash. */
const BETA_FILES: Record<string, number> = {
  'autark-android-lite.apk': 16032666, 'autark-android-proot-source.tar.gz': 1311801, 'autark-android.apk': 16032666,
  'autark-linux-x64.AppImage': 158521618, 'autark-linux-x64.deb': 133808752, 'autark-runtime-linux-x64.tar.gz': 3921624,
  'autark-runtime-linux-x64.tar.gz.sha256': 98, 'autark-windows-x64.exe': 142000944, 'autark-windows-x64.exe.blockmap': 150225,
  'compiled-v0.3.77-beta.2.zip': 22124727, 'install-runtime.sh': 9172, 'latest-android-lite.json': 337, 'latest-android.json': 315,
  'latest-linux.yml': 531, 'latest.yml': 349, 'native-linux.json': 676, 'native-linux.png': 47550, 'ui.json': 35170, 'ui.json.sig': 64,
};
const OFFICIAL_FILES: Record<string, number> = {
  'Autark-0.3.76-mac-universal-notarized.dmg': 311664956, 'autark-android-lite.apk': 15979418, 'autark-android-proot-source.tar.gz': 1311801,
  'autark-android.apk': 15979418, 'autark-linux-x64.AppImage': 158431379, 'autark-linux-x64.deb': 133718852,
  'autark-mac-universal-notarized.zip': 278363317, 'autark-runtime-linux-x64.tar.gz': 3874990, 'autark-runtime-linux-x64.tar.gz.sha256': 98,
  'autark-windows-x64.exe': 141918888, 'autark-windows-x64.exe.blockmap': 149987, 'compiled-v0.3.76.zip': 21821535, 'install-runtime.sh': 9172,
  'latest-android-lite.json': 323, 'latest-android.json': 301, 'latest-linux.yml': 524, 'latest-mac.yml': 368, 'latest.yml': 342,
  'native-linux.json': 662, 'native-linux.png': 47550, 'ui.json': 35170, 'ui.json.sig': 64,
};
const UI = Array.from({ length: 295 }, (_, i) => ({ sha256: i.toString(16).padStart(64, '0'), bytes: 1000 + i }));
const FEEDS: Record<string, string[]> = {
  'latest.yml': ['autark-windows-x64.exe'], 'latest-linux.yml': ['autark-linux-x64.AppImage', 'autark-linux-x64.deb'],
  'latest-mac.yml': ['autark-mac-universal-notarized.zip'],
};
const PHONES: Record<string, string> = { 'latest-android.json': 'autark-android.apk', 'latest-android-lite.json': 'autark-android-lite.apk' };

/** Every asset of a complete release of `tag`, the lists with the text the build writes. */
function complete(tag: string): Asset[] {
  const files = tag.includes('-beta.') ? BETA_FILES : OFFICIAL_FILES;
  const text = (name: string) => name === 'ui.json' ? JSON.stringify({ n: 1, shell: 2, files: Object.fromEntries(UI.map((f, i) => [`f${i}.js`, f])) })
    : PHONES[name] ? `${JSON.stringify({ versionCode: 92, versionName: tag.slice(1), url: `https://github.com/teydra/OpenAutark/releases/download/${tag}/${PHONES[name]}`, sha256: 'ab', bytes: files[PHONES[name]] })}\n`
    : FEEDS[name] && `version: ${tag.slice(1)}\nfiles:\n${FEEDS[name].map((url) => `  - url: ${url}\n    sha512: AbC/+==\n    size: ${files[url]}\n${url.endsWith('.AppImage') ? '    blockMapSize: 166000\n' : ''}`).join('')}path: ${FEEDS[name][0]}\nsha512: AbC/+==\nreleaseDate: '2026-12-28T03:50:00.000Z'\n`;
  const named = Object.entries(files).map(([name, size]) => ({ name: name.replace('0.3.76', tag.slice(1)), size, text: text(name) }));
  return [...UI.map((f) => ({ name: f.sha256, size: f.bytes })), ...named]
    .map((f, i) => ({ id: 1000 + i, state: 'uploaded', digest: `sha256:${/^[0-9a-f]{64}$/.test(f.name) ? f.name : sha256(f.name)}`, ...f }));
}
const without = (assets: Asset[], ...names: string[]) => assets.filter((a) => !names.includes(a.name));
const changed = (assets: Asset[], name: string, change: Partial<Asset>) => assets.map((a) => (a.name === name ? { ...a, ...change } : a));

function github({ run = RUN, approvals = APPROVED, releases = DRAFT, assets = complete(releases[0]?.tag_name ?? BETA), stored = (body: string) => ({ state: 'uploaded', digest: `sha256:${sha256(body)}` }) } = {}) {
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  const call = async (method: string, url: string, body?: unknown) => {
    calls.push({ method, url, body });
    if (url.endsWith('/approvals')) return approvals;
    if (url.includes('/actions/runs/')) return run;
    if (url.includes('/releases?')) return releases;
    const page = /\/releases\/\d+\/assets\?per_page=100&page=(\d+)$/.exec(url);
    if (page) return assets.slice((Number(page[1]) - 1) * 100, Number(page[1]) * 100).map(({ text: _, ...asset }) => asset);
    if (method === 'DELETE' && /\/releases\/assets\/\d+$/.test(url)) return null;
    if (method === 'POST' && url.startsWith('https://uploads.github.com/')) return stored(body as string);
    const file = /\/releases\/assets\/(\d+)$/.exec(url);
    if (file) return assets.find((a) => a.id === Number(file[1]))?.text;
    if (method === 'PATCH') return {};
    throw new Error(`unexpected ${method} ${url}`);
  };
  return { call, calls, patches: () => calls.filter((c) => c.method === 'PATCH') };
}
const sourceGate = () => ({});

test('without GitHub Actions (a PC) it refuses, also as a dry run, and calls nothing', async () => {
  const gh = github();
  await assert.rejects(publishRelease({ tag: 'v0.3.71', env: { GITHUB_TOKEN: 'x' }, dryRun: true, call: gh.call, sourceGate }), ReleasePublishError);
  assert.equal(gh.calls.length, 0);
});

test('the CLI dry run without approval stops with exit 1', () => {
  const env = { ...process.env, GITHUB_ACTIONS: '', GITHUB_TOKEN: '', GH_TOKEN: '' };
  const r = spawnSync(process.execPath, [script, '--tag', 'v0.3.71', '--dry-run'], { env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Release publish refused: .*publish-release\.yml/);
});

test('another workflow or another branch does not publish', async () => {
  for (const change of [{ GITHUB_WORKFLOW_REF: 'teydra/OpenAutark/.github/workflows/build.yml@refs/heads/main' },
    { GITHUB_WORKFLOW_REF: 'teydra/OpenAutark/.github/workflows/publish-release.yml@refs/heads/x' }, { GITHUB_REF: 'refs/heads/x' },
    { GITHUB_REPOSITORY: 'someone/OpenAutark' }]) {
    const gh = github();
    await assert.rejects(publishRelease({ tag: 'v0.3.71', env: { ...ACTIONS, ...change }, call: gh.call, sourceGate }), ReleasePublishError);
    assert.equal(gh.patches().length, 0);
  }
});

test('a run nobody approved, or approved by someone else or for another environment, stays a draft', async () => {
  for (const approvals of [[], [{ ...APPROVED[0], state: 'rejected' }], [{ ...APPROVED[0], user: { login: 'felix-bot' } }],
    [{ ...APPROVED[0], environments: [{ name: 'android-release' }] }]]) {
    const gh = github({ approvals });
    await assert.rejects(publishRelease({ tag: 'v0.3.71', env: ACTIONS, call: gh.call, sourceGate }), /approved this run/);
    assert.equal(gh.patches().length, 0);
  }
});

test('a run whose API record is not this workflow on main is refused', async () => {
  const gh = github({ run: { ...RUN, path: '.github/workflows/build.yml' } });
  await assert.rejects(publishRelease({ tag: 'v0.3.71', env: ACTIONS, call: gh.call, sourceGate }), /not a running publish-release/);
});

test('a published release, a missing draft or a wrong prerelease mark is refused', async () => {
  for (const releases of [[{ ...DRAFT[0], draft: false }], [], [{ ...DRAFT[0], prerelease: true }]]) {
    const gh = github({ releases });
    await assert.rejects(publishRelease({ tag: 'v0.3.71', env: ACTIONS, call: gh.call, sourceGate }), ReleasePublishError);
    assert.equal(gh.patches().length, 0);
  }
});

test('the source gate (RELEASE_LOCK, tag on main) runs before anything is published', async () => {
  const gh = github();
  const locked = () => { throw new Error('Release locked by RELEASE_LOCK'); };
  await assert.rejects(publishRelease({ tag: 'v0.3.71', env: ACTIONS, call: gh.call, sourceGate: locked }), /RELEASE_LOCK/);
  assert.equal(gh.patches().length, 0);
});

test('approved: a dry run publishes nothing; the real run publishes the draft as latest', async () => {
  const dry = github();
  assert.deepEqual(await publishRelease({ tag: 'v0.3.71', env: ACTIONS, dryRun: true, call: dry.call, sourceGate }),
    { tag: 'v0.3.71', approvedBy: 'teydra', published: false, sums: 20 });
  assert.equal(dry.patches().length, 0);
  const real = github();
  await publishRelease({ tag: 'v0.3.71', env: ACTIONS, call: real.call, sourceGate });
  assert.deepEqual(real.patches(), [{ method: 'PATCH', url: '/repos/teydra/OpenAutark/releases/7', body: { draft: false, prerelease: false, make_latest: 'true' } }]);
});

test('an official version nobody approved is refused although all else fits, also as a dry run and with a beta draft beside it', async () => {
  for (const dryRun of [false, true]) {
    const gh = github({ approvals: [], releases: [...DRAFT, ...BETA_DRAFT] });
    await assert.rejects(publishRelease({ tag: 'v0.3.71', env: ACTIONS, dryRun, call: gh.call, sourceGate }), /Nobody of teydra approved this run/);
    assert.equal(gh.patches().length, 0);
  }
});

test('a beta nobody approved is published as a prerelease and never becomes latest', async () => {
  const dry = github({ approvals: [], releases: BETA_DRAFT });
  assert.deepEqual(await publishRelease({ tag: BETA, env: ACTIONS, dryRun: true, call: dry.call, sourceGate }), { tag: BETA, approvedBy: null, published: false, sums: 17 });
  assert.equal(dry.patches().length, 0);
  const gh = github({ approvals: [], releases: BETA_DRAFT });
  assert.deepEqual(await publishRelease({ tag: BETA, env: ACTIONS, call: gh.call, sourceGate }), { tag: BETA, approvedBy: null, published: true, sums: 17 });
  assert.deepEqual(gh.patches(), [{ method: 'PATCH', url: '/repos/teydra/OpenAutark/releases/8', body: { draft: false, prerelease: true, make_latest: 'false' } }]);
});

test('every other gate holds for a beta too', async () => {
  const locked = () => { throw new Error('Release locked by RELEASE_LOCK'); };
  const cases: Array<[string, Parameters<typeof github>[0], Partial<typeof ACTIONS>, () => unknown, RegExp]> = [
    ['RELEASE_LOCK or a commit off main', {}, {}, locked, /RELEASE_LOCK/],
    ['a draft without the prerelease mark', { releases: [{ ...BETA_DRAFT[0], prerelease: false }] }, {}, sourceGate, /A beta is a prerelease/],
    ['already published', { releases: [{ ...BETA_DRAFT[0], draft: false }] }, {}, sourceGate, /already published/],
    ['no draft', { releases: DRAFT }, {}, sourceGate, /found 0/],
    ['two drafts', { releases: [...BETA_DRAFT, { ...BETA_DRAFT[0], id: 9 }] }, {}, sourceGate, /found 2/],
    ['another workflow by its API record', { run: { ...RUN, path: '.github/workflows/build.yml' } }, {}, sourceGate, /not a running publish-release/],
    ['another branch', {}, { GITHUB_REF: 'refs/heads/x' }, sourceGate, /from main only/],
    ['a PC', {}, { GITHUB_ACTIONS: '' }, sourceGate, /not from a PC/],
  ];
  for (const [name, answers, env, gate, reason] of cases) {
    const gh = github({ approvals: [], releases: BETA_DRAFT, ...answers });
    await assert.rejects(publishRelease({ tag: BETA, env: { ...ACTIONS, ...env }, call: gh.call, sourceGate: gate }), reason, name);
    assert.equal(gh.patches().length, 0, name);
  }
});

const writes = (calls: Array<{ method: string; url: string }>) => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url}`);
const UPLOAD = (id: number) => `POST https://uploads.github.com/repos/teydra/OpenAutark/releases/${id}/assets?name=SHA256SUMS.txt`;

test('SHA256SUMS.txt is attached before the draft goes public: one line per download, by its asset name', async () => {
  const dry = github();
  await publishRelease({ tag: 'v0.3.71', env: ACTIONS, dryRun: true, call: dry.call, sourceGate });
  assert.deepEqual(writes(dry.calls), [], 'a dry run uploads nothing');
  const assets = complete('v0.3.71');
  const gh = github({ assets });
  await publishRelease({ tag: 'v0.3.71', env: ACTIONS, call: gh.call, sourceGate });
  assert.deepEqual(writes(gh.calls), [UPLOAD(7), 'PATCH /repos/teydra/OpenAutark/releases/7']);
  const sums = gh.calls.find((c) => c.method === 'POST')!.body as string;
  assert.ok(sums.endsWith('\n') && !sums.includes('\r'), 'sha256sum -c reads LF lines');
  const lines = sums.slice(0, -1).split('\n').map((line) => /^([0-9a-f]{64}) {2}(\S+)$/.exec(line)!);
  const listed = Object.keys(OFFICIAL_FILES).map((name) => name.replace('0.3.76', '0.3.71')).filter((name) => !name.startsWith('ui.json')).sort();
  assert.deepEqual(lines.map((l) => l[2]), listed, 'no hash-named interface file, nothing that may be replaced later');
  for (const [, hash, name] of lines) assert.equal(`sha256:${hash}`, assets.find((a) => a.name === name)!.digest, name);
});

test('a SHA256SUMS.txt an earlier run left, also half uploaded, is replaced', async () => {
  for (const state of ['uploaded', 'starter']) {
    const assets = [...complete(BETA), { id: 5, name: 'SHA256SUMS.txt', state, size: 3 }];
    const gh = github({ approvals: [], releases: BETA_DRAFT, assets });
    assert.equal((await publishRelease({ tag: BETA, env: ACTIONS, call: gh.call, sourceGate })).sums, 17);
    assert.deepEqual(writes(gh.calls), ['DELETE /repos/teydra/OpenAutark/releases/assets/5', UPLOAD(8), 'PATCH /repos/teydra/OpenAutark/releases/8'], state);
  }
});

test('the release stays a draft when SHA256SUMS.txt does not arrive whole', async () => {
  for (const stored of [(_: string) => ({ state: 'starter', digest: '' }), (_: string) => ({ state: 'uploaded', digest: `sha256:${sha256('cut off')}` })]) {
    const gh = github({ stored });
    await assert.rejects(publishRelease({ tag: 'v0.3.71', env: ACTIONS, call: gh.call, sourceGate }), /SHA256SUMS\.txt did not arrive whole/);
    assert.equal(gh.patches().length, 0);
  }
});

test('the upload goes to uploads.github.com as plain text, and a 204 on DELETE is no error', async (t) => {
  const assets = [...complete(BETA), { id: 5, name: 'SHA256SUMS.txt', state: 'uploaded', size: 3 }];
  const gh = github({ approvals: [], releases: BETA_DRAFT, assets });
  const sent: Array<{ method: string; url: string; type?: string; body?: string }> = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    sent.push({ method: init.method, url, type: init.headers['content-type'], body: init.body });
    const answer = await gh.call(init.method, url.replace('https://api.github.com', ''), init.body);
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    return new Response(init.headers.accept === 'application/octet-stream' ? answer as string : JSON.stringify(answer));
  });
  await publishRelease({ tag: BETA, env: ACTIONS, sourceGate });
  const [removed, upload, patch] = sent.filter((s) => s.method !== 'GET');
  assert.equal(removed.url, 'https://api.github.com/repos/teydra/OpenAutark/releases/assets/5');
  assert.equal(`${upload.method} ${upload.url}`, UPLOAD(8));
  assert.equal(upload.type, 'text/plain; charset=utf-8');
  assert.match(upload.body!, /^[0-9a-f]{64} {2}autark-android-lite\.apk\n/, 'the text itself, not JSON');
  assert.equal(patch.type, 'application/json');
});

test('a download GitHub names no SHA-256 for is refused before anything is uploaded', async () => {
  const assets = changed(complete(BETA), 'autark-windows-x64.exe', { digest: undefined });
  await refusedFor(BETA, assets, /no SHA-256 for autark-windows-x64\.exe/);
  const gh = github({ releases: BETA_DRAFT, assets });
  await assert.rejects(publishRelease({ tag: BETA, env: ACTIONS, call: gh.call, sourceGate }));
  assert.deepEqual(writes(gh.calls), []);
});

/** Refused as a dry run and as a real one, nothing published, with this reason. */
async function refusedFor(tag: string, assets: Asset[], reason: RegExp) {
  for (const dryRun of [true, false]) {
    const gh = github({ releases: tag === BETA ? BETA_DRAFT : DRAFT, assets });
    await assert.rejects(publishRelease({ tag, env: ACTIONS, dryRun, call: gh.call, sourceGate }), (error: Error) => {
      assert.ok(error instanceof ReleasePublishError);
      assert.match(error.message, reason);
      return true;
    });
    assert.equal(gh.patches().length, 0);
  }
}

test('a file still being uploaded is refused, whether GitHub lists it as "starter" or leaves it out (0.3.77-beta.2)', async () => {
  await refusedFor(BETA, without(complete(BETA), 'autark-windows-x64.exe'), /autark-windows-x64\.exe is missing/);
  await refusedFor(BETA, changed(complete(BETA), 'autark-windows-x64.exe', { state: 'starter' }), /autark-windows-x64\.exe is not uploaded \(starter\)/);
  await refusedFor(BETA, changed(complete(BETA), 'native-linux.png', { state: 'starter' }), /native-linux\.png is not uploaded/);
});

test('each file people fetch is needed and may not be empty; the Mac files only in an official version', async () => {
  const both = ['autark-windows-x64.exe', 'autark-windows-x64.exe.blockmap', 'latest.yml', 'autark-linux-x64.AppImage', 'autark-linux-x64.deb', 'latest-linux.yml',
    'install-runtime.sh', 'autark-runtime-linux-x64.tar.gz', 'autark-runtime-linux-x64.tar.gz.sha256', 'autark-android.apk', 'autark-android-lite.apk',
    'latest-android.json', 'latest-android-lite.json'];
  const mac = ['latest-mac.yml', 'autark-mac-universal-notarized.zip', 'Autark-0.3.71-mac-universal-notarized.dmg'];
  assert.deepEqual(neededFiles(BETA), both);
  assert.deepEqual(neededFiles('v0.3.71'), [...both, ...mac]);
  for (const tag of [BETA, 'v0.3.71']) {
    for (const name of neededFiles(tag)) {
      await refusedFor(tag, without(complete(tag), name), new RegExp(`: ${name.replaceAll('.', '\\.')} is missing`));
      await refusedFor(tag, changed(complete(tag), name, { size: 0 }), new RegExp(`: ${name.replaceAll('.', '\\.')} is empty`));
    }
  }
  await refusedFor(BETA, [], /autark-windows-x64\.exe is missing.* and 3 more/);
});

test('a page GitHub answers short does not end the list: the starter asset behind it is found', async () => {
  const assets = changed(complete(BETA), 'autark-linux-x64.deb', { state: 'starter' });
  const gh = github({ releases: BETA_DRAFT, assets });
  const short = async (method: string, url: string, body?: unknown) => {
    const answer = await gh.call(method, url, body);
    return url.endsWith('&page=1') ? (answer as unknown[]).slice(1) : answer;
  };
  await assert.rejects(publishRelease({ tag: BETA, env: ACTIONS, call: short, sourceGate }), /autark-linux-x64\.deb is not uploaded/);
});

test('a list that does not fit the files beside it is refused: replaced, missing or unreadable', async () => {
  await refusedFor(BETA, changed(complete(BETA), 'autark-windows-x64.exe', { size: 141985392 }), /latest\.yml names autark-windows-x64\.exe with 142000944 bytes, the release has 141985392/);
  await refusedFor(BETA, changed(complete(BETA), 'autark-linux-x64.deb', { size: 5 }), /latest-linux\.yml names autark-linux-x64\.deb/);
  await refusedFor('v0.3.71', changed(complete('v0.3.71'), 'autark-mac-universal-notarized.zip', { size: 5 }), /latest-mac\.yml names autark-mac-universal-notarized\.zip/);
  await refusedFor(BETA, without(complete(BETA), UI[3].sha256), new RegExp(`ui\\.json names ${UI[3].sha256} with 1003 bytes, the release has none`));
  await refusedFor(BETA, changed(complete(BETA), 'latest.yml', { text: 'version: 0.3.76\n' }), /latest\.yml names no file/);
  await refusedFor(BETA, changed(complete(BETA), 'ui.json', { text: '{' }), /ui\.json cannot be read/);
  await refusedFor(BETA, changed(complete(BETA), 'ui.json', { text: '{"files":{"a.js":{}}}' }), /ui\.json names undefined/);
});

/** The release with the text of one list changed. */
const edited = (tag: string, list: string, change: (text: string) => string) => {
  const assets = complete(tag), text = assets.find((a) => a.name === list)!.text!;
  assert.notEqual(change(text), text, 'the case changes something');
  return changed(assets, list, { text: change(text) });
};
const DEB_ENTRY = / {2}- url: autark-linux-x64\.deb\n(?: {4}.*\n)+/;

test("an updater's list names exactly its files: one left out, twice, foreign or unreadable is refused", async () => {
  const linux = (entry: (found: string) => string) => edited(BETA, 'latest-linux.yml', (t) => t.replace(DEB_ENTRY, entry));
  await refusedFor(BETA, linux(() => ''), /latest-linux\.yml names autark-linux-x64\.AppImage instead of autark-linux-x64\.AppImage, autark-linux-x64\.deb/);
  await refusedFor(BETA, linux((entry) => entry + entry), /latest-linux\.yml names .* instead of/);
  await refusedFor(BETA, linux(() => '  - sha512: AbC/+==\n    url: missing.deb\n    size: 133808752\n'), /names autark-linux-x64\.AppImage, missing\.deb instead of/);
  await refusedFor(BETA, linux(() => '  - autark-linux-x64.deb\n'), /latest-linux\.yml cannot be read/);
  await refusedFor(BETA, edited(BETA, 'latest.yml', (t) => t.replaceAll('autark-windows-x64.exe', 'autark-linux-x64.deb')), /latest\.yml names autark-linux-x64\.deb instead of autark-windows-x64\.exe/);
  await refusedFor(BETA, edited(BETA, 'latest.yml', (t) => t.replace(/size: \d+/, '$&x')), /latest\.yml names autark-windows-x64\.exe with 142000944x bytes/);
  await refusedFor(BETA, edited(BETA, 'latest.yml', (t) => t.replace(/ +size: \d+\n/, '')), /latest\.yml names autark-windows-x64\.exe with undefined bytes/);
  await refusedFor('v0.3.71', edited('v0.3.71', 'latest-mac.yml', (t) => t.replaceAll('-notarized.zip', '.zip')), /latest-mac\.yml names autark-mac-universal\.zip instead of/);
});

test("an updater's list passes however its writer orders, quotes, indents or ends its lines", async () => {
  for (const change of [(t: string) => t.replace(/ {2}- url: (.*)\n {4}(sha512: .*)\n/g, '  - $2\n    url: $1\n'), (t: string) => t.replace(/url: (.*)/g, 'url: "$1"'),
    (t: string) => t.replaceAll('\n', '\r\n'), (t: string) => t.replace(/^ {2}(?=[ -])/gm, '')]) {
    const gh = github({ releases: BETA_DRAFT, assets: edited(BETA, 'latest-linux.yml', change) });
    assert.equal((await publishRelease({ tag: BETA, env: ACTIONS, call: gh.call, sourceGate })).published, true);
  }
});

test("a phone's list names its own APK of this tag with its size", async () => {
  for (const [list, apk] of Object.entries(PHONES)) {
    await refusedFor(BETA, changed(complete(BETA), apk, { size: 16241688 }), new RegExp(`${list} names ${apk} with 16032666 bytes, the release has 16241688`));
    await refusedFor(BETA, edited(BETA, list, (t) => t.replace('"bytes":16032666', '"bytes":1')), new RegExp(`${list} names ${apk} with 1 bytes`));
    await refusedFor(BETA, edited(BETA, list, (t) => t.replace(`/${BETA}/`, '/v0.3.75/')), new RegExp(`${list} names https://.*/v0.3.75/${apk} instead of ${apk}`));
    await refusedFor(BETA, edited(BETA, list, (t) => t.replace(apk, 'autark-linux-x64.deb')), new RegExp(`${list} names autark-linux-x64.deb instead of ${apk}`));
    await refusedFor(BETA, changed(complete(BETA), list, { text: '{}' }), new RegExp(`${list} names undefined instead of ${apk}`));
    for (const text of ['{', 'null', '']) await refusedFor(BETA, changed(complete(BETA), list, { text }), new RegExp(`${list} cannot be read`));
  }
});

test('ui.json and its signature come together; held back on purpose (0.3.76) both may be absent, and the answer says so', async () => {
  await refusedFor(BETA, without(complete(BETA), 'ui.json'), /ui\.json is missing/);
  await refusedFor(BETA, without(complete(BETA), 'ui.json.sig'), /ui\.json\.sig is missing/);
  const gh = github({ assets: without(complete('v0.3.71'), 'ui.json', 'ui.json.sig') });
  const { note, ...rest } = await publishRelease({ tag: 'v0.3.71', env: ACTIONS, call: gh.call, sourceGate });
  assert.deepEqual(rest, { tag: 'v0.3.71', approvedBy: 'teydra', published: true, sums: 20 });
  assert.match(note!, /without ui\.json/);
});

test('a tag that only looks like a beta is no release tag', async () => {
  for (const tag of ['v0.3.76-beta', 'v0.3.76-beta.', 'v0.3.76-beta.1.2', 'v0.3.76-beta.x', 'v0.3.76-rc.1', 'v0.3.76 -beta.1', `${BETA}\n`]) {
    const gh = github({ approvals: [], releases: [{ ...BETA_DRAFT[0], tag_name: tag }] });
    await assert.rejects(publishRelease({ tag, env: ACTIONS, call: gh.call, sourceGate }), /Release tag must look like/, JSON.stringify(tag));
    assert.equal(gh.calls.length, 0);
  }
});

test('the workflow: an official version waits in the environment "release", only a beta runs without it', () => {
  const text = readFileSync(new URL('../../../../../.github/workflows/publish-release.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const jobs = Object.fromEntries(text.slice(text.indexOf('\njobs:\n') + 7).split(/^ {2}(?=\w+:)/m).slice(1).map((job) => [job.slice(0, job.indexOf(':')), job]));
  assert.deepEqual(Object.keys(jobs), ['publish', 'beta']);
  const onMain = "if: github.repository == 'teydra/OpenAutark' && github.ref == 'refs/heads/main' && ";
  assert.ok(jobs.publish.includes(`${onMain}!contains(inputs.tag, '-beta.')\n`));
  assert.match(jobs.publish, /^ {4}environment: release\b/m);
  assert.ok(jobs.beta.includes(`${onMain}contains(inputs.tag, '-beta.')\n`));
  assert.doesNotMatch(jobs.beta, /^ {4}environment:/m);
  for (const job of [jobs.publish, jobs.beta]) assert.match(job, /node apps\/desktop\/scripts\/release-publish\.mjs --tag "\$RELEASE_TAG" \$dry/);
});

test("after a real publish Google's first scan starts as a run of its own, for the tag in the release run's title", () => {
  const read = (name: string) => readFileSync(new URL(`../../../../../.github/workflows/${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const publish = read('publish-release.yml'), scan = read('android-first-scan.yml');
  const name = /^name: (.+)$/m.exec(publish)![1];
  assert.ok(scan.includes(`\n  workflow_run: `) && scan.includes(`\n    workflows: ["${name}"]\n    types: [completed]\n    branches: [main]\n`), 'GitHub finds the release run by its name, letter by letter');
  assert.ok(publish.includes("\nrun-name: ${{ inputs.dry_run && 'Dry run of ' || '' }}${{ inputs.tag }}\n"));
  assert.ok(scan.includes("\n    if: github.event_name != 'workflow_run' || (github.event.workflow_run.event == 'workflow_dispatch' && github.event.workflow_run.conclusion == 'success' && startsWith(github.event.workflow_run.display_title, 'v'))\n"), 'not after a failed release run, a dry run or a pull request');
  assert.ok(scan.includes("\n  cancel-in-progress: ${{ github.event_name != 'workflow_run' }} #"), 'a second release run of the same tag must not stop a scan that runs');
  assert.ok(scan.includes('\n          RELEASE_TAG: ${{ inputs.tag || github.event.workflow_run.display_title }}\n'));
  assert.match(scan, /^permissions:\n {2}contents: read\n\n/m);
  assert.doesNotMatch(scan, /secrets\.|: write\b/);
});
