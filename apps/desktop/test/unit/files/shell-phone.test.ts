// The literal command guard stops the whole shell.exec before spawn, but phone-related text can still be read or written.
// Owns: these assertions only. Never: starts a shell or accesses a phone.

import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { giveSerial, shellPhoneRefusal, takeSerial } from '../../../src/runtime/files/shell-phone.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const refusal = 'Phones go through phone.* – ask for phone use on that phone. From my shell only `adb -s <serial> <step>` runs, with the serial phone.connect {phone} gave me (Full access on that phone).';

test('phone commands: match command positions in sh, PowerShell and nested shells, not arguments', () => {
  for (const [platform, blocked, allowed] of [
    ['linux',
      ['adb devices', 'ls && /opt/sdk/platform-tools/probe', 'echo ok | adb.exe', 'ANDROID_SERIAL=fake adb devices', 'env ANDROID_SERIAL=fake adb devices', 'sh -lc "exec fastboot devices"', "echo ok; 'scrcpy'"],
      ['ls adb-notes.txt', 'grep adb log.txt', 'grep -F /opt/sdk/platform-tools/adb notes', "echo 'hi; adb devices'", '# adb devices', 'command -v adb', "sh test.sh -c 'adb devices'", "cat <<'EOF'\nadb devices\nEOF\necho ok"]],
    ['win32',
      ['ADB.EXE devices', 'Get-Item log.txt; fastboot.exe devices', "& 'C:\\Android SDK\\platform-tools\\adb.exe' devices", 'cmd /c "echo hi && scrcpy.exe"', 'cmd /c "C:\\sdk\\platform-tools\\probe.exe --help"', "pwsh -Command '& adb.exe devices'"],
      ['Get-Content adb-notes.txt', "Select-String adb log.txt", "'adb'", "Write-Output 'C:\\sdk\\platform-tools\\adb.exe'", 'cmd /c "echo adb devices"', "Write-Output @'\nadb devices\n'@\nWrite-Output ok"]],
  ] as const) {
    for (const command of blocked) assert.equal(shellPhoneRefusal(command, undefined, platform), refusal, command);
    for (const command of allowed) assert.equal(shellPhoneRefusal(command, undefined, platform), undefined, command);
  }
  assert.equal(shellPhoneRefusal("cat <<'EOF'\nadb devices\nEOF\nadb devices", undefined, 'linux'), refusal);
});

test('native approval argv: never reinterpret literal arguments as new commands', () => {
  assert.equal(shellPhoneRefusal(['/opt/sdk/platform-tools/adb', 'devices'], undefined, 'linux'), refusal);
  assert.equal(shellPhoneRefusal(['/bin/bash', '-lc', 'adb devices'], undefined, 'linux'), refusal);
  assert.equal(shellPhoneRefusal(['grep', 'x; adb devices', 'log.txt'], undefined, 'linux'), undefined);
});

test('a phone with Full access: the agent that phone.connect gave the serial runs adb on it, and nobody else, nothing else', (t) => {
  const PHONE = '127.0.0.1:50123';
  giveSerial(PHONE, 'agent_a'); t.after(() => takeSerial(PHONE));
  const runs = (command: string | string[], agent: string | undefined = 'agent_a', platform: NodeJS.Platform = 'linux') => shellPhoneRefusal(command, agent, platform) === undefined;
  for (const command of [`adb -s ${PHONE} shell getprop`, `/opt/sdk/platform-tools/adb -s ${PHONE} push a.bin /sdcard/ && adb -s ${PHONE} pull /sdcard/a.bin b.bin`, `sh -c "adb -s ${PHONE} exec-out screencap -p > a.png"`, `adb -s ${PHONE} logcat -d | tail -5`]) assert.ok(runs(command), command);
  assert.ok(runs(`& 'C:\\Android SDK\\platform-tools\\adb.exe' -s ${PHONE} shell id`, 'agent_a', 'win32'));
  assert.ok(runs(['/bin/bash', '-lc', `adb -s ${PHONE} shell id`]));
  for (const command of [
    'adb shell id', 'adb devices', 'adb -s R58N12345 shell id', 'adb -s $PHONE shell id', `ANDROID_SERIAL=${PHONE} adb shell id`, // the serial has to stand there
    `adb -s ${PHONE} shell id; adb devices`, `adb -s ${PHONE} shell id && scrcpy`,
    ...['kill-server', 'connect 10.0.0.9:5555', 'disconnect', 'tcpip 5555', 'root', 'reverse tcp:80 tcp:80', 'reconnect', ''].map((step) => `adb -s ${PHONE} ${step}`), `adb -H 10.0.0.9 -s ${PHONE} shell id`, `scrcpy -s ${PHONE} shell`,
  ]) assert.equal(shellPhoneRefusal(command, 'agent_a', 'linux'), refusal, command);
  assert.ok(!runs(`adb -s ${PHONE} shell id`, 'agent_b'), 'another agent asks for itself');
  assert.equal(shellPhoneRefusal(`adb -s ${PHONE} shell id`, undefined, 'linux'), refusal, 'nobody in particular');
  takeSerial(PHONE);
  assert.ok(!runs(`adb -s ${PHONE} shell id`), 'the link has ended');
});

test('on the phone itself a forward listens on a file, never on a port every app there reaches', (t) => {
  const PC = '127.0.0.1:50124', HERE = 'localfilesystem:/tmp/.adb/door-1';
  for (const serial of [PC, HERE]) { giveSerial(serial, 'agent_a'); t.after(() => takeSerial(serial)); }
  const said = (command: string) => shellPhoneRefusal(command, 'agent_a', 'linux');
  for (const command of [`adb -s ${PC} forward tcp:9222 localabstract:chrome_devtools_remote`, `adb -s ${HERE} forward localfilesystem:/tmp/page localabstract:chrome_devtools_remote`,
    `adb -s ${HERE} forward --list`, `adb -s ${HERE} shell getprop`]) assert.equal(said(command), undefined, command);
  for (const local of ['tcp:9222', '--no-rebind tcp:0', 'localabstract:page', '$WHERE']) assert.match(said(`adb -s ${HERE} forward ${local} localfilesystem:/x`) ?? '', /forward localfilesystem:\/tmp\/<name>/, local);
  assert.equal(said('adb devices'), refusal, 'another refused step keeps its own words');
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
