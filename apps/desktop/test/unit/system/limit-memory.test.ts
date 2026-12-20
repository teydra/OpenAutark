import { test } from 'node:test';
import assert from 'node:assert/strict';
import { descendsFrom, limitMemory, limitMemoryTool, windowsScript } from '../../../src/runtime/system/limit-memory.ts';

test('windows: the script checks descent from the root, then sets a job memory limit; notmine and failures are told', async () => {
  const script = windowsScript(1234, 200 * 1024 * 1024, 99);
  assert.match(script, /\$p=1234;/);
  assert.match(script, /\$p -eq 99/);
  assert.match(script, /LimitFlags=0x200/);
  assert.match(script, /\[AutarkJobLimit\]::Limit\(1234,209715200\)/);
  const calls: string[][] = [];
  const answer = (out: string) => async (file: string, args: string[]) => { calls.push([file, ...args]); return out; };
  assert.match(await limitMemory(1234, 200, { platform: 'win32', root: 99, run: answer('ok') }), /at most 200 MB/);
  assert.equal(calls[0]![0], 'powershell.exe');
  assert.ok(calls[0]!.includes('-EncodedCommand'));
  await assert.rejects(limitMemory(1234, 200, { platform: 'win32', root: 99, run: answer('notmine') }), /not started by Autark/);
  await assert.rejects(limitMemory(1234, 200, { platform: 'win32', root: 99, run: answer('assign 5') }), /assign 5/);
});

test('bounds: no tiny cap, no own process, no system pid', async () => {
  const never = async () => { throw new Error('ran'); };
  await assert.rejects(limitMemory(1234, 10, { platform: 'win32', root: 99, run: never }), /64 MB/);
  await assert.rejects(limitMemory(99, 500, { platform: 'win32', root: 99, run: never }), /Autark's own/);
  await assert.rejects(limitMemory(4, 500, { platform: 'win32', root: 99, run: never }), /process id/);
});

test('linux: /proc parent chain decides, then prlimit --as', async () => {
  const tree: Record<number, number> = { 500: 400, 400: 99, 99: 1, 700: 1 };
  const read = (file: string) => { const pid = Number(/\/proc\/(\d+)\//.exec(file)![1]); if (!(pid in tree)) throw new Error('gone'); return `Name:\tx\nPPid:\t${tree[pid]}\n`; };
  assert.equal(descendsFrom(500, 99, read), true);
  assert.equal(descendsFrom(700, 99, read), false);
  assert.equal(descendsFrom(800, 99, read), false);
  const calls: string[][] = [];
  const run = async (file: string, args: string[]) => { calls.push([file, ...args]); return ''; };
  assert.match(await limitMemory(500, 1024, { platform: 'linux', root: 99, run, descends: (pid, root) => descendsFrom(pid, root, read) }), /1024 MB/);
  assert.deepEqual(calls[0], ['prlimit', '--pid=500', `--as=${1024 * 1024 * 1024}:${1024 * 1024 * 1024}`]);
  await assert.rejects(limitMemory(700, 1024, { platform: 'linux', root: 99, run, descends: (pid, root) => descendsFrom(pid, root, read) }), /not started/);
});

test('the tool: computer.limit_memory under the commands switch, pid and mb required', () => {
  const tool = limitMemoryTool({ platform: 'win32', root: 99 });
  assert.equal(tool.name, 'computer.limit_memory');
  assert.equal(tool.needs?.gate, 'commands');
  assert.deepEqual((tool.inputSchema as { required: string[] }).required, ['pid', 'mb']);
});
