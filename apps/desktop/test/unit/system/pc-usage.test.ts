// What all of Autark holds on this PC and what in it may be a command (system/pc-usage.ts), 18.12.2026:
// - the sum goes over each company's main process and everything below it, without the person's browsers and other programs;
// - a command may be a runtime's direct child or a shell a program below it started (whose it is and what happens to it:
//   agents/runaway.test.ts).
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { commandsOf, familyOf, parseUsage, processesOf, usageOf, type UsageRow } from '../../../src/runtime/system/pc-usage.ts';

const MIB = 1024 ** 2;
const row = (pid: number, parent: number, name: string, mib: number, created = pid): UsageRow => ({ pid, parent, name, bytes: mib * MIB, created });

// Two companies: main 10 › runtime 11 › claude 20 › pwsh 30 › node 31; broker 25 › pwsh 26; main 50 › runtime 51.
const PC: UsageRow[] = [
  row(1, 0, 'explorer.exe', 300),
  row(10, 1, 'Autark.exe', 80), row(11, 10, 'Autark.exe', 150), row(12, 10, 'Autark.exe', 70),
  row(20, 11, 'claude.exe', 200), row(30, 20, 'pwsh.exe', 60), row(31, 30, 'node.exe', 3500),
  row(25, 11, 'AutarkDesktopBroker.exe', 10), row(26, 25, 'pwsh.exe', 50), row(27, 11, 'AutarkDesktopBroker.exe', 900),
  row(40, 30, 'chrome.exe', 900), row(41, 40, 'chrome.exe', 700),
  row(50, 1, 'Autark.exe', 80), row(51, 50, 'Autark.exe', 150),
  row(60, 1, 'chrome.exe', 2000),
  row(70, 20, 'node.exe', 5000, 3), // older than its "parent": the pid 20 was another program's
];

test('the sum: every company with all it started, without browsers, other programs and reused pids', () => {
  const usage = usageOf(PC, [11, 51]);
  assert.equal(usage.bytes / MIB, 80 + 150 + 70 + 200 + 60 + 3500 + 10 + 50 + 900 + 80 + 150);
  assert.equal(usageOf(PC, [51]).bytes / MIB, 230);
  assert.equal(usageOf(PC, [999]).bytes, 0, 'a runtime that is gone');
});

test('what may be a command: each with its tree, its start and the runtime\'s child it runs under, biggest first', () => {
  assert.deepEqual(usageOf(PC, [11, 51]).heavy, [
    { runtime: 11, root: 20, pid: 20, created: 20, name: 'node.exe', bytes: 3760 * MIB }, // the engine with all it started: whose it is, the guard knows
    { runtime: 11, root: 20, pid: 30, created: 30, name: 'node.exe', bytes: 3560 * MIB },
    { runtime: 11, root: 25, pid: 26, created: 26, name: 'pwsh.exe', bytes: 50 * MIB }, // the broker is none, whatever it takes
  ]);
  assert.deepEqual(processesOf(PC, 30).map((one) => one.pid), [30, 31], 'the browser below it stays');
  assert.deepEqual([usageOf(PC, [51]).heavy, commandsOf(PC, 999)], [[], []]);
});

test('the shells an engine is started through are no command, nor are those a browser started', () => {
  const list = [row(11, 1, 'Autark.exe', 150), row(90, 11, 'cmd.exe', 5), row(91, 90, 'powershell.exe', 50), row(92, 91, 'node.exe', 300), row(93, 92, 'pwsh.exe', 60), row(94, 93, 'cmd.exe', 5), row(95, 92, 'chrome.exe', 900), row(96, 95, 'cmd.exe', 5)];
  assert.deepEqual(commandsOf(list, 11).map((one) => one.pid), [90, 93], 'the runtime\'s child, and the shell the engine started with all below it');
});

test('a runtime without the app above it (headless) counts itself, not the shell that started it', () => {
  const list = [row(5, 1, 'bash', 40), row(6, 5, 'node', 120), row(7, 6, 'claude', 200)];
  assert.equal(usageOf(list, [6]).bytes / MIB, 320);
});

test('2.1.204: a command\'s family is its whole tree, a browser too, and those of an earlier look whose parent is gone', () => {
  const list = [row(10, 1, 'AutarkDesktopBroker', 5), row(11, 10, 'pwsh', 60), row(12, 11, 'chrome', 300), row(30, 29, 'node', 80), row(31, 30, 'node', 80), row(40, 1, 'code', 500)];
  assert.deepEqual([...familyOf(list, 10).keys()].sort(), [10, 11, 12]);
  assert.deepEqual([...familyOf(list, 10, [row(11, 10, 'pwsh', 60), row(30, 29, 'node', 80), row(50, 11, 'gone', 1)]).keys()].sort(), [10, 11, 12, 30, 31]);
  assert.equal(familyOf(list, 77, [row(30, 29, 'node', 80)]).size, 0, 'its top one is gone: it ended');
});

test('the list of Windows and of ps, names with spaces and broken lines', () => {
  assert.deepEqual(parseUsage('12 4 1765990000000 1048576 1250 7340032 Autark Helper.exe\r\nnonsense\r\n', 'win32'), [{ pid: 12, parent: 4, created: 1765990000000, bytes: 1048576, cpuMs: 1250, ioBytes: 7340032, name: 'Autark Helper.exe' }]);
  assert.deepEqual(parseUsage('   12     4  2048 00:01:02 /opt/Autark/autark\n', 'linux'), [{ pid: 12, parent: 4, bytes: 2048 * 1024, cpuMs: 62_000, name: 'autark' }]);
  assert.deepEqual(parseUsage('12 4 2048 1-02:00:00 sleep\n13 4 2048 0:01.25 sleep\n', 'darwin').map((one) => one.cpuMs), [26 * 3600_000, 1_250]);
});
