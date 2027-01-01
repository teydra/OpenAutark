// 6.1.34 (24.12.2026: 254 of 327 wrapper starts on studio-server came from agents' PowerShell commands): on Windows the
// runtime's own git calls and `git` in an agent's command are git itself, not Git for Windows' wrapper – where git
// itself lies, the line windowsShell puts first, and against the real git of a Windows PC: who git's parent is (git
// names it in its own trace), and that a hook, an alias, ssh, a login helper and the settings see the same as through
// the wrapper. The last part needs a sh that may start; on GitHub it has to run (build.yml native-tcp-windows).
// Owns: these assertions only. Never: writes a git setting, reaches a host other than this PC.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GitRunner } from '../../../src/runtime/git/exec.ts';
import { gitItself, gitLookup } from '../../../src/runtime/git/itself.ts';
import { WINDOWS_PREAMBLE, windowsScript, windowsShell } from '../../../src/runtime/tools/builtin/files.ts';

const G = 'C:\\Program Files\\Git';
const only = (...files: string[]) => (file: string) => files.some((one) => one.toLowerCase() === file.toLowerCase());

test('gitItself: the git behind <root>\\cmd and <root>\\bin, the newest layout first; every other git stays as it is', () => {
  const itself = `${G}\\mingw64\\bin\\git.exe`;
  assert.equal(gitItself(`${G}\\cmd\\git.exe`, only(itself)), itself);
  assert.equal(gitItself(`${G}\\bin\\git.exe`, only(itself)), itself);
  assert.equal(gitItself(`${G}\\cmd\\git.exe`, only(itself, `${G}\\ucrt64\\bin\\git.exe`)), `${G}\\ucrt64\\bin\\git.exe`, 'mingw64\\bin is a wrapper there');
  assert.equal(gitItself(`${G}\\cmd\\git.exe`, only(`${G}\\clangarm64\\bin\\git.exe`)), `${G}\\clangarm64\\bin\\git.exe`, 'Windows on ARM');
  assert.equal(gitItself(itself, only(itself)), itself);
  for (const other of ['C:\\Users\\a\\scoop\\shims\\git.exe', 'C:\\msys64\\usr\\bin\\git.exe', 'C:\\cygwin\\bin\\git.exe']) assert.equal(gitItself(other, only(other)), other);
});

test('the runtime\'s own calls start git itself, without an inherited MSYSTEM', { skip: process.platform !== 'win32' ? 'Windows paths' : undefined }, async () => {
  const calls: Array<{ command: string; env: NodeJS.ProcessEnv }> = [];
  const runner = new GitRunner({
    paths: { data: 'C:\\d', workspace: 'C:\\w', temp: 'C:\\t' }, platform: 'win32', isFile: only(`${G}\\cmd\\git.exe`, `${G}\\mingw64\\bin\\git.exe`), env: { Path: `C:\\Windows;${G}\\cmd`, MSYSTEM: 'MINGW64' },
    spawn: (command, _args, options) => { calls.push({ command, env: options.env }); throw new Error('only looked at'); },
  });
  await runner.run('C:\\repo', ['status']);
  assert.equal(calls[0].command, `${G}\\mingw64\\bin\\git.exe`);
  assert.equal(calls[0].env.MSYSTEM, undefined, 'git sets up PATH and HOME for its hooks only when it is not set');
});

test('a wrapper outside the workspace cannot bring in git from inside, even through a junction', { skip: process.platform !== 'win32' }, (t) => {
  const root = folder(t);
  const workspace = path.join(root, 'workspace');
  const cmd = path.join(root, 'cmd');
  mkdirSync(cmd);
  mkdirSync(path.join(workspace, 'bin'), { recursive: true });
  writeFileSync(path.join(cmd, 'git.exe'), '');
  writeFileSync(path.join(workspace, 'bin', 'git.exe'), '');
  symlinkSync(workspace, path.join(root, 'mingw64'), 'junction');
  const runner = new GitRunner({ paths: { data: root, workspace, temp: root }, env: { Path: cmd } });
  assert.equal(runner.resolve(), undefined);
});

test('gitLookup: a line for the first git on PATH when that is a wrapper, else nothing', () => {
  const both = only('C:\\it\'s\\cmd\\git.exe', 'C:\\it\'s\\mingw64\\bin\\git.exe', 'C:\\shims\\git.exe');
  const line = gitLookup({ Path: 'rel;"C:\\it\'s\\cmd";C:\\shims' }, both);
  assert.ok(line.includes("'C:\\it''s\\cmd\\git.exe'") && line.includes("'C:\\it''s\\mingw64\\bin\\git.exe'"), line);
  assert.equal(line.split('\n').length, 2, 'one line');
  assert.equal(gitLookup({ PATH: 'C:\\shims;C:\\it\'s\\cmd' }, both), '', 'another git comes first');
  assert.equal(gitLookup({ PATH: 'C:\\nothing-here' }, both), '');
  assert.equal(gitLookup({}, both), '');
});

