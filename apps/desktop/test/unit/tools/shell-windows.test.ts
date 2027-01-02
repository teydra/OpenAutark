// B-080 (live 05.–08.11.2026: 81 of 91 PowerShell commands failed in cmd.exe): shell.exec runs in
// PowerShell itself on Windows (tools/builtin/files.ts defaultShell, windowsShell) – variables, umlauts, a here-string
// with \" piped into python, an umlaut piped into a native program, cmd syntax through cmd /c, and a failing cmdlet's
// error as plain text. B-080 wave 3: PowerShell 7 where the engines' pwsh is found (else Windows PowerShell 5.1 with the
// preamble), the command as UTF-16 base64 in a script block after the preamble (windowsScript) – a parse error comes back
// UTF-8, and the exit codes stay as -Command gives them.
// Owns: these assertions only. Never: runs anything but powershell.exe/pwsh.exe, cmd.exe, python and this node on this PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { runCommand } from '../../../src/runtime/tools/builtin/command.ts';
import { defaultShell, windowsScript, windowsShell } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const WINDOWS = { skip: process.platform !== 'win32' ? 'Windows PowerShell' : undefined, timeout: 60_000 };

function ctx(): ToolContext {
  return {
    agent: { id: 'ag_a', name: 'Ada' }, runId: 'r1', mode: 'coding', signal: new AbortController().signal, status() {},
    services: { secrets: { redact: (text: string) => text }, runs: { item: () => undefined } },
  } as unknown as ToolContext;
}

async function run(command: string): Promise<{ error: boolean; text: string }> {
  const out = await runCommand(defaultShell, ctx(), { command, cwd: process.cwd(), timeoutSeconds: 60 });
  return { error: out.isError === true, text: out.content.map((part) => ('text' in part ? part.text : '')).join('') };
}

test('a PowerShell variable and an umlaut come back as written', WINDOWS, async () => {
  const result = await run('$p=\'a b\'; Write-Output "$p ä"');
  assert.equal(result.error, false, result.text);
  assert.equal(result.text.trim(), 'exit 0\na b ä');
});

const hasPython = () => spawnSync('python', ['-c', 'print(1)'], { encoding: 'utf8', windowsHide: true }).stdout?.trim() === '1';

test('a here-string with \\" piped into python - arrives as written', WINDOWS, async (t) => {
  if (!hasPython()) { t.skip('no python on PATH'); return; }
  const result = await run("@'\nprint(\"say \\\"hi\\\" now\")\n'@ | python -");
  assert.equal(result.error, false, result.text);
  assert.equal(result.text.trim(), 'exit 0\nsay "hi" now');
});

test('B-080 wave 3: \'Grüße\' piped into python -c arrives as Grüße', WINDOWS, async (t) => {
  if (!hasPython()) { t.skip('no python on PATH'); return; }
  const result = await run("'Grüße' | python -c \"import sys;print(sys.stdin.read())\"");
  assert.equal(result.error, false, result.text);
  assert.equal(result.text.trim(), 'exit 0\nGrüße');
});

test('B-080 wave 3: exit codes stay as -Command gives them – exit N, a failing native last command, Write-Error', WINDOWS, async () => {
  assert.match((await run('exit 3')).text, /^exit 3\n/);
  const native = await run('cmd /c exit 5');
  assert.equal(native.error, true, native.text);
  assert.match(native.text, /^exit 1\n/);
  const written = await run('Write-Error boom');
  assert.equal(written.error, true, written.text);
  assert.match(written.text, /^exit 1\n[\s\S]*boom/);
  assert.match((await run("cmd /c exit 5; 'after'")).text, /^exit 0\nafter/, 'a later statement that succeeds decides, as before');
  assert.match((await run('# only a comment')).text, /^exit 0\n/);
});

test('cmd syntax runs through cmd /c', WINDOWS, async () => {
  const result = await run('cmd /c "echo 1 && echo 2"');
  assert.equal(result.error, false, result.text);
  assert.match(result.text, /^exit 0\n1 ?\r?\n2/);
});

test('a failing cmdlet is an error with its plain-text message, no CLIXML', WINDOWS, async () => {
  const result = await run("Get-ChildItem -LiteralPath 'C:\\nope-xyz' -ErrorAction Stop");
  assert.equal(result.error, true, result.text);
  assert.match(result.text, /^exit 1\n/);
  assert.match(result.text, /nope-xyz/);
  assert.doesNotMatch(result.text, /#< CLIXML/);
});
