// Owns: the one way a release becomes public. Stanislaus (owner, 17.12.2026 #271 and 20.12.2026): no release goes out without
// his word – 0.3.67, 0.3.69 and 0.3.70 went out without it. Since 22.12.2026 (task 2.1.108) his word covers betas in advance:
// "Ja, Betas selbst veröffentlichen, auch 0.3.76. Versionen für alle nur mit meinem Wort". On 27.12.2026
// (1.1.2 #1043) he gave Manager the approval of official versions too. So an unpublished draft goes public
// only inside the workflow .github/workflows/publish-release.yml on main: an official version (--latest) in the job that waits
// on the GitHub environment `release`, and only after the reviewer named in RELEASE_APPROVERS approved exactly this run there;
// a beta (vX.Y.Z-beta.N, --prerelease) without his review, with every other gate the same.
// The files people fetch must all be there first: 0.3.77-beta.2 went public while its Windows installer was still uploading,
// and for five minutes the download answered 404.
// Right before it publishes it attaches SHA256SUMS.txt, made from GitHub's own digests of the draft's files: README.md,
// SECURITY.md and the website promise it, and from 0.3.70 to 0.3.78 no step made it.
//   node scripts/release-publish.mjs --tag vX.Y.Z[-beta.N] [--dry-run]
// Run anywhere else (a PC, another workflow, another branch; for an official version also a run nobody approved) it refuses
// with the reason and exit 1, --dry-run included: a dry run checks every gate and only leaves out the last PATCH.
// Talks to the GitHub REST API itself with GITHUB_TOKEN (or GH_TOKEN), never printed.
// Never: creates, retags or deletes a release, uploads any asset but SHA256SUMS.txt, approves a deployment, or publishes a
// release that is not an unpublished draft of the tag. The RELEASE_LOCK on main and "the tag's commit is on main" come from require-main-ancestor.mjs.
// Limit (.github/release-ci/README.md): agents work with the same GitHub account as the reviewer; GitHub cannot tell
// who of them approved. The hard two-person stop needs a separate agent account without admin rights.

import { createHash } from 'node:crypto';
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

/** What the app's updater, the download page and the cloud PCs fetch from every release. A build adds a file here once people need it. */
const NEEDED = [
  'autark-windows-x64.exe', 'autark-windows-x64.exe.blockmap', 'latest.yml',
  'autark-linux-x64.AppImage', 'autark-linux-x64.deb', 'latest-linux.yml',
  'install-runtime.sh', 'autark-runtime-linux-x64.tar.gz', 'autark-runtime-linux-x64.tar.gz.sha256',
  'autark-android.apk', 'autark-android-lite.apk', 'latest-android.json', 'latest-android-lite.json',
];

/** The files `tag` needs. A beta has no Mac run; an official version becomes releases/latest, where every Mac looks for its update. */
export function neededFiles(tag) {
  return isBeta(tag) ? [...NEEDED] : [...NEEDED, 'latest-mac.yml', 'autark-mac-universal-notarized.zip', `Autark-${tag.slice(1)}-mac-universal-notarized.dmg`];
}

export const SUMS = 'SHA256SUMS.txt';

/** Not in SHA256SUMS.txt: a file named by its hash is its own checksum; ui-publish.mjs may replace ui.json and its signature
 *  on a published release, so a line for them would turn false; and the list itself. Every other file is listed, so that a
 *  new download is in it without anyone adding it here. */
const unlisted = (name) => /^[0-9a-f]{64}$/.test(name) || ['ui.json', 'ui.json.sig', SUMS].includes(name);

/** One "<sha256>  <name>" line per listed asset (sha256sum format), by name. Refuses an asset GitHub names no SHA-256 for. */
export function sumsText(assets) {
  return assets.filter((a) => !unlisted(a.name)).sort((a, b) => (a.name < b.name ? -1 : 1)).map((a) => {
    const [, sha256] = /^sha256:([0-9a-f]{64})$/.exec(a.digest ?? '') ?? [];
    if (!sha256) refuse(`GitHub names no SHA-256 for ${a.name}; ${SUMS} cannot be made`);
    return `${sha256}  ${a.name}\n`;
  }).join('');
}

