// Owns: the fail-closed release-source gate. Before anything is built, written, signed or published for a release, the exact
// commit of the release tag (an annotated tag is peeled to its commit) must be the commit that is checked out and an
// ancestor of the remote's main (`git merge-base --is-ancestor`); main is the branch the repository protects (pull request,
// checks, no force push), so a commit that only a tag or a side branch holds is refused.
//   node scripts/require-main-ancestor.mjs --tag vX.Y.Z[-beta.N] [--no-head-check] [--remote origin] [--main main]
//   node scripts/require-main-ancestor.mjs --package-version      (the tag is v + apps/desktop/package.json's version)
// Prints tag_sha= and main_sha= on success; every other outcome exits 1 with the reason.
// Never: trusts a local tag or a local main (both come fresh from the remote into refs/preflight/*), passes on a missing
// ref, an unreachable remote or any git error, changes a branch, the index or the working tree, or pushes.
// Trust: when a workflow that a release tag carries runs this, the tag could also remove it – that is defense in depth. It is
// a boundary where the file comes from main (a workflow dispatched from main, a local operator's checkout of main).

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RELEASE_TAG = /^v[0-9]+\.[0-9]+\.[0-9]+(-beta\.[0-9]+)?$/;
const REMOTE = /^[A-Za-z0-9._-]+$/;
const BRANCH = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const SHA = /^[0-9a-f]{40}$/;

export class ReleaseSourceError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ReleaseSourceError';
  }
}

function git(cwd, env, args) {
  const result = spawnSync('git', args, {
    cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024,
    env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', LC_ALL: 'C' },
  });
  if (result.error) throw new ReleaseSourceError(`git cannot run: ${result.error.message}`);
  return { status: result.status, out: (result.stdout ?? '').trim(), err: (result.stderr ?? '').trim() };
}

function must(cwd, env, args, what) {
  const result = git(cwd, env, args);
  if (result.status !== 0) throw new ReleaseSourceError(`${what}${result.err ? `: ${result.err.split('\n').pop()}` : ''}`);
  return result.out;
}

function commitOf(cwd, env, ref, what) {
  const sha = must(cwd, env, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], what);
  if (!SHA.test(sha)) throw new ReleaseSourceError(`${what}: not a commit`);
  return sha;
}

function isAncestor(cwd, env, commit, of, what) {
  const result = git(cwd, env, ['merge-base', '--is-ancestor', commit, of]);
  if (result.status === 0) return true;
  if (result.status === 1) return false; // the only answer that means "not an ancestor"; anything else is an error
  throw new ReleaseSourceError(`${what}: git merge-base failed${result.err ? ` (${result.err.split('\n').pop()})` : ''}`);
}

/**
 * Throws a ReleaseSourceError unless the release tag's commit is on the remote's main (and, with headMustBeTag, is the
 * commit checked out in `cwd`; without it the checked-out commit must itself be on main – for a step that builds from a newer
 * main than the tag). Returns { tag, tagSha, mainSha, headSha, annotated }.
 */
export function requireMainAncestor({ cwd = process.cwd(), tag, remote = 'origin', main = 'main', headMustBeTag = true, env = {} } = {}) {
  if (typeof tag !== 'string' || !RELEASE_TAG.test(tag)) throw new ReleaseSourceError(`Release tag must look like vX.Y.Z or vX.Y.Z-beta.N, got ${JSON.stringify(tag)}`);
  if (!REMOTE.test(remote) || remote.startsWith('-')) throw new ReleaseSourceError('Invalid remote name');
  if (!BRANCH.test(main) || main.startsWith('-')) throw new ReleaseSourceError('Invalid main branch name');
  const inside = git(cwd, env, ['rev-parse', '--is-inside-work-tree']);
  if (inside.status !== 0 || inside.out !== 'true') throw new ReleaseSourceError('Not inside a git work tree');
  // Fresh from the remote into isolated refs, never the mutable local tag or local main; one fetch for both.
  const fetch = ['fetch', '--no-tags', '--quiet'];
  if (must(cwd, env, ['rev-parse', '--is-shallow-repository'], 'Cannot read the clone depth') === 'true') fetch.push('--unshallow');
  fetch.push(remote, `+refs/heads/${main}:refs/preflight/main`, `+refs/tags/${tag}:refs/preflight/tag`);
  must(cwd, env, fetch, `Cannot fetch ${main} and ${tag} from ${remote}`);
  const mainSha = commitOf(cwd, env, 'refs/preflight/main', `${remote}/${main} is not a commit`);
  // Audit 20.12.2026 (a release stop broken twice): RELEASE_LOCK at the root of the remote's main stops every release – read
  // from main, not the tag, so a lock set after tagging holds and no tag can remove it; its text is the reason.
  const lock = git(cwd, env, ['show', 'refs/preflight/main:RELEASE_LOCK']);
  if (lock.status === 0) throw new ReleaseSourceError(`Release locked by RELEASE_LOCK on ${remote}/${main}: ${lock.out || 'no reason given'}`);
  const tagSha = commitOf(cwd, env, 'refs/preflight/tag', `Tag ${tag} does not point to a commit`);
  const headSha = commitOf(cwd, env, 'HEAD', 'Cannot read the checked-out commit');
  const annotated = must(cwd, env, ['cat-file', '-t', 'refs/preflight/tag'], `Cannot read the tag ${tag}`) === 'tag';
  if (!isAncestor(cwd, env, tagSha, mainSha, 'Tag check')) {
    throw new ReleaseSourceError(`Tag ${tag} (${tagSha}) is not an ancestor of ${remote}/${main} (${mainSha}); a release comes from main only`);
  }
  if (headMustBeTag) {
    if (headSha !== tagSha) throw new ReleaseSourceError(`The checked-out commit ${headSha} is not the commit of tag ${tag} (${tagSha})`);
  } else if (!isAncestor(cwd, env, headSha, mainSha, 'Checkout check')) {
    throw new ReleaseSourceError(`The checked-out commit ${headSha} is not an ancestor of ${remote}/${main} (${mainSha})`);
  }
  return { tag, tagSha, mainSha, headSha, annotated };
}

function option(args, name) {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    let tag = option(args, '--tag');
    if (args.includes('--package-version')) {
      const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
      tag = `v${version}`;
    }
    // The checkout that holds this script is the one under test, wherever the caller's directory is.
    const result = requireMainAncestor({
      cwd: path.dirname(fileURLToPath(import.meta.url)), tag, remote: option(args, '--remote') ?? 'origin',
      main: option(args, '--main') ?? 'main', headMustBeTag: !args.includes('--no-head-check'),
    });
    console.log(`tag_sha=${result.tagSha}\nmain_sha=${result.mainSha}\nannotated=${result.annotated}`);
  } catch (error) {
    console.error(`Release source refused: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