/** A wrapper on this PC's PATH and the git behind it. */
const here = process.platform !== 'win32' ? undefined : (process.env.PATH ?? '').split(';').filter((dir) => path.win32.isAbsolute(dir))
  .map((dir) => path.win32.join(dir, 'git.exe')).filter((file) => existsSync(file)).map((wrapper) => ({ wrapper, itself: gitItself(wrapper) })).find((one) => one.wrapper !== one.itself);
const REAL = { skip: here ? undefined : 'no Git for Windows wrapper on PATH', timeout: 240_000 };

/** This PC's environment with the wrapper first on PATH, without inherited GIT_* variables and MSYSTEM. */
function plainEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) if (!/^(GIT_.*|MSYSTEM|PATH)$/i.test(key)) env[key] = value;
  return { ...env, PATH: `${path.win32.dirname(here!.wrapper)};${process.env.PATH}`, ...extra };
}

function folder(t: TestContext): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-git-itself-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  return root;
}

const SHELLS: Array<[string, NodeJS.ProcessEnv]> = [
  ['the engines\' PowerShell', {}],
  ['Windows PowerShell 5.1', { LOCALAPPDATA: 'C:\\nowhere-local', ProgramFiles: 'C:\\nowhere-programs' }],
];
for (const [name, where] of SHELLS) {
  test(`${name}: git in a command is git itself, and the command sees no difference`, REAL, (t) => {
    const root = folder(t);
    const agentCommand = (command: string, env: NodeJS.ProcessEnv = {}) => {
      const shell = windowsShell(command, plainEnv({ ...where, ...env }));
      const out = spawnSync(shell.file, shell.args, { cwd: root, env: plainEnv(env), encoding: 'utf8', windowsHide: true });
      return { code: out.status, text: out.stdout.trim(), errors: out.stderr.trim() };
    };
    let traces = 0;
    /** The program that started the git which did the work, from git's own trace. */
    const parent = (command: string, env: NodeJS.ProcessEnv = {}) => {
      const file = path.join(root, `trace-${++traces}.json`);
      const out = agentCommand(command, { ...env, GIT_TRACE2_EVENT: file });
      assert.equal(out.code, 0, out.errors);
      const line = readFileSync(file, 'utf8').split('\n').findLast((one) => one.includes('"cmd_ancestry"'));
      assert.ok(line, 'git named its parents');
      return (JSON.parse(line) as { ancestry: string[] }).ancestry[0].toLowerCase();
    };
    const powershell = path.basename(windowsShell('', plainEnv(where)).file).toLowerCase();
    assert.equal(parent('git --version'), powershell);
    assert.equal(parent('git.exe --version'), powershell);
    assert.equal(parent(`& '${here!.wrapper}' --version`), powershell);
    assert.equal(parent("Set-StrictMode -Version Latest; $ErrorActionPreference='Stop'; git --version"), powershell, 'strict mode');
    writeFileSync(path.join(root, 'inner.ps1'), 'git --version\n');
    assert.equal(parent('& .\\inner.ps1'), powershell, 'a script it runs');
    assert.equal(parent('git --version', { MSYSTEM: 'MINGW64' }), 'git.exe', 'MSYSTEM is set: the wrapper, as before');
    assert.equal(parent("$env:MSYSTEM='MINGW64'; git --version"), 'git.exe', 'also when the command sets it (the way back in the update note)');

    assert.equal(agentCommand('(Get-Command git).Source').text.toLowerCase(), here!.wrapper.toLowerCase());
    assert.equal(agentCommand('git --version > $null; "$?,$LASTEXITCODE"; git rev-parse --verify nope 2> $null; "$?,$LASTEXITCODE"').text.replace(/\r/g, ''), 'True,0\nFalse,128');
    assert.equal(agentCommand('git rev-parse --verify nope').code, 1, 'a failing git as the last statement');
    assert.equal(agentCommand("git --version > $null; \"$($Error.Count),$([bool](Get-Variable g,n,e -ErrorAction Ignore))\"").text, '0,False', 'nothing left behind');
    assert.equal(agentCommand("'Grüße' | git hash-object --stdin").text, agentCommand(`'Grüße' | & '${here!.itself}' hash-object --stdin`).text, 'text piped into it');
    const planted = path.join(root, 'planted');
    mkdirSync(planted);
    writeFileSync(path.join(planted, 'git.cmd'), '@echo planted\r\n');
    assert.equal(agentCommand(`$env:PATH='${planted};' + $env:PATH; git --version`).text, 'planted', 'a git put first on PATH in the command wins');
    const shell = windowsShell('git status', plainEnv(where));
    assert.equal(shell.args.at(-1), `${WINDOWS_PREAMBLE}\n${gitLookup(plainEnv())}${windowsScript('git status')}`);
  });
}

const TOOLS = ['sh', 'bash', 'ssh', 'ssh-keygen', 'gpg', 'perl', 'sed', 'grep', 'sort', 'find', 'curl', 'git'];
const NOTE = (file: string) => `#!/bin/sh\n{ env; for tool in ${TOOLS.join(' ')}; do echo "tool-$tool=$(command -v $tool)"; done; } > "${file.split(path.sep).join('/')}"\n`;

