// scripts/require-main-ancestor.mjs: the release gate accepts only a tag whose commit is checked out and on the remote's main.
// Everything runs in small synthetic repositories in the temp folder (a bare origin, a working repository, clones); no network.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { requireMainAncestor, ReleaseSourceError } from '../../../scripts/require-main-ancestor.mjs';

const script = fileURLToPath(new URL('../../../scripts/require-main-ancestor.mjs', import.meta.url));
// No user or system git configuration (signing, url rewrites) reaches the synthetic repositories.
const emptyConfig = path.join(mkdtempSync(path.join(tmpdir(), 'autark-main-gate-config-')), 'gitconfig'); // /dev/null is no path git accepts on Windows
writeFileSync(emptyConfig, '');
test.after(() => rmSync(path.dirname(emptyConfig), { recursive: true, force: true }));
const env = {
  GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_SYSTEM: emptyConfig, GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid',
};

// Some PCs cannot run git's local transport (Windows Smart App Control blocks sh.exe); there these tests skip and run on Linux.
function localTransportWorks(): boolean {
  const probe = mkdtempSync(path.join(tmpdir(), 'autark-main-gate-probe-'));
  try {
    const run = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8' }).status === 0;
    return run(probe, 'init', '--quiet', '--bare', '-b', 'main', 'o.git') && run(probe, 'init', '--quiet', '-b', 'main', 'w')
      && run(path.join(probe, 'w'), 'commit', '--quiet', '--allow-empty', '-m', 'p')
      && run(path.join(probe, 'w'), 'push', '--quiet', path.join(probe, 'o.git'), 'main');
  } finally { rmSync(probe, { recursive: true, force: true }); }
}
const skip = localTransportWorks() ? false : 'git cannot use its local transport on this PC';
const scenario = (name: string, body: () => void) => test(name, { skip }, body);

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function commit(cwd: string, name: string): string {
  writeFileSync(path.join(cwd, `${name}.txt`), name);
  git(cwd, 'add', '.');
  git(cwd, 'commit', '--quiet', '-m', name);
  return git(cwd, 'rev-parse', 'HEAD');
}

type World = { root: string; origin: string; work: string; shas: Record<string, string>; clone: (name: string, at: string, shallow?: boolean) => string };

/** main: a -> b -> c (v1.0.0 lightweight on b, v1.1.0 annotated on c); side branch evil: a -> x (v9.9.9 annotated on x). */
function world(): World {
  const root = mkdtempSync(path.join(tmpdir(), 'autark-main-gate-'));
  const origin = path.join(root, 'origin.git');
  const work = path.join(root, 'work');
  git(root, 'init', '--quiet', '--bare', '-b', 'main', origin);
  git(root, 'init', '--quiet', '-b', 'main', work);
  git(work, 'remote', 'add', 'origin', pathToFileURL(origin).href);
  const a = commit(work, 'a');
  const b = commit(work, 'b');
  git(work, 'tag', 'v1.0.0', b);
  const c = commit(work, 'c');
  git(work, 'tag', '-a', '-m', 'release 1.1.0', 'v1.1.0', c);
  git(work, 'switch', '--quiet', '-c', 'evil', a);
  const x = commit(work, 'x');
  git(work, 'tag', '-a', '-m', 'foreign', 'v9.9.9', x);
  git(work, 'tag', 'v9.9.8', x); // a lightweight tag on the foreign commit
  git(work, 'push', '--quiet', 'origin', 'main', 'evil', '--tags');
  const clone = (name: string, at: string, shallow = false) => {
    const target = path.join(root, name);
    git(root, 'clone', '--quiet', ...(shallow ? ['--depth', '1', '--no-single-branch'] : []), pathToFileURL(origin).href, target);
    git(target, 'checkout', '--quiet', '--detach', at);
    return target;
  };
  return { root, origin, work, shas: { a, b, c, x }, clone };
}

function withWorld(body: (w: World) => void) {
  const w = world();
  try { body(w); } finally { rmSync(w.root, { recursive: true, force: true }); }
}

const gate = (cwd: string, tag: string, more: Record<string, unknown> = {}) => requireMainAncestor({ cwd, tag, env, ...more });
const refused = (pattern: RegExp) => (error: unknown) => error instanceof ReleaseSourceError && pattern.test(error.message);

scenario('a lightweight tag on an ancestor of main, checked out, passes', () => withWorld((w) => {
  const result = gate(w.clone('ok-light', w.shas.b), 'v1.0.0');
  assert.equal(result.tagSha, w.shas.b);
  assert.equal(result.mainSha, w.shas.c);
  assert.equal(result.annotated, false);
}));

scenario('an annotated tag is peeled to its commit', () => withWorld((w) => {
  const result = gate(w.clone('ok-annotated', w.shas.c), 'v1.1.0');
  assert.equal(result.annotated, true);
  assert.equal(result.tagSha, w.shas.c); // the commit, not the tag object
  assert.equal(result.headSha, w.shas.c);
}));

scenario('a shallow checkout gets the history it needs', () => withWorld((w) => {
  const shallow = w.clone('ok-shallow', w.shas.b, true);
  assert.equal(git(shallow, 'rev-parse', '--is-shallow-repository'), 'true');
  assert.equal(gate(shallow, 'v1.0.0').tagSha, w.shas.b);
}));

