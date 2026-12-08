// The literal command guard stops the whole shell.exec before spawn, but phone-related text can still be read or written.
// Owns: these assertions only. Never: starts a shell or accesses a phone.

import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shellPhoneRefusal } from '../../../src/runtime/files/shell-phone.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const refusal = 'Phones go through phone.* – ask for phone use on that phone; adb from the shell is off for agents.';

test('phone commands: match command positions in sh, PowerShell and nested shells, not arguments', () => {
  for (const [platform, blocked, allowed] of [
    ['linux',
      ['adb devices', 'ls && /opt/sdk/platform-tools/probe', 'echo ok | adb.exe', 'ANDROID_SERIAL=fake adb devices', 'env ANDROID_SERIAL=fake adb devices', 'sh -lc "exec fastboot devices"', "echo ok; 'scrcpy'"],
      ['ls adb-notes.txt', 'grep adb log.txt', 'grep -F /opt/sdk/platform-tools/adb notes', "echo 'hi; adb devices'", '# adb devices', 'command -v adb', "sh test.sh -c 'adb devices'", "cat <<'EOF'\nadb devices\nEOF\necho ok"]],
    ['win32',
      ['ADB.EXE devices', 'Get-Item log.txt; fastboot.exe devices', "& 'C:\\Android SDK\\platform-tools\\adb.exe' devices", 'cmd /c "echo hi && scrcpy.exe"', 'cmd /c "C:\\sdk\\platform-tools\\probe.exe --help"', "pwsh -Command '& adb.exe devices'"],
      ['Get-Content adb-notes.txt', "Select-String adb log.txt", "'adb'", "Write-Output 'C:\\sdk\\platform-tools\\adb.exe'", 'cmd /c "echo adb devices"', "Write-Output @'\nadb devices\n'@\nWrite-Output ok"]],
  ] as const) {
    for (const command of blocked) assert.equal(shellPhoneRefusal(command, platform), refusal, command);
    for (const command of allowed) assert.equal(shellPhoneRefusal(command, platform), undefined, command);
  }
  assert.equal(shellPhoneRefusal("cat <<'EOF'\nadb devices\nEOF\nadb devices", 'linux'), refusal);
});

test('native approval argv: never reinterpret literal arguments as new commands', () => {
  assert.equal(shellPhoneRefusal(['/opt/sdk/platform-tools/adb', 'devices'], 'linux'), refusal);
  assert.equal(shellPhoneRefusal(['/bin/bash', '-lc', 'adb devices'], 'linux'), refusal);
  assert.equal(shellPhoneRefusal(['grep', 'x; adb devices', 'log.txt'], 'linux'), undefined);
});

test('shell.exec, the managed shell for HTTP/local, Claude Code and Codex: refuse before spawn; pass ordinary commands', async () => {
  const launched: string[] = [];
  const tool = fileTools({ shell: (command) => {
    launched.push(command);
    const child = new EventEmitter();
    queueMicrotask(() => child.emit('close', 0));
    return Object.assign(child, { stdout: null, stderr: null, kill: () => true });
  } }).find((item) => item.name === 'shell.exec')!;
  const ctx = {
    services: { paths: { workspace: process.cwd() }, secrets: { redact: (text: string) => text } },
    signal: new AbortController().signal,
  } as unknown as ToolContext;
  const blocked = await tool.run({ command: 'echo hello; adb devices' }, ctx);
  assert.equal(blocked.isError, true);
  assert.deepEqual(blocked.content, [{ type: 'text', text: refusal }]);
  assert.deepEqual(launched, []);
  const allowed = await tool.run({ command: 'grep adb log.txt' }, ctx);
  assert.notEqual(allowed.isError, true);
  assert.deepEqual(launched, ['grep adb log.txt']);
});
