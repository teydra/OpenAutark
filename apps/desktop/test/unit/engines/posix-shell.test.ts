// task_ss5jx8n6 (studio-server 02.12.2026: Smart App Control blocks PortableGit's sh.exe/bash.exe, exit 0xC0E90002): which
// bash works on a Windows PC (engines/posix-shell.ts) – the block told apart from a failed command, WSL's bash where it
// has a distribution, else none (PowerShell only); one probe per process; the sentence agents read and Settings' one line.
// Owns: these assertions only. Never: starts a real Git Bash or wsl.exe – every program run here is a fake.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bashSentence, probePosixShell, type ProbeRun } from '../../../src/runtime/engines/posix-shell.ts';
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

test('task_ss5jx8n6: a Git Bash blocked by Smart App Control falls back to WSL\'s bash with a distribution', async () => {
  const pc = fakePc([BASH, `${GIT}\\cmd\\git.exe`, WSL], {
    [BASH]: { status: 3236495362 }, // what node's spawnSync gave for PortableGit's bash.exe on studio-server
    [WSL]: { status: 0, stdout: utf16('docker-desktop\r\nUbuntu-24.04\r\n') },
  });
  const shell = await probePosixShell(pc.deps);
  assert.deepEqual(shell, { kind: 'wsl', gitBash: 'blocked', distro: 'Ubuntu-24.04', command: [WSL, '-d', 'Ubuntu-24.04', '-e', 'bash'] });
  assert.deepEqual(pc.calls, [{ file: BASH, args: ['-c', 'exit 0'] }, { file: WSL, args: ['-l', '-q'] }], 'Git Bash started once, then WSL listed');
  const sentence = bashSentence(shell);
  assert.equal(sentence, 'Git Bash is blocked here by Smart App Control (exit 0xC0E90002); bash runs in WSL instead – `wsl.exe -d Ubuntu-24.04 -e bash -c \'…\'`, where C:\\ is /mnt/c.');
  assert.equal(bashRowView({ platform: 'win32', posixShell: { kind: 'wsl', gitBash: 'blocked', distro: 'Ubuntu-24.04' } }), undefined, 'bash runs: no Settings line');
});

test('task_ss5jx8n6: blocked Git Bash and no WSL distribution – PowerShell only, said to agents and in Settings', async () => {
  const noDistro = fakePc([BASH, `${GIT}\\cmd\\git.exe`, WSL], { [BASH]: { status: 3236495362 }, [WSL]: { status: 4294967295, stdout: utf16('Windows Subsystem for Linux has no installed distributions.\r\n') } });
  const shell = await probePosixShell(noDistro.deps);
  assert.deepEqual(shell, { kind: 'none', gitBash: 'blocked' });
  const noWsl = fakePc([BASH, `${GIT}\\cmd\\git.exe`], { [BASH]: { status: 3236495362 } });
  assert.deepEqual(await probePosixShell(noWsl.deps), { kind: 'none', gitBash: 'blocked' });
  assert.deepEqual(noWsl.calls.map((call) => call.file), [BASH], 'no wsl.exe: not run');
  const sentence = bashSentence(shell);
  assert.equal(sentence, 'Git Bash is blocked here by Smart App Control (exit 0xC0E90002) and WSL has no Linux distribution, so no bash runs on this PC – my commands are PowerShell.');
  assert.doesNotMatch(sentence, /\b(you|must|never|only if|allowed)\b/i, 'first person, facts');
  assert.deepEqual(bashRowView({ platform: 'win32', posixShell: { kind: 'none', gitBash: 'blocked' } }),
    { label: 'No bash on your PC', hint: 'Smart App Control blocks Git Bash and WSL has no Linux – agents use PowerShell' });
  assert.equal(bashRowView({ platform: 'win32', posixShell: { kind: 'none', gitBash: 'missing' } }), undefined, 'neither Git nor WSL: nothing broken, no line');
  assert.equal(bashRowView({ platform: 'darwin', posixShell: { kind: 'none', gitBash: 'missing' } }), undefined, 'only a Windows PC');
  assert.equal(bashRowView(null), undefined, 'not probed yet: nothing');
});
