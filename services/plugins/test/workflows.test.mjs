// The two workflow templates, read as text: what a stranger sends reaches no script, every foreign action is named by its
// commit, no job may do more than it needs. And their git steps for real, in bash against a repository on this disk.
// Owns: these checks. Never: reaches the network, or changes the git settings of the machine it runs on.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FOLDER = new URL('../workflows/', import.meta.url);
const NAMES = readdirSync(FOLDER).sort();
const TEXT = Object.fromEntries(NAMES.map((name) => [name, readFileSync(new URL(name, FOLDER), 'utf8')]));
const code = (name) => TEXT[name].split('\n').filter((row) => !/^\s*#/.test(row)).join('\n');

/** The steps of a template: {name, env, run}. Enough YAML for these two files and no more. */
function stepsOf(name) {
  return code(name).split(/^ {6}- /m).slice(1).map((block) => {
    const env = /^ {8}env:\n((?: {10}.+\n)+)/m.exec(block)?.[1] ?? '';
    return {
      name: /^name: (.+)$/m.exec(block)?.[1],
      env: Object.fromEntries([...env.matchAll(/^ {10}(\w+): (.+)$/gm)].map(([, key, value]) => [key, value])),
      run: /^ {8}run: \|\n((?: {10}.*(?:\n|$))+)/m.exec(block)?.[1].replace(/^ {10}/gm, ''),
    };
  });
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const step = (name, title) => stepsOf(name).find((one) => one.name === title);

test('there are two templates, and each finds the other and itself by its file name', () => {
  assert.deepEqual(NAMES, ['request.yml', 'run.yml']);
  assert.match(step('request.yml', 'Start the run').run, /gh workflow run run\.yml /);
  assert.match(step('run.yml', 'Keep the schedule on').run, /workflows\/run\.yml\/enable/);
  assert.match(code('run.yml'), /^ {2}workflow_dispatch:$/m);
});

test('no expression stands in a script, and of a request nothing but its number comes in', () => {
  const known = ['github.event.pull_request.number', '!github.event.repository.fork', 'github.token', 'github.repository', 'inputs.allow_smaller', 'steps.index.outputs.first', 'steps.list.outputs.held', 'steps.answer.outputs.result', "needs.answer.outputs.result == 'merged'"];
  for (const name of NAMES) {
    assert.equal((code(name).match(/^\s+(- )?run: /gm) ?? []).length, stepsOf(name).filter(({ run }) => run).length, 'every script is one this test reads');
    for (const { name: title, run } of stepsOf(name)) if (run) assert.doesNotMatch(run, /\$\{\{/, `${name}, ${title}`);
    for (const [, inside] of code(name).matchAll(/\$\{\{(.+?)\}\}/g)) assert.ok(known.includes(inside.trim()), `${name}: ${inside}`);
    assert.doesNotMatch(code(name), /secrets\./);
  }
});

test('every action is named by its commit, the program too, and no checkout leaves the token on the disk', () => {
  for (const name of NAMES) {
    const actions = [...code(name).matchAll(/uses: (.+)/g)].map(([, action]) => action);
    assert.ok(actions.length);
    for (const action of actions) assert.match(action, /^actions\/(checkout|setup-node)@[0-9a-f]{40} # v\d+$/);
    for (const block of code(name).split(/^ {6}- /m).filter((one) => one.startsWith('uses: actions/checkout@'))) {
      assert.match(block, /persist-credentials: false/);
      if (block.includes('repository: ')) assert.match(block, /repository: teydra\/OpenAutark\n\s+ref: '[0-9a-f]{40}'\n/);
      else assert.match(block, /ref: main\n/);
    }
  }
  assert.equal(code('request.yml').match(/actions\/checkout@/g).length, 1, 'the request itself is never checked out');
});

test('a job may do what it needs and nothing else, and a run is never cut off between its steps', () => {
  const rights = (name) => [...code(name).matchAll(/^ {4}permissions:\n((?: {6}.+\n)+)/gm)].map(([, block]) => block.trim().split(/\n\s*/));
  assert.deepEqual(rights('request.yml'), [['contents: write', 'pull-requests: write'], ['actions: write']]);
  assert.deepEqual(rights('run.yml'), [['contents: write', 'pull-requests: write', 'actions: write']]);
  for (const name of NAMES) {
    assert.match(code(name), /^permissions: \{\}$/m);
    assert.match(code(name), /^ {2}cancel-in-progress: false$/m);
  }
});

test('the run says that plugins were held after its push and its comments, and an edited request is answered again', () => {
  const steps = stepsOf('run.yml').map(({ name }) => name).filter(Boolean);
  assert.deepEqual(steps.slice(-4), ['Write the list', 'Commit and push', 'Tell the authors', 'Say when plugins were held']);
  const last = step('run.yml', 'Say when plugins were held');
  assert.deepEqual(last.env, { HELD: '${{ steps.list.outputs.held }}' });
  assert.match(last.run, /if \[ "\$HELD" != 0 \]; then\n[^]*exit 1\nfi/); // no number at all is red too
  assert.match(code('run.yml'), /name: Write the list\n {8}id: list\n/);
  assert.match(code('run.yml'), /name: Check out the index branch\n {8}id: index\n/);
  assert.equal(step('run.yml', 'Write the list').env.FIRST, '${{ steps.index.outputs.first }}');
  assert.match(code('request.yml'), /types: \[.*\bedited\b.*\]/);
});

test('the programs the scripts start are in the checkout, with what they read', () => {
  for (const name of NAMES) {
    const sparse = [...code(name).matchAll(/sparse-checkout: \|\n((?: {12}.+\n)+)/g)].flatMap(([, block]) => block.trim().split(/\n\s*/));
    // known to git, for a checkout that holds only a part of the repository
    const there = (file) => git('-C', fileURLToPath(new URL('../../../', import.meta.url)), 'ls-files', '--cached', '--others', file) === file && sparse.some((folder) => file.startsWith(`${folder}/`));
    for (const [, program] of code(name).matchAll(/node program\/(\S+)/g)) {
      assert.ok(there(program), program);
      const text = readFileSync(new URL(`../../../${program}`, import.meta.url), 'utf8');
      for (const [, outside] of text.matchAll(/new URL\('(?:\.\.\/)+([^']+)'/g)) assert.ok(there(outside), outside);
    }
  }
});

// ---- the git steps, for real ----

/** On Windows the bash that came with git; a plain `bash` there may start a Linux machine. Some PCs do not let it run. */
const BASH = process.platform === 'win32' ? path.resolve(git('--exec-path'), '../../../bin/bash.exe') : 'bash';
const skip = process.platform === 'win32' && spawnSync(BASH, ['--version']).status !== 0 ? 'the bash of git does not run on this PC' : false;
const dirs = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

/** A store on the disk. `run(list, between)` is one run of its git steps with `list` as the result; `between` comes before each. */
function store() {
  const dir = mkdtempSync(path.join(tmpdir(), 'plugins-git-'));
  dirs.push(dir);
  const remote = path.join(dir, 'remote.git');
  git('init', '--quiet', '--bare', '-b', 'main', remote);
  const first = path.join(dir, 'first');
  git('init', '--quiet', '-b', 'main', first);
  writeFileSync(path.join(first, 'out.json'), '{ "v": 1, "out": [] }\n');
  git('-C', first, 'add', '-A');
  git('-C', first, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'main');
  git('-C', first, 'push', '--quiet', pathToFileURL(remote).href, 'HEAD:refs/heads/main');
  let count = 0;
  const run = (list, between = () => {}) => {
    const cwd = path.join(dir, `job-${++count}`);
    const temp = path.join(cwd, 'temp');
    mkdirSync(temp, { recursive: true });
    git('clone', '--quiet', '--depth=1', '--branch', 'main', pathToFileURL(remote).href, path.join(cwd, 'store'));
    const shell = (title) => {
      between(title, cwd);
      const { env, run: script } = step('run.yml', title);
      return spawnSync(BASH, ['--noprofile', '--norc', '-c', script], { cwd, encoding: 'utf8', env: { ...process.env, ...env, GH_TOKEN: 'none', RUNNER_TEMP: temp.replaceAll('\\', '/'), GITHUB_OUTPUT: `${temp.replaceAll('\\', '/')}/output.txt` } });
    };
    const opened = shell('Check out the index branch');
    if (opened.status !== 0) return { opened };
    const output = path.join(temp, 'output.txt');
    const first = existsSync(output) ? readFileSync(output, 'utf8') : '';
    const before = readdirSync(path.join(cwd, 'index')).filter((name) => name !== '.git');
    writeFileSync(path.join(cwd, 'index', 'plugins.json'), list);
    writeFileSync(path.join(temp, 'run.txt'), `${list.trim()}: 0 plugins\n- a line for the log\n`);
    return { opened, first, before, pushed: shell('Commit and push') };
  };
  return { run, show: (...what) => git('-C', remote, ...what) };
}

test('the first run makes the branch without anything of main, the next one goes on from it', { skip }, () => {
  const { run, show } = store();
  const first = run('run 1\n');
  assert.deepEqual([first.opened.status, first.pushed?.status, first.before], [0, 0, []], first.opened.stderr + first.pushed?.stderr);
  const second = run('run 2\n');
  assert.deepEqual([first.first, second.first], ['first=true\n', ''], 'only the step that saw no branch says so');
  assert.deepEqual([second.opened.status, second.pushed?.status, second.before], [0, 0, ['plugins.json']], second.opened.stderr + second.pushed?.stderr);
  assert.equal(show('show', 'index:plugins.json'), 'run 2');
  assert.equal(show('log', '--format=%an: %s', 'index'), 'github-actions[bot]: run 2: 0 plugins\ngithub-actions[bot]: run 1: 0 plugins');
  assert.equal(show('ls-tree', '--name-only', 'index'), 'plugins.json');
  assert.equal(show('ls-tree', '--name-only', 'main'), 'out.json');
});

test('a branch that moved meanwhile is not overwritten, and one that cannot be reached is no first run', { skip }, () => {
  const { run, show } = store();
  run('run 1\n');
  const late = run('late\n', (title) => { if (title === 'Commit and push') run('run 2\n'); });
  assert.notEqual(late.pushed.status, 0);
  assert.equal(show('show', 'index:plugins.json'), 'run 2');
  const lost = run('lost\n', (title, cwd) => { git('-C', path.join(cwd, 'store'), 'remote', 'set-url', 'origin', pathToFileURL(path.join(cwd, 'nowhere')).href); });
  assert.equal(lost.opened.status, 1);
  assert.match(lost.opened.stdout, /::error::GitHub did not say/);
});