scenario('RELEASE_LOCK on main stops a release with its text, also one tagged before the lock', () => withWorld((w) => {
  const checkout = w.clone('locked', w.shas.c);
  git(w.work, 'switch', '--quiet', 'main');
  writeFileSync(path.join(w.work, 'RELEASE_LOCK'), 'Stop: audit fixes first (Stanislaus, 20.12.)\n');
  git(w.work, 'add', 'RELEASE_LOCK');
  git(w.work, 'commit', '--quiet', '-m', 'lock');
  git(w.work, 'push', '--quiet', 'origin', 'main');
  assert.throws(() => gate(checkout, 'v1.1.0'), refused(/^Release locked by RELEASE_LOCK on origin\/main: Stop: audit fixes first \(Stanislaus, 20\.12\.\)$/));
}));

scenario('a tag on a commit that only a side branch holds is refused, annotated or not', () => withWorld((w) => {
  const checkout = w.clone('foreign', w.shas.x);
  assert.throws(() => gate(checkout, 'v9.9.9'), refused(/not an ancestor/));
  assert.throws(() => gate(checkout, 'v9.9.8'), refused(/not an ancestor/));
  assert.throws(() => gate(checkout, 'v9.9.9', { headMustBeTag: false }), refused(/not an ancestor/));
}));

scenario('a tag that does not exist on the remote is refused', () => withWorld((w) => {
  git(w.work, 'tag', 'v2.0.0', w.shas.c); // local only, never pushed: a local tag is no evidence
  assert.throws(() => gate(w.clone('missing', w.shas.c), 'v2.0.0'), refused(/Cannot fetch/));
}));

scenario('a remote without the main branch is refused', () => withWorld((w) => {
  assert.throws(() => gate(w.clone('no-main', w.shas.b), 'v1.0.0', { main: 'trunk' }), refused(/Cannot fetch/));
}));

scenario('an unreachable remote is refused', () => withWorld((w) => {
  const checkout = w.clone('offline', w.shas.b);
  git(checkout, 'remote', 'set-url', 'origin', pathToFileURL(path.join(w.root, 'gone.git')).href);
  assert.throws(() => gate(checkout, 'v1.0.0'), refused(/Cannot fetch/));
}));

scenario('a checkout that is not the tag commit is refused, unless it is itself on main and that is allowed', () => withWorld((w) => {
  const checkout = w.clone('moved', w.shas.c);
  assert.throws(() => gate(checkout, 'v1.0.0'), refused(/not the commit of tag/));
  assert.equal(gate(checkout, 'v1.0.0', { headMustBeTag: false }).headSha, w.shas.c);
  const foreign = w.clone('moved-foreign', w.shas.x);
  assert.throws(() => gate(foreign, 'v1.0.0', { headMustBeTag: false }), refused(/not an ancestor/));
}));

scenario('a tag moved after the checkout is refused', () => withWorld((w) => {
  const checkout = w.clone('late', w.shas.b);
  git(w.work, 'tag', '-f', 'v1.0.0', w.shas.x);
  git(w.work, 'push', '--quiet', '--force', 'origin', 'v1.0.0');
  assert.throws(() => gate(checkout, 'v1.0.0'), refused(/not an ancestor/));
}));

scenario('a name that is not a release tag never reaches git', () => withWorld((w) => {
  const checkout = w.clone('names', w.shas.b);
  for (const tag of ['main', 'v1.0', 'v1.0.0-rc.1', 'v1.0.0-beta', '--upload-pack=x', 'v1.0.0 ', '', undefined]) {
    assert.throws(() => gate(checkout, tag as string), refused(/Release tag must look like/), String(tag));
  }
  assert.throws(() => gate(checkout, 'v1.0.0', { remote: '--upload-pack=x' }), refused(/Invalid remote/));
  assert.throws(() => gate(checkout, 'v1.0.0', { main: '-x' }), refused(/Invalid main/));
}));

scenario('a directory that is no git work tree is refused', () => withWorld((w) => {
  assert.throws(() => gate(w.root, 'v1.0.0'), refused(/Not inside a git work tree|Cannot/));
}));

scenario('the command line exits 0 with the shas and 1 with the reason', () => withWorld((w) => {
  // The script finds its checkout from its own location: put a copy where a real checkout has it.
  const checkout = w.clone('cli', w.shas.b);
  const folder = path.join(checkout, 'apps', 'desktop', 'scripts');
  mkdirSync(folder, { recursive: true });
  copyFileSync(script, path.join(folder, 'require-main-ancestor.mjs'));
  writeFileSync(path.join(checkout, 'apps', 'desktop', 'package.json'), JSON.stringify({ version: '1.0.0' }));
  const run = (...args: string[]) => spawnSync(process.execPath, [path.join(folder, 'require-main-ancestor.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  const ok = run('--tag', 'v1.0.0');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, new RegExp(`tag_sha=${w.shas.b}\\nmain_sha=${w.shas.c}\\nannotated=false`));
  assert.equal(run('--package-version').status, 0);
  const wrong = run('--tag', 'v1.1.0');
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /Release source refused: .*not the commit of tag/);
  assert.equal(run('--tag', 'v9.9.9').status, 1);
  assert.equal(run().status, 1);
}));
