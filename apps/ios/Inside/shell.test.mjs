// The iPhone's own shell and git, through the door the runtime uses (apps/desktop/src/host/child-process.ts), on Linux or a Mac:
//   node [--jitless] --test shell.test.mjs                 with AUTARK_SHELL=<bundled shell-worker.mjs>, else the file beside this one
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { spawn } from '../../desktop/src/host/child-process.ts';
import { runInside } from '../../desktop/src/host/inside-process.ts';
import { gitServer } from './git-server.mjs';

const worker = path.resolve(process.env.AUTARK_SHELL ?? path.join(path.dirname(fileURLToPath(import.meta.url)), 'shell-worker.mjs'));
let base = '', work = '', server;
before(async () => {
  base = realpathSync(mkdtempSync(path.join(tmpdir(), 'inside-shell-')));
  work = path.join(base, 'workspace');
  for (const one of ['workspace', 'temp', 'private']) mkdirSync(path.join(base, one));
  writeFileSync(path.join(base, 'private', 'key'), 'not for the shell');
  server = await gitServer(base);
  runInside({ worker, mounts: [{ at: work, dir: work }, { at: '/scratch', dir: path.join(base, 'temp') }] });
});
after(() => { runInside(undefined); server.close(); rmSync(base, { recursive: true, force: true }); });

/** The PATH an app has on a simulator: the Mac's folders, none of them the shell's. */
const PATH = '/Library/Developer/CoreSimulator/iOS.simruntime/Contents/Resources/RuntimeRoot/usr/bin:/opt/homebrew/bin';
const run = (line, cwd = work) => new Promise((resolve) => {
  const child = spawn(line, { shell: true, cwd, env: { NAME: 'Jürgen', PATH }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  child.stderr.on('data', (chunk) => { err += chunk; });
  child.on('close', (code) => { resolve({ code, out, err }); });
});

test('files, pipes, variables and letters', async () => {
  assert.deepEqual(await run('for i in 3 1 2; do echo "$i $NAME"; done | sort > list.txt; wc -l < list.txt; cat list.txt | head -1'), { code: 0, out: '3\n1 Jürgen\n', err: '' });
  assert.equal(readFileSync(path.join(work, 'list.txt'), 'utf8'), '1 Jürgen\n2 Jürgen\n3 Jürgen\n', 'the same file for every other tool');
  assert.equal((await run('false')).code, 1);
  assert.equal((await run('claude --version')).code, 127, 'what the app does not carry is missing');
});

test('the next line finds the files, not the variables and folders, of the one before', async () => {
  await run('echo kept > /scratch/note; MINE=left; cd /scratch; NAME=other');
  assert.equal((await run('cat /scratch/note; echo "$MINE$NAME"; pwd')).out, `kept\nJürgen\n${work}\n`);
});

test('nothing outside the open folders', async () => {
  assert.notEqual((await run(`cat ${base}/private/key`)).code, 0);
  assert.notEqual((await run('cat ../private/key')).code, 0);
  symlinkSync(path.join(base, 'private'), path.join(work, 'way-out'));
  const link = await run('cat way-out/key');
  assert.notEqual(link.code, 0);
  assert.doesNotMatch(link.out, /not for the shell/);
  assert.match((await run('pwd', path.join(base, 'private'))).err, /not open to the shell/);
  assert.equal((await run('node -e 1')).code, 127);
  assert.equal((await run('python3 -c 1')).code, 127);
});

test('git: clone, change, commit, push; the server has it', async () => {
  const all = await run(`git clone ${server.url} app && cd app && echo 'the second line' >> README.md && rm f0.txt && echo new > new.txt && git status --short && git add -A && git commit -m 'From inside' && git push && git status -s && git log --oneline | wc -l`);
  assert.equal(all.code, 0, JSON.stringify(all));
  assert.match(all.out, /^ M README\.md\n D f0\.txt\n\?\? new\.txt\n\[main [0-9a-f]{7}\] From inside\n2\n$/);
  assert.deepEqual(server.log(), ['Agent: From inside', 'Server: The first commit']);
  assert.equal(server.show('README.md'), 'the first line\nthe second line');
  server.check(path.join(work, 'app'));
});

test('git that `timeout` cut off writes nothing more', async () => {
  assert.equal((await run(`timeout 0.05 git clone ${server.url} late`)).code, 124);
  const written = () => (existsSync(path.join(work, 'late')) ? readdirSync(path.join(work, 'late'), { recursive: true }).length : 0);
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  const then = written();
  await new Promise((resolve) => { setTimeout(resolve, 4000); });
  assert.equal(written(), then);
});

test('git follows no link out of the open folders', async () => {
  const trap = path.join(work, 'trap');
  assert.equal((await run('mkdir trap && cd trap && git init && echo a > a.txt')).code, 0);
  symlinkSync(path.join(base, 'private'), path.join(trap, 'out'));
  symlinkSync(path.join(base, 'private', 'made'), path.join(trap, 'later'));
  for (const line of ['git add out/key', `git clone ${server.url} out/app`, `git clone ${server.url} later`, 'git -C out init']) {
    const got = await run(line, trap);
    assert.equal(got.code, 128, `${line}: ${JSON.stringify(got)}`);
    assert.match(got.err, /leads out of the folders open to the shell/, line);
  }
  assert.deepEqual(readdirSync(path.join(base, 'private')), ['key'], 'nothing was written there');
  const links = await run('git add . && git commit -m links && git status --short && git checkout -b two', trap);
  assert.equal(links.code, 0, JSON.stringify(links));
  assert.match(links.out, /^\[main [0-9a-f]{7}\] links\n$/, 'a link itself is a file like any other');
  mkdirSync(path.join(work, 'elsewhere'));
  writeFileSync(path.join(work, 'elsewhere', '.git'), `gitdir: ${path.join(base, 'private')}\n`);
  assert.equal((await run('git log', path.join(work, 'elsewhere'))).code, 128);
});

test('git: a new repository, a branch, and an honest no', async () => {
  const all = await run('mkdir own && cd own && git init && echo a > a.txt && git add a.txt && git commit -m one && git checkout -b two && echo b > b.txt && git add . && git commit -m second && git switch main && ls && git branch');
  assert.equal(all.code, 0, JSON.stringify(all));
  assert.match(all.out, /a\.txt\n\* main\n {2}two\n$/);
  assert.ok(!existsSync(path.join(work, 'own', 'b.txt')));
  assert.equal((await run('git rebase main', path.join(work, 'own'))).code, 129);
  assert.equal((await run('git push --force', path.join(work, 'own'))).code, 129);
  assert.deepEqual(await run('git status', work), { code: 128, out: '', err: 'fatal: not a git repository (or any of the folders above it that are open to the shell)\n' });
});