/** What a hook or an alias saw: its variables and where it finds its tools. `PATH` as a sorted list. */
function seen(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) { const at = line.indexOf('='); if (at > 0) found[line.slice(0, at)] = line.slice(at + 1); }
  found.PATH = [...new Set((found.PATH ?? '').split(':').map((dir) => dir.replace(/\/$/, '')))].sort().join('\n');
  for (const own of ['_', 'EXEPATH', 'GIT_INDEX_FILE']) delete found[own]; // the shell's own, the wrapper's own folder, a path inside the repository
  return found;
}

test('a hook, an alias, ssh, a login helper and the settings are the same as through the wrapper', REAL, async (t) => {
  const { wrapper, itself } = here!;
  const root = folder(t);
  const env = plainEnv({ GIT_TERMINAL_PROMPT: '0', GIT_AUTHOR_DATE: '2026-12-24T12:00:00Z' }); // a hook sees the date: one for all commits
  const call = (git: string, args: string[], input = '') => {
    const out = spawnSync(git, args, { cwd: root, env, input, encoding: 'utf8', windowsHide: true });
    return { code: out.status, out: out.stdout, err: out.stderr };
  };
  const probe = call(itself, ['-c', 'alias.probe=!echo ok', 'probe']);
  if (probe.out.trim() !== 'ok') {
    assert.ok(!process.env.GITHUB_ACTIONS, `sh has to start on GitHub: ${probe.err}`);
    t.skip(`sh does not start on this PC (Smart App Control blocks it on studio-server): ${probe.err.trim().slice(0, 200)}`);
    return;
  }

  const hookOf = (name: string, commit: (repo: string) => unknown) => {
    const repo = path.join(root, name);
    assert.equal(call(itself, ['init', '-q', repo]).code, 0);
    for (const [key, value] of [['user.name', 'Ada'], ['user.email', 'ada@example.invalid']]) call(itself, ['-C', repo, 'config', key, value]);
    writeFileSync(path.join(repo, '.git', 'hooks', 'pre-commit'), NOTE(path.join(root, `${name}.txt`)), { mode: 0o755 });
    // Normalize only this fixture's directory, never branch names such as konrad/direct40.
    const folderName = path.basename(root);
    return Promise.resolve(commit(repo)).then(() => seen(readFileSync(path.join(root, `${name}.txt`), 'utf8')
      .replaceAll(`${folderName}/${name}`, `${folderName}/repo`)
      .replaceAll(`${folderName}\\${name}`, `${folderName}/repo`)));
  };
  const commit = ['commit', '-q', '--allow-empty', '-m', 'x'];
  const before = await hookOf('through-wrapper', (repo) => call(wrapper, ['-C', repo, ...commit]));
  assert.match(before['tool-ssh'], /\/usr\/bin\/ssh$/, 'the hook found the tools of Git for Windows');
  assert.ok(before.MSYSTEM && before.HOME, JSON.stringify(before));
  assert.deepEqual(await hookOf('direct', (repo) => call(itself, ['-C', repo, ...commit])), before, 'a hook');

  const runner = new GitRunner({ paths: { data: root, workspace: path.join(root, 'workspace'), temp: root }, env: { ...env, MSYSTEM: 'MINGW32' }, timeoutMs: 120_000 });
  assert.equal(runner.resolve()?.toLowerCase(), itself.toLowerCase());
  const own = await hookOf('runtime', (repo) => runner.out(repo, commit));
  assert.deepEqual([own.MSYSTEM, own.HOME, own.PATH], [before.MSYSTEM, before.HOME, before.PATH], 'a hook of the runtime\'s own call');
  for (const tool of TOOLS) assert.equal(own[`tool-${tool}`], before[`tool-${tool}`], tool);

  const same = (what: string, args: string[], input?: string) => {
    const old = call(wrapper, args, input);
    const now = call(itself, args, input);
    assert.deepEqual(now, old, what);
    return now;
  };
  assert.deepEqual(seen(call(itself, ['-c', 'alias.seen=!env', 'seen']).out), seen(call(wrapper, ['-c', 'alias.seen=!env', 'seen']).out), 'an alias');
  same('the settings and the files they come from', ['config', '--list', '--show-origin']);
  same('its own programs', ['--exec-path']);
  const login = same('a login helper', ['-c', 'credential.helper=', '-c', 'credential.helper=!f() { echo username=ada; echo password=from-the-helper; }; f', 'credential', 'fill'], 'protocol=https\nhost=example.invalid\n\n');
  assert.match(login.out, /username=ada\npassword=from-the-helper/);
  const ssh = same('ssh', ['ls-remote', 'ssh://nobody@127.0.0.1:1/repo']);
  assert.match(ssh.err, /ssh: connect to host 127\.0\.0\.1 port 1/, 'ssh itself answered');
});
