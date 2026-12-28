// Owns: the one way a release becomes public. Stanislaus (owner, 17.12.2026 #271 and 20.12.2026): no release goes out without
// his word – 0.3.67, 0.3.69 and 0.3.70 went out without it. Since 22.12.2026 (task 2.1.108) his word covers betas in advance:
// "Ja, Betas selbst veröffentlichen, auch 0.3.76. Versionen für alle nur mit meinem Wort". On 27.12.2026
// (1.1.2 #1043) he gave Manager the approval of official versions too. So an unpublished draft goes public
// only inside the workflow .github/workflows/publish-release.yml on main: an official version (--latest) in the job that waits
// on the GitHub environment `release`, and only after the reviewer named in RELEASE_APPROVERS approved exactly this run there;
// a beta (vX.Y.Z-beta.N, --prerelease) without his review, with every other gate the same.
//   node scripts/release-publish.mjs --tag vX.Y.Z[-beta.N] [--dry-run]
// Run anywhere else (a PC, another workflow, another branch; for an official version also a run nobody approved) it refuses
// with the reason and exit 1, --dry-run included: a dry run checks every gate and only leaves out the last PATCH.
// Talks to the GitHub REST API itself with GITHUB_TOKEN (or GH_TOKEN), never printed.
// Never: creates, retags or deletes a release, uploads assets, approves a deployment, or publishes a release that is not an
// unpublished draft of the tag. The RELEASE_LOCK on main and "the tag's commit is on main" come from require-main-ancestor.mjs.
// Limit (.github/release-ci/README.md): agents work with the same GitHub account as the reviewer; GitHub cannot tell
// who of them approved. The hard two-person stop needs a separate agent account without admin rights.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RELEASE_TAG, requireMainAncestor } from './require-main-ancestor.mjs';

export const REPOSITORY = 'teydra/OpenAutark';
export const WORKFLOW = '.github/workflows/publish-release.yml';
export const ENVIRONMENT = 'release';
/** GitHub logins whose approval in the environment counts: Stanislaus's account, which Manager uses for it. */
export const RELEASE_APPROVERS = ['teydra'];
/** Of a tag that fits RELEASE_TAG: a beta, the only kind that needs no approval of its run (Stanislaus, 22.12.2026, task 2.1.108). */
export const isBeta = (tag) => tag.includes('-beta.');

export class ReleasePublishError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ReleasePublishError';
  }
}

const refuse = (message) => { throw new ReleasePublishError(message); };

/** The run must be publish-release.yml from main of this repository, inside GitHub Actions. Returns the run id. */
export function requireWorkflowRun(env) {
  if (env.GITHUB_ACTIONS !== 'true') refuse('A release is published only by the workflow publish-release.yml, not from a PC');
  if (env.GITHUB_REPOSITORY !== REPOSITORY) refuse(`Wrong repository ${JSON.stringify(env.GITHUB_REPOSITORY)}`);
  if (env.GITHUB_WORKFLOW_REF !== `${REPOSITORY}/${WORKFLOW}@refs/heads/main`) refuse(`Only ${WORKFLOW} on main publishes, not ${JSON.stringify(env.GITHUB_WORKFLOW_REF)}`);
  if (env.GITHUB_REF !== 'refs/heads/main') refuse('The publish workflow runs from main only');
  if (!/^[0-9]+$/.test(env.GITHUB_RUN_ID ?? '')) refuse('No workflow run id');
  return env.GITHUB_RUN_ID;
}

/** The approvals of this run must hold one "approved" for the environment `release` by a RELEASE_APPROVERS login. */
export function approvalOf(approvals, approvers = RELEASE_APPROVERS) {
  if (!Array.isArray(approvals)) refuse('Cannot read the approvals of this run');
  const ok = approvals.find((a) => a?.state === 'approved' && approvers.includes(a?.user?.login)
    && Array.isArray(a?.environments) && a.environments.some((e) => e?.name === ENVIRONMENT));
  if (!ok) refuse(`Nobody of ${approvers.join(', ')} approved this run in the environment "${ENVIRONMENT}"; the release stays a draft`);
  return { login: ok.user.login, comment: typeof ok.comment === 'string' ? ok.comment : '' };
}

/** The one release of `tag` must be an unpublished draft whose prerelease mark fits the tag. */
export function draftOf(releases, tag) {
  const mine = (Array.isArray(releases) ? releases : []).filter((r) => r?.tag_name === tag);
  if (mine.length !== 1) refuse(`Needs exactly one release for ${tag}, found ${mine.length}`);
  const [release] = mine;
  if (release.draft !== true) refuse(`${tag} is already published`);
  const beta = isBeta(tag);
  if (release.prerelease !== beta) refuse('A beta is a prerelease, an official version is not: mark the draft accordingly');
  return { id: release.id, beta };
}

/** What the PATCH sends: a beta stays out of releases/latest, an official version becomes latest. */
export function publishBody(beta) {
  return beta ? { draft: false, prerelease: true, make_latest: 'false' } : { draft: false, prerelease: false, make_latest: 'true' };
}

async function api(token, method, url, body) {
  const response = await fetch(`https://api.github.com${url}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) refuse(`${method} ${url} answered ${response.status}`);
  return response.json();
}

/** All gates in order; publishes unless dryRun. `call(method, url, body)` is the GitHub API (injected in tests). */
export async function publishRelease({ tag, env = process.env, dryRun = false, call, sourceGate = requireMainAncestor } = {}) {
  if (typeof tag !== 'string' || !RELEASE_TAG.test(tag)) refuse(`Release tag must look like vX.Y.Z or vX.Y.Z-beta.N, got ${JSON.stringify(tag)}`);
  const runId = requireWorkflowRun(env);
  const token = env.GITHUB_TOKEN || env.GH_TOKEN;
  if (!call && !token) refuse('No GITHUB_TOKEN');
  const request = call ?? ((method, url, body) => api(token, method, url, body));
  const run = await request('GET', `/repos/${REPOSITORY}/actions/runs/${runId}`);
  if (run?.path !== WORKFLOW || run?.head_branch !== 'main' || run?.status !== 'in_progress') refuse('This run is not a running publish-release.yml from main');
  const approvedBy = isBeta(tag) ? null : approvalOf(await request('GET', `/repos/${REPOSITORY}/actions/runs/${runId}/approvals`)).login;
  sourceGate({ tag, headMustBeTag: false });
  const draft = draftOf(await request('GET', `/repos/${REPOSITORY}/releases?per_page=100`), tag);
  if (dryRun) return { tag, approvedBy, published: false };
  await request('PATCH', `/repos/${REPOSITORY}/releases/${draft.id}`, publishBody(draft.beta));
  return { tag, approvedBy, published: true };
}

function option(args, name) {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  publishRelease({ tag: option(args, '--tag'), dryRun: args.includes('--dry-run') }).then(
    (r) => console.log(`${r.published ? 'Published' : 'Dry run passed, not published:'} ${r.tag} (${r.approvedBy ? `approved by ${r.approvedBy}` : 'a beta: no approval needed'})`),
    (error) => {
      console.error(`Release publish refused: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    },
  );
}