/** Puts `text` into the draft as SHA256SUMS.txt, in place of one an earlier run left, and checks what GitHub stored. */
async function attachSums(request, id, assets, text) {
  const old = assets.find((a) => a.name === SUMS);
  if (old) await request('DELETE', `/repos/${REPOSITORY}/releases/assets/${old.id}`);
  const stored = await request('POST', `https://uploads.github.com/repos/${REPOSITORY}/releases/${id}/assets?name=${SUMS}`, text);
  if (stored?.state !== 'uploaded' || stored.digest !== `sha256:${createHash('sha256').update(text).digest('hex')}`) {
    refuse(`${SUMS} did not arrive whole; the release stays a draft`);
  }
}

const refuseFiles = (tag, problems) => {
  if (problems.length) refuse(`The files of ${tag} are not complete: ${problems.slice(0, 10).join('; ')}${problems.length > 10 ? `; and ${problems.length - 10} more` : ''}`);
};

/** Exactly the files each updater's list must name: a list without the .deb leaves every .deb install without its update. */
const FEEDS = {
  'latest.yml': ['autark-windows-x64.exe'],
  'latest-linux.yml': ['autark-linux-x64.AppImage', 'autark-linux-x64.deb'],
  'latest-mac.yml': ['autark-mac-universal-notarized.zip'],
};

/** The phones' lists and the APK each one is for (apps/android UpdateRelease.java reads them). */
const PHONE_FEEDS = { 'latest-android.json': 'autark-android.apk', 'latest-android-lite.json': 'autark-android-lite.apk' };

