// scripts/release-publish.mjs: a release goes public only inside publish-release.yml on main. An official version only after
// Stanislaus approved that run in the environment "release" (owner 17.12.2026 #271: no release without his word); a beta
// without it (owner 22.12.2026, task 2.1.108), with every other gate the same. Synthetic API answers; no network.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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
const BETA = 'v0.3.76-beta.1';
const BETA_DRAFT = [{ id: 8, tag_name: BETA, draft: true, prerelease: true }];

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

test('an official version nobody approved is refused although all else fits, also as a dry run and with a beta draft beside it', async () => {
  for (const dryRun of [false, true]) {
    const gh = github({ approvals: [], releases: [...DRAFT, ...BETA_DRAFT] });
    await assert.rejects(publishRelease({ tag: 'v0.3.71', env: ACTIONS, dryRun, call: gh.call, sourceGate }), /Nobody of teydra approved this run/);
    assert.equal(gh.patches().length, 0);
  }
});

test('a beta nobody approved is published as a prerelease and never becomes latest', async () => {
  const dry = github({ approvals: [], releases: BETA_DRAFT });
  assert.deepEqual(await publishRelease({ tag: BETA, env: ACTIONS, dryRun: true, call: dry.call, sourceGate }), { tag: BETA, approvedBy: null, published: false });
  assert.equal(dry.patches().length, 0);
  const gh = github({ approvals: [], releases: BETA_DRAFT });
  assert.deepEqual(await publishRelease({ tag: BETA, env: ACTIONS, call: gh.call, sourceGate }), { tag: BETA, approvedBy: null, published: true });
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
