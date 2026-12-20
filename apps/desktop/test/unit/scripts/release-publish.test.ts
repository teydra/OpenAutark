// scripts/release-publish.mjs: a release goes public only inside publish-release.yml on main, after Stanislaus approved that
// run in the environment "release" (owner 17.12.2026 #271: no release without his word). Synthetic API answers; no network.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { publishRelease, ReleasePublishError } from '../../../scripts/release-publish.mjs';

const script = fileURLToPath(new URL('../../../scripts/release-publish.mjs', import.meta.url));
const ACTIONS = {
  GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'teydra/OpenAutark', GITHUB_REF: 'refs/heads/main', GITHUB_RUN_ID: '42',
  GITHUB_WORKFLOW_REF: 'teydra/OpenAutark/.github/workflows/publish-release.yml@refs/heads/main', GITHUB_TOKEN: 'x',
};
const RUN = { path: '.github/workflows/publish-release.yml', head_branch: 'main', status: 'in_progress' };
const APPROVED = [{ state: 'approved', user: { login: 'teydra' }, environments: [{ name: 'release' }], comment: 'go' }];
const DRAFT = [{ id: 7, tag_name: 'v0.3.71', draft: true, prerelease: false }];

function github({ run = RUN, approvals = APPROVED, releases = DRAFT } = {}) {
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  const call = async (method: string, url: string, body?: unknown) => {
    calls.push({ method, url, body });
    if (url.endsWith('/approvals')) return approvals;
    if (url.includes('/actions/runs/')) return run;
    if (url.includes('/releases?')) return releases;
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
    { tag: 'v0.3.71', approvedBy: 'teydra', published: false });
  assert.equal(dry.patches().length, 0);
  const real = github();
  await publishRelease({ tag: 'v0.3.71', env: ACTIONS, call: real.call, sourceGate });
  assert.deepEqual(real.patches(), [{ method: 'PATCH', url: '/repos/teydra/OpenAutark/releases/7', body: { draft: false, prerelease: false, make_latest: 'true' } }]);
});

test('a beta is published as a prerelease and never becomes latest', async () => {
  const gh = github({ releases: [{ id: 8, tag_name: 'v0.3.71-beta.1', draft: true, prerelease: true }] });
  await publishRelease({ tag: 'v0.3.71-beta.1', env: ACTIONS, call: gh.call, sourceGate });
  assert.deepEqual(gh.patches()[0].body, { draft: false, prerelease: true, make_latest: 'false' });
});
