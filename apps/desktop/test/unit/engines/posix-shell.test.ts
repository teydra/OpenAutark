// task_ss5jx8n6 (teydra-server 02.12.2026: Smart App Control blocks PortableGit's sh.exe/bash.exe, exit 0xC0E90002): which
// bash works on a Windows PC (engines/posix-shell.ts) – the block told apart from a failed command, WSL's bash where it
// has a distribution, else none (PowerShell only); one probe per process; the agents' shell line and Settings' one line.
// Owns: these assertions only. Never: starts a real Git Bash or wsl.exe – every program run here is a fake.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bashSentence, CODE_INTEGRITY_BLOCK, gitBashPath, isCodeIntegrityBlock, posixShell, posixShellInfo, probePosixShell,
  resetPosixShell, startPosixShellProbe, wslDistros, type ProbeRun,
} from '../../../src/runtime/engines/posix-shell.ts';
import { windowsShellLine } from '../../../src/runtime/context/environment.ts';
import { bashRowView } from '../../../src/ui/settings/bash-view.ts';

const GIT = 'C:\\Tools\\PortableGit';
const BASH = `${GIT}\\bin\\bash.exe`;
const WSL = 'C:\\Windows\\System32\\wsl.exe';
const ENV = { Path: `C:\\Windows\\system32;${GIT}\\cmd`, SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' };
const utf16 = (text: string) => Buffer.from(text, 'utf16le'); // wsl.exe -l -q writes UTF-16LE

/** A fake PC: the files that exist and what each program run ends with; `calls` lists every run. */
function fakePc(files: string[], answers: Record<string, { status: number | null; stdout?: Buffer }>) {
  const calls: Array<{ file: string; args: string[] }> = [];
  const run: ProbeRun = async (file, args) => {
    calls.push({ file, args });
    const answer = answers[file] ?? { status: null };
    return { status: answer.status, stdout: answer.stdout ?? Buffer.alloc(0) };
  };
  const exists = (file: string) => files.some((known) => known.toLowerCase() === file.toLowerCase());
  return { calls, deps: { env: ENV, platform: 'win32' as const, run, exists } };
}

test('task_ss5jx8n6: exit 0xC0E90002 is the CodeIntegrity block – unsigned from Node, signed from PowerShell – and nothing else is', () => {
  assert.equal(CODE_INTEGRITY_BLOCK, 3236495362);
  assert.equal(isCodeIntegrityBlock(3236495362), true, 'spawnSync status on teydra-server');
  assert.equal(isCodeIntegrityBlock(-1058471934), true, 'PowerShell $LASTEXITCODE');
  for (const other of [0, 1, 127, -1, 0xC0000135, null, undefined, Number.NaN]) assert.equal(isCodeIntegrityBlock(other), false, String(other));
});

test('task_ss5jx8n6: a Git Bash blocked by Smart App Control falls back to WSL\'s bash with a distribution', async () => {
  const pc = fakePc([BASH, `${GIT}\\cmd\\git.exe`, WSL], {
    [BASH]: { status: 3236495362 }, // what node's spawnSync gave for PortableGit's bash.exe on teydra-server
    [WSL]: { status: 0, stdout: utf16('docker-desktop\r\nUbuntu-24.04\r\n') },
  });
  const shell = await probePosixShell(pc.deps);
  assert.deepEqual(shell, { kind: 'wsl', gitBash: 'blocked', distro: 'Ubuntu-24.04', command: [WSL, '-d', 'Ubuntu-24.04', '-e', 'bash'] });
  assert.deepEqual(pc.calls, [{ file: BASH, args: ['-c', 'exit 0'] }, { file: WSL, args: ['-l', '-q'] }], 'Git Bash started once, then WSL listed');
  const sentence = bashSentence(shell);
  assert.equal(sentence, 'Git Bash is blocked here by Smart App Control (exit 0xC0E90002); bash runs in WSL instead – `wsl.exe -d Ubuntu-24.04 -e bash -c \'…\'`, where C:\\ is /mnt/c.');
  assert.ok(windowsShellLine('win32', { ProgramFiles: 'C:\\nowhere' }, true, shell).endsWith(` ${sentence}`), 'the agents\' shell line ends with it');
  assert.equal(bashRowView({ platform: 'win32', posixShell: { kind: 'wsl', gitBash: 'blocked', distro: 'Ubuntu-24.04' } }), undefined, 'bash runs: no Settings line');
});

test('task_ss5jx8n6: blocked Git Bash and no WSL distribution – PowerShell only, said in the shell line and in Settings', async () => {
  const noDistro = fakePc([BASH, `${GIT}\\cmd\\git.exe`, WSL], { [BASH]: { status: 3236495362 }, [WSL]: { status: 4294967295, stdout: utf16('Windows Subsystem for Linux has no installed distributions.\r\n') } });
  const shell = await probePosixShell(noDistro.deps);
  assert.deepEqual(shell, { kind: 'none', gitBash: 'blocked' });
  const noWsl = fakePc([BASH, `${GIT}\\cmd\\git.exe`], { [BASH]: { status: 3236495362 } });
  assert.deepEqual(await probePosixShell(noWsl.deps), { kind: 'none', gitBash: 'blocked' });
  assert.deepEqual(noWsl.calls.map((call) => call.file), [BASH], 'no wsl.exe: not run');
  const sentence = bashSentence(shell);
  assert.equal(sentence, 'Git Bash is blocked here by Smart App Control (exit 0xC0E90002) and WSL has no Linux distribution, so no bash runs on this PC – my commands are PowerShell.');
  assert.ok(windowsShellLine('win32', { ProgramFiles: 'C:\\nowhere' }, false, shell).endsWith(` ${sentence}`));
  assert.doesNotMatch(sentence, /\b(you|must|never|only if|allowed)\b/i, 'first person, facts');
  assert.deepEqual(bashRowView({ platform: 'win32', posixShell: { kind: 'none', gitBash: 'blocked' } }),
    { label: 'No bash on this PC', hint: 'Smart App Control blocks Git Bash and WSL has no Linux distribution – agents run their commands in PowerShell' });
  assert.deepEqual(bashRowView({ platform: 'win32', posixShell: { kind: 'none', gitBash: 'missing' } })?.hint,
    'Neither Git Bash nor a WSL Linux distribution is installed – agents run their commands in PowerShell');
  assert.equal(bashRowView({ platform: 'darwin', posixShell: { kind: 'none', gitBash: 'missing' } }), undefined, 'only a Windows PC');
  assert.equal(bashRowView(null), undefined, 'not probed yet: nothing');
});

test('task_ss5jx8n6: a working Git Bash, and a PC without one, keep the shell line as it was', async () => {
  const ok = fakePc([BASH, `${GIT}\\cmd\\git.exe`, WSL], { [BASH]: { status: 0 } });
  const shell = await probePosixShell(ok.deps);
  assert.deepEqual(shell, { kind: 'git-bash', gitBash: 'ok', command: [BASH] });
  assert.deepEqual(ok.calls.map((call) => call.file), [BASH], 'Git Bash works: WSL is not asked');
  assert.equal(bashSentence(shell), '');
  const plain = windowsShellLine('win32', { ProgramFiles: 'C:\\nowhere' }, true, undefined);
  assert.equal(windowsShellLine('win32', { ProgramFiles: 'C:\\nowhere' }, true, shell), plain);
  const none = fakePc([WSL], { [WSL]: { status: 0, stdout: utf16('Ubuntu\r\n') } });
  const missing = await probePosixShell(none.deps);
  assert.deepEqual(missing, { kind: 'wsl', gitBash: 'missing', distro: 'Ubuntu', command: [WSL, '-d', 'Ubuntu', '-e', 'bash'] });
  assert.equal(bashSentence(missing), '', 'no Git Bash at all: nothing to warn about');
  const failed = fakePc([BASH, `${GIT}\\cmd\\git.exe`], { [BASH]: { status: 1 } });
  assert.deepEqual(await probePosixShell(failed.deps), { kind: 'none', gitBash: 'failed' }, 'another exit: failed, not blocked');
  assert.equal(await probePosixShell({ platform: 'linux', run: async () => { throw new Error('nothing runs off Windows'); } }), undefined);
});

test('task_ss5jx8n6: one probe per process – later callers get its answer, SystemInfo carries it without paths', async (t) => {
  resetPosixShell();
  t.after(resetPosixShell);
  assert.equal(posixShell(), undefined);
  assert.deepEqual(posixShellInfo(), {}, 'not probed: no key in SystemInfo');
  const pc = fakePc([BASH, `${GIT}\\cmd\\git.exe`], { [BASH]: { status: 3236495362 } });
  const [a, b] = await Promise.all([startPosixShellProbe(pc.deps), startPosixShellProbe(pc.deps)]);
  await startPosixShellProbe(pc.deps);
  assert.equal(a, b);
  assert.equal(pc.calls.length, 1, 'Git Bash started once for all callers');
  assert.deepEqual(posixShell(), { kind: 'none', gitBash: 'blocked' });
  assert.deepEqual(posixShellInfo(), { posixShell: { kind: 'none', gitBash: 'blocked' } });
  assert.ok(windowsShellLine('win32', { ProgramFiles: 'C:\\nowhere' }).includes('Smart App Control'), 'the default reads this process\'s answer');
});

test('task_ss5jx8n6: Git Bash is looked for where Claude Code looks – its variable, the git on PATH, Program Files – never system32', () => {
  const has = (...files: string[]) => (file: string) => files.some((known) => known.toLowerCase() === file.toLowerCase());
  assert.equal(gitBashPath({ ...ENV, CLAUDE_CODE_GIT_BASH_PATH: '"D:\\Git\\bin\\bash.exe"' }, has('D:\\Git\\bin\\bash.exe', BASH, `${GIT}\\cmd\\git.exe`)), 'D:\\Git\\bin\\bash.exe');
  assert.equal(gitBashPath({ ...ENV, CLAUDE_CODE_GIT_BASH_PATH: 'bash.exe' }, has(BASH, `${GIT}\\cmd\\git.exe`)), BASH, 'not absolute: the lookup goes on');
  assert.equal(gitBashPath(ENV, has(BASH, `${GIT}\\cmd\\git.exe`)), BASH, '<root>\\cmd\\git.exe → <root>\\bin\\bash.exe');
  assert.equal(gitBashPath({ ...ENV, Path: `${GIT}\\mingw64\\bin` }, has(BASH, `${GIT}\\mingw64\\bin\\git.exe`)), BASH, '<root>\\mingw64\\bin\\git.exe');
  assert.equal(gitBashPath({ ...ENV, Path: 'C:\\Windows\\system32' }, has('C:\\Windows\\system32\\git.exe', 'C:\\Windows\\bin\\bash.exe')), undefined, 'system32 is never Git');
  assert.equal(gitBashPath({ ...ENV, Path: '' }, has('C:\\Program Files\\Git\\bin\\bash.exe')), 'C:\\Program Files\\Git\\bin\\bash.exe');
  assert.equal(gitBashPath({ Path: '', LOCALAPPDATA: 'C:\\Users\\Ann\\AppData\\Local' }, has('C:\\Users\\Ann\\AppData\\Local\\Programs\\Git\\bin\\bash.exe')), 'C:\\Users\\Ann\\AppData\\Local\\Programs\\Git\\bin\\bash.exe', 'the per-user Git');
  assert.equal(gitBashPath({ Path: '' }, has()), undefined);
});

test('task_ss5jx8n6: wsl.exe -l -q is read as UTF-16LE (UTF-8 too), without Docker Desktop\'s distributions', () => {
  assert.deepEqual(wslDistros(utf16('Ubuntu-24.04\r\ndocker-desktop\r\ndocker-desktop-data\r\nDebian\r\n')), ['Ubuntu-24.04', 'Debian']);
  assert.deepEqual(wslDistros(Buffer.from('Ubuntu\n', 'utf8')), ['Ubuntu']);
  assert.deepEqual(wslDistros(Buffer.alloc(0)), []);
});