/** The entries under `files:` of an updater's list, their keys in any order; null when a line there is none the build writes. */
function feedEntries(text) {
  const lines = String(text).split(/\r?\n/);
  const start = lines.findIndex((line) => /^files: *$/.test(line));
  const entries = [];
  for (const line of start === -1 ? [] : lines.slice(start + 1)) {
    if (!line.trim()) continue;
    if (!/^[ -]/.test(line)) break;
    const [, item, key, value] = /^ *(- +)?(\w+): *(.*?) *$/.exec(line) ?? [];
    if (!key || (!item && !entries.length)) return null;
    if (item) entries.push({});
    entries.at(-1)[key] = value.replace(/^(['"])(.*)\1$/, '$2');
  }
  return entries;
}

/** The files a list names, with their size: ui.json by their hash, the others by their name. null: it cannot be read. */
function namedIn(list, text, tag) {
  if (FEEDS[list]) return feedEntries(text)?.map(({ url, size }) => ({ name: url, size: /^\d+$/.test(size) ? Number(size) : size })) ?? null;
  try {
    const json = JSON.parse(text);
    if (list === 'ui.json') return Object.values(json.files).map((f) => ({ name: f.sha256, size: f.bytes }));
    const here = `https://github.com/${REPOSITORY}/releases/download/${tag}/`;
    return [{ name: String(json.url).startsWith(here) ? json.url.slice(here.length) : json.url, size: json.bytes }];
  } catch { return null; }
}

/** Every file people need is uploaded and not empty, no other is half uploaded, and the lists fit the files beside them.
 *  Returns the draft's assets, and a line for the log when the interface files are held back. */
async function requireFiles(request, id, tag) {
  const assets = new Map();
  // Until an empty page: GitHub can leave a file that is still uploading out of its answer, so a short page is not the last one.
  for (let page = 1; ; page += 1) {
    const found = await request('GET', `/repos/${REPOSITORY}/releases/${id}/assets?per_page=100&page=${page}`);
    if (!Array.isArray(found)) refuse(`Cannot read the files of ${tag}`);
    if (!found.length) break;
    for (const asset of found) assets.set(asset.name, asset);
  }
  // The phones' interface can be held back on purpose (0.3.76), but a ui.json without its signature, or the reverse, is a broken upload.
  const ui = ['ui.json', 'ui.json.sig'];
  const heldBack = !ui.some((name) => assets.has(name));
  const needed = heldBack ? neededFiles(tag) : [...neededFiles(tag), ...ui];
  refuseFiles(tag, [
    ...needed.filter((name) => !assets.has(name)).map((name) => `${name} is missing`),
    ...[...assets.values()].filter((a) => a.state !== 'uploaded' && a.name !== SUMS).map((a) => `${a.name} is not uploaded (${a.state})`),
    ...needed.filter((name) => assets.get(name)?.state === 'uploaded' && !(assets.get(name).size > 0)).map((name) => `${name} is empty`),
  ]);
  // A file replaced without its list (or the reverse) is uploaded and still fails every update.
  const wrong = [];
  for (const list of [...Object.keys(FEEDS), ...Object.keys(PHONE_FEEDS), 'ui.json'].filter((name) => assets.has(name))) {
    const named = namedIn(list, await request('GET', `/repos/${REPOSITORY}/releases/assets/${assets.get(list).id}`), tag);
    if (!named?.length) { wrong.push(`${list} ${named ? 'names no file' : 'cannot be read'}`); continue; }
    const expected = FEEDS[list] ?? (PHONE_FEEDS[list] && [PHONE_FEEDS[list]]);
    const names = named.map((f) => f.name);
    if (expected && (names.length !== expected.length || expected.some((name) => !names.includes(name)))) {
      wrong.push(`${list} names ${names.map(String).join(', ')} instead of ${expected.join(', ')}`);
      continue;
    }
    for (const { name, size } of named) {
      const has = assets.get(name)?.size;
      if (!has || has !== size) wrong.push(`${list} names ${name} with ${size} bytes, the release has ${has ?? 'none'}`);
    }
  }
  refuseFiles(tag, wrong);
  return { assets: [...assets.values()], note: heldBack ? 'without ui.json: phones keep the interface they have' : undefined };
}

async function api(token, method, url, body) {
  // The address of one asset answers with the file itself only when asked for it; the updaters' lists are text.
  const file = method === 'GET' && /\/releases\/assets\/\d+$/.test(url);
  const text = typeof body === 'string'; // SHA256SUMS.txt goes as it is, to uploads.github.com
  const response = await fetch(url.startsWith('https://') ? url : `https://api.github.com${url}`, {
    method,
    headers: {
      accept: file ? 'application/octet-stream' : 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28',
      ...(body ? { 'content-type': text ? 'text/plain; charset=utf-8' : 'application/json' } : {}),
    },
    body: body ? (text ? body : JSON.stringify(body)) : undefined,
  });
  if (!response.ok) refuse(`${method} ${url} answered ${response.status}`);
  if (response.status === 204) return null;
  return file ? response.text() : response.json();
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
  const { assets, note } = await requireFiles(request, draft.id, tag);
  const sums = sumsText(assets);
  const result = { tag, approvedBy, published: !dryRun, sums: sums.split('\n').length - 1, ...(note ? { note } : {}) };
  if (dryRun) return result;
  await attachSums(request, draft.id, assets, sums);
  await request('PATCH', `/repos/${REPOSITORY}/releases/${draft.id}`, publishBody(draft.beta));
  return result;
}

function option(args, name) {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  publishRelease({ tag: option(args, '--tag'), dryRun: args.includes('--dry-run') }).then(
    (r) => console.log(`${r.published ? 'Published' : 'Dry run passed, not published:'} ${r.tag} (${r.approvedBy ? `approved by ${r.approvedBy}` : 'a beta: no approval needed'}), ${SUMS} with ${r.sums} files${r.note ? `, ${r.note}` : ''}`),
    (error) => {
      console.error(`Release publish refused: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    },
  );
}
