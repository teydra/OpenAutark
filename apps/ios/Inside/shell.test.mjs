// The iPhone's own shell and git, through the door the runtime uses (apps/desktop/src/host/child-process.ts), on Linux or a Mac:
//   node [--jitless] --test shell.test.mjs                 with AUTARK_SHELL=<bundled shell-worker.mjs>, else the file beside this one
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

const run = (line, cwd = work) => new Promise((resolve) => {
  const child = spawn(line, { shell: true, cwd, env: { NAME: 'Jürgen' }, stdio: ['ignore', 'pipe', 'pipe'] });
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

test('a temporary file is there for the next line', async () => {
  await run('echo kept > /scratch/note');
  assert.equal((await run('cat /scratch/note')).out, 'kept\n');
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

test('git: a new repository, a branch, and an honest no', async () => {
  const all = await run('mkdir own && cd own && git init && echo a > a.txt && git add a.txt && git commit -m one && git checkout -b two && echo b > b.txt && git add . && git commit -m second && git switch main && ls && git branch');
  assert.equal(all.code, 0, JSON.stringify(all));
  assert.match(all.out, /a\.txt\n\* main\n {2}two\n$/);
  assert.ok(!existsSync(path.join(work, 'own', 'b.txt')));
  assert.equal((await run('git rebase main', path.join(work, 'own'))).code, 129);
  assert.equal((await run('git push --force', path.join(work, 'own'))).code, 129);
  assert.equal((await run('git status', work)).code, 128, 'no repository here');
});
