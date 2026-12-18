// Orphans after a CLI's end (BEFUND-RUNTIME-JAN §5, 17.11.2026): the tree kill reached a CLI's children only while the
// CLI itself lived; one that ended by itself left its shells, grep and rg running (12 orphans found on 17.11.). A lease
// that carried a turn now ends what its process left behind once it exits; any other does not (Einfach-Runde 2, point 2). On Windows the real path runs once
// with a real child (a fake CLI that starts `ping -n 600` and exits) – it failed before the fix: the ping lived on.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { listProcesses } from '../../../src/runtime/system/pc-usage.ts';
import { orphansOf, Supervisor, type ChildLike } from '../../../src/runtime/system/supervisor.ts';

test('orphansOf: the root\'s children created while it ran – not older processes, not a reused pid\'s later children', () => {
  const root = { pid: 100, since: 10_000, until: 20_000 };
  const list = [
    { pid: 100, parent: 4, created: 10_000 },
    { pid: 201, parent: 100, created: 12_000 }, // bash left behind
    { pid: 202, parent: 201, created: 12_500 }, // its grep: goes with 201's tree
    { pid: 203, parent: 100, created: 5_000 }, // older than the root: another process's child
    { pid: 204, parent: 100, created: 40_000 }, // a later process that reused pid 100
  ];
  assert.deepEqual(orphansOf(list, root), [201]);
});

function fakeChild(pid: number): ChildLike & EventEmitter {
  const child = new EventEmitter() as ChildLike & EventEmitter;
  Object.assign(child, { pid, stdin: null, stdout: null, stderr: null, exitCode: null, kill: () => true });
  return child;
}

test('a lease that carried a turn is reaped when it exits; a check, a reading or a server that only read is not (point 2)', async () => {
  const reaped: number[] = [];
  const children: Array<ChildLike & EventEmitter> = [];
  const supervisor = new Supervisor({
    spawn: () => { const child = fakeChild(300 + children.length); children.push(child); return child; },
    os: { platform: 'win32' },
    killTree: async () => {},
    reapOrphans: async (root) => { reaped.push(root.pid); return 0; },
  });
  supervisor.spawn({ command: 'claude', args: [], owner: 'claude:run_1', kind: 'heavy', turn: true });
  supervisor.spawn({ command: 'git', args: [], owner: 'git', kind: 'light' });
  supervisor.spawn({ command: 'codex', args: [], owner: 'codex:acc_1', kind: 'heavy' }); // read the limits only
  supervisor.spawn({ command: 'codex', args: [], owner: 'codex:acc_2', kind: 'heavy' }).carriesTurn(); // a turn ran on it
  assert.deepEqual(supervisor.leases().map((lease) => lease.turn), [true, false, false, true], 'the memory guard reads it (agents/runaway.ts)');
  for (const child of children) { (child as { exitCode: number | null }).exitCode = 0; child.emit('exit', 0, null); }
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reaped, [300, 303], 'no process listing after the reading (before: one PowerShell listing every 10 min)');
});

test('ending listed processes: each goes to Windows with its start, one without a start is left alone (agents/runaway.ts)', async () => {
  const asked: string[] = [];
  const supervisor = new Supervisor({
    os: { platform: 'win32' },
    spawn: (_command, args) => {
      asked.push(args.at(-1)!);
      const stdout = new EventEmitter();
      const child = Object.assign(fakeChild(1), { stdout }) as unknown as ChildLike & EventEmitter;
      setImmediate(() => { stdout.emit('data', Buffer.from('2\r\n')); child.emit('close', 0, null); });
      return child;
    },
  });
  assert.equal(await supervisor.endListed([{ pid: 77, created: 1000 }, { pid: 78, created: 1001 }, { pid: 79 }]), 2);
  assert.match(asked[0]!, /@\(77,1000\),@\(78,1001\),\$null\)/);
  assert.equal(await supervisor.endListed([{ pid: 79 }]), 0);
  assert.equal(asked.length, 1);
});

test('Windows, real processes: a pid ends only when its process started as listed', { skip: process.platform !== 'win32', timeout: 120_000 }, async () => {
  const supervisor = new Supervisor({ log: { warn: () => {} } });
  const lease = supervisor.spawn({ command: process.execPath, args: ['-e', 'setTimeout(() => {}, 600000)'], owner: 'test', kind: 'light', stdio: ['ignore', 'ignore', 'ignore'] });
  let gone = false;
  void lease.exited.then(() => { gone = true; });
  try {
    const listed = (await listProcesses())?.find((one) => one.pid === lease.pid);
    assert.ok(listed?.created, 'the list shows the child and its start');
    assert.equal(await supervisor.endListed([{ pid: listed.pid, created: listed.created - 1000 }]), 0, 'the pid of a program that ended: what has it now lives on');
    assert.equal(gone, false);
    assert.equal(await supervisor.endListed([listed]), 1);
    await lease.exited;
  } finally { lease.child.kill(); }
});

test('a kill after the grace warns only for a turn\'s process; a check that hangs is an info line (point 2)', async () => {
  const lines: Array<[string, string, unknown]> = [];
  const children: Array<ChildLike & EventEmitter> = [];
  const supervisor = new Supervisor({
    spawn: () => { const child = fakeChild(400 + children.length); children.push(child); return child; },
    os: { platform: 'win32' },
    killTree: async (pid) => { const child = children.find((c) => c.pid === pid)!; (child as { exitCode: number | null }).exitCode = 1; child.emit('exit', 1, null); },
    reapOrphans: async () => 0,
    log: { warn: (message, data) => lines.push(['warn', message, data]), info: (message, data) => lines.push(['info', message, data]) },
  });
  const check = supervisor.spawn({ command: 'claude', args: [], owner: 'claude-status:acc_1', kind: 'light' });
  const turn = supervisor.spawn({ command: 'claude', args: [], owner: 'claude:run_1', kind: 'heavy', turn: true });
  await Promise.all([check.releaseAfter(5), turn.releaseAfter(5)]);
  assert.deepEqual(lines.map(([level, , data]) => [level, (data as { owner: string }).owner]), [['info', 'claude-status:acc_1'], ['warn', 'claude:run_1']]);
});

test('Windows, real processes: a CLI that exits by itself leaves no child behind', { skip: process.platform !== 'win32' }, async () => {
  const supervisor = new Supervisor({ log: { warn: () => {} } });
  // detached: outside Node's own job object (a Node parent's children die with it anyway) – like the shells of a CLI
  // that is no Node process. Measured 17.11.: without the reaper this ping still ran 15 s later; with it, gone after ~1 s.
  const script = "const c = require('child_process').spawn('ping', ['-n', '600', '127.0.0.1'], { stdio: 'ignore', detached: true }); console.log(c.pid); setTimeout(() => process.exit(0), 300);";
  const lease = supervisor.spawn({ command: process.execPath, args: ['-e', script], owner: 'claude:test', kind: 'heavy', turn: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  lease.child.stdout?.on('data', (chunk: Buffer) => { out += chunk.toString(); });
  await lease.exited;
  const ping = Number(out.trim());
  assert.ok(ping > 0, `the fake CLI printed its child's pid: "${out}"`);
  const alive = () => { try { process.kill(ping, 0); return true; } catch { return false; } };
  try {
    for (let waited = 0; alive() && waited < 30_000; waited += 250) await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(alive(), false, 'the orphaned ping was ended');
  } finally {
    if (alive()) process.kill(ping);
  }
});
