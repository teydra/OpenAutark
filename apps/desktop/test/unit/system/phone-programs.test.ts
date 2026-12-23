// Android's rules for programs inside a phone (system/phone-programs.ts, Supervisor's `phone`): what is counted, that an end
// takes everything below a program with it, and which ends are told as Android's.
// Owns: these assertions, on a stand-in process list. Never: reads /proc, starts or ends a real process.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ANDROID_LIMIT, BASE_PROGRAMS, OFTEN, OWN_LIMIT, PROGRAM_MARK, PROGRAMS_PER_TURN, PhonePrograms, endsItself, turnOwners } from '../../../src/runtime/system/phone-programs.ts';
import { Supervisor, type ProcessEntry, type SupervisorDeps } from '../../../src/runtime/system/supervisor.ts';
import { PHONE_IDLE_MS, createEngineRegistry } from '../../../src/runtime/engines/registry.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PROOT = 10;
const RUNTIME = 11;

/** A phone's processes: 5 the app (not Autark's to end), 10 proot, 11 the runtime. `stubborn` ones end by signal 9 only. */
function phone(stubborn: number[] = []) {
  let now = 1_000_000;
  const all = new Map<number, ProcessEntry>();
  const marks = new Map<number, string>();
  const signals: string[] = [];
  const add = (pid: number, parent: number, group = pid, mark?: string, name = 'node') => { all.set(pid, { pid, parent, group, name }); if (mark) marks.set(pid, mark); };
  const gone = (pid: number) => { all.delete(pid); for (const entry of all.values()) if (entry.parent === pid) entry.parent = 1; };
  add(5, 2, 2, undefined, 'autark.android');
  add(PROOT, 5, 2, undefined, 'libproot.so');
  add(RUNTIME, PROOT, 2);
  const programs = new PhonePrograms({
    runtime: RUNTIME, now: () => now, list: () => [...all.values()].map((entry) => ({ ...entry })), mark: (pid) => marks.get(pid),
    kill: (pid, signal) => { signals.push(`${signal} ${pid}`); if (signal === 'SIGKILL' || !stubborn.includes(pid)) gone(pid); },
    wait: async (ms) => { now += ms; },
  });
  return { programs, add, gone, signals, left: () => [...all.keys()].sort((a, b) => a - b), pass: (ms: number) => { now += ms; }, now: () => now };
}

test('the numbers: three turns with a program fit into what Autark allows itself, a waited-for part more stays below Android\'s limit', () => {
  assert.equal(BASE_PROGRAMS + 3 * PROGRAMS_PER_TURN <= OWN_LIMIT, true);
  assert.equal(OWN_LIMIT + PROGRAMS_PER_TURN <= ANDROID_LIMIT, true);
});

test('counted is all below the runtime, proot itself and what lost its parent – not the app', () => {
  const p = phone();
  assert.equal(p.programs.count(), 2);
  p.add(20, RUNTIME); p.add(21, 20); p.add(30, 1); p.add(31, 30);
  assert.equal(p.programs.count(), 6);
  p.add(1, 0, 1, undefined, 'init'); // where process 1 shows, its other children are anybody's
  assert.equal(p.programs.count(), 4);
});

test('an end takes a group of its own and a process without a parent with it, and leaves everything else', async () => {
  const p = phone([22]);
  p.add(20, RUNTIME, 20, 'm1'); p.add(21, 20, 20, 'm1');
  p.add(22, 21, 22, 'm1'); // a session of its own
  p.add(23, 1, 23, 'm1'); // its parent is gone
  p.add(40, RUNTIME, 40, 'm2');
  assert.equal(await p.programs.end(20, 'm1'), 4);
  assert.deepEqual(p.left(), [5, PROOT, RUNTIME, 40]);
  assert.deepEqual(p.signals.filter((one) => one.startsWith('SIGKILL')), ['SIGKILL 22'], 'signal 9 only for what stays after the first ask');
});

test('the end of the runtime leaves no program, and never signals proot, the runtime or the app', async () => {
  const p = phone([21]);
  p.add(20, RUNTIME); p.add(21, 20, 21); p.add(30, 1);
  assert.equal(await p.programs.endRest(), 3);
  assert.deepEqual(p.left(), [5, PROOT, RUNTIME]);
});

test('where process 1 shows, the end of the runtime takes what carries its mark and nobody else\'s', async () => {
  const p = phone();
  p.add(1, 0, 1, undefined, 'init');
  p.add(20, RUNTIME); p.add(30, 1, 30, p.programs.commandMark()); p.add(31, 30); // a command left 30 behind
  p.add(40, 1); p.add(41, 1, 41, '99-zz-c1'); // a service, and another runtime's
  assert.equal(p.programs.count(), 5);
  assert.equal(await p.programs.endRest(), 3);
  assert.deepEqual(p.left(), [1, 5, PROOT, RUNTIME, 40, 41]);
});

test('an end by signal 9 is Android\'s only when Autark did not do it', () => {
  const p = phone();
  assert.equal(p.programs.ended(1, null), false, 'a failed command is just that');
  assert.equal(p.programs.ended(143, 'SIGTERM'), false);
  assert.equal(p.programs.ended(null, null), false);
  assert.equal(p.programs.ended(null, 'SIGKILL'), true);
  assert.equal(p.programs.ended(137, null), true);
  p.add(20, RUNTIME);
  p.programs.kill(20);
  assert.equal(p.programs.ended(null, 'SIGKILL', undefined, 20), false, 'Autark ended it itself');
  p.programs.guardEnds();
  assert.equal(p.programs.ended(137, null), false, 'the memory guard did');
  p.pass(6000);
  assert.equal(p.programs.ended(137, null), true);
});

test('commands that end something themselves explain their own end', () => {
  for (const command of ['kill -9 $$', 'pkill node', 'timeout -s KILL 5 x', 'exit 137', 'docker run x', 'cd /work && kill 12', 'npm test; exit 137', 'bash -c "kill -9 1"', '(sleep 1; killall node)', 'sudo -n docker run x', 'A=1 timeout 5 x',
    '/usr/bin/timeout 5 x', 'npm test\nkill 12', 'if true; then kill 12; fi', 'node -e "process.kill(process.pid, \'SIGKILL\')"',
    'python3 -c "import os; os.kill(os.getpid(), 9)"', 'node -e "process.kill(process.pid, 9)"', 'python3 -c "import sys; sys.exit(137)"', 'node -e "process.exit( 137 )"', 'exit $((128+9))', 'trap -s sigkill x',
    'if timeout 5 x; then y; fi', 'while ! timeout 5 x; do y; done', 'until docker ps; do sleep 1; done', '! timeout 5 x', 'busybox timeout 5 x', 'setsid kill 12', 'nice -n 5 timeout 5 x', 'command kill 12', 'doas kill 12',
    'sudo -u root kill 12', 'env -u X A=1 timeout 5 x', 'pgrep x | xargs -r -n 1 kill -9', 'docker-compose up']) assert.equal(endsItself(command), true, command);
  for (const command of ['npm test', 'git status', 'node build.mjs', 'git log --grep timeout', 'curl --connect-timeout 5 https://example.com', 'grep -n 137 a.txt', 'cat docker/readme.md', 'docker-lint a', 'npm run kill-port', './timeout.sh',
    'git log --grep=timeout', 'npm run build:docker', 'cat a/kill/readme.md', '[ "$a" != timeout ]', 'exit 1', 'exit 1370', 'python3 -c "print(137)"', 'node skill.mjs --kill', 'xargs -n 1 echo']) assert.equal(endsItself(command), false, command);
  const since = performance.now();
  for (const long of ['\n ', 'time -a ', 'xargs -n 1 ', '"a=', ';/a', 'exit ']) assert.equal(endsItself(long.repeat(20_000)), false);
  for (const word of ['env -', 'if -x ', 'xargs -n ', 'time -a -']) assert.equal(endsItself(word + 'a'.repeat(100_000)), false);
  assert.ok(performance.now() - since < 2000, 'a long command costs its length, not its square (blank lines alone took 1 s and more)');
});

test('a lost program is found by its lease\'s owner, not an older end nor another\'s', async () => {
  const p = phone();
  p.programs.ended(null, 'SIGKILL', 'claude:run_old');
  p.pass(10);
  const since = p.now();
  p.programs.ended(null, 'SIGKILL', 'claude:run_b');
  assert.equal(await p.programs.lost(turnOwners('run_b', 'acc_b'), since), true);
  assert.equal(await p.programs.lost(turnOwners('run_old', 'acc_b'), since), false);
  p.programs.ended(null, 'SIGKILL', 'claude-usage:acc_a'); // a look at the account's limits, no turn
  assert.equal(await p.programs.lost(turnOwners('run_a', 'acc_a'), since), false);
  p.programs.ended(null, 'SIGKILL', 'codex:acc_a');
  assert.equal(await p.programs.lost(turnOwners('run_a', 'acc_a'), since), true);
});

test('a Stop after the command itself has ended takes what it left behind, never a process that has its number now', () => {
  const left = phone();
  left.add(21, 1, 20, 'm1'); left.add(22, 1, 22, 'm1'); // 20 has ended: one is still in its group, one took its own
  left.programs.kill(20, 'm1', true);
  assert.deepEqual(left.left(), [5, PROOT, RUNTIME]);
  const reused = phone();
  reused.add(20, RUNTIME, 20, 'm2'); reused.add(21, 20, 20, 'm2'); reused.add(22, 1, 22, 'm1');
  reused.programs.kill(20, 'm1', true);
  assert.deepEqual(reused.left(), [5, PROOT, RUNTIME, 20, 21]);
});

test('the person hears of it only when it keeps happening, once a day', () => {
  const p = phone();
  const end = () => { p.programs.ended(null, 'SIGKILL'); return p.programs.tellPerson(); };
  for (let i = 1; i < OFTEN; i++) assert.equal(end(), false);
  p.pass(61 * 60_000); // the earlier ones are over an hour old
  for (let i = 1; i < OFTEN; i++) assert.equal(end(), false);
  assert.equal(end(), true);
  assert.equal(end(), false);
  p.pass(25 * 60 * 60_000);
  for (let i = 1; i < OFTEN; i++) assert.equal(end(), false);
  assert.equal(end(), true);
});

function supervised(p: ReturnType<typeof phone>) {
  let pid = 100;
  const started: Array<{ child: EventEmitter & { pid: number; exitCode: number | null }; env?: NodeJS.ProcessEnv }> = [];
  const spawn = ((_command: string, _args: string[], options: { env?: NodeJS.ProcessEnv }) => {
    const child = Object.assign(new EventEmitter(), { pid: ++pid, exitCode: null as number | null, stdin: null, stdout: null, stderr: null, kill: () => true });
    p.add(child.pid, RUNTIME, child.pid, options.env?.[PROGRAM_MARK]);
    started.push({ child, env: options.env });
    return child;
  }) as unknown as SupervisorDeps['spawn'];
  return { supervisor: new Supervisor({ spawn, phone: p.programs, killTree: async () => { assert.fail('a PC\'s way to end a tree'); } }), started };
}

test('a lease\'s Stop ends what took a group of its own, and is never told as Android\'s', async () => {
  const p = phone([101]);
  const { supervisor, started } = supervised(p);
  const lease = supervisor.spawn({ command: 'claude', args: [], owner: 'claude:run_a' });
  const mark = started[0].env?.[PROGRAM_MARK];
  assert.ok(mark, 'marked in its environment');
  p.add(200, 101, 200, mark); p.add(201, 1, 201, mark);
  const since = p.now();
  await lease.release();
  assert.deepEqual(p.left(), [5, PROOT, RUNTIME]);
  started[0].child.emit('exit', null, 'SIGKILL');
  assert.equal(await p.programs.lost(turnOwners('run_a', 'acc_a'), since), false);
});

test('what a program leaves behind when it ends by itself goes too, also after one that carried no turn; adb\'s server stays', async () => {
  const p = phone();
  const { supervisor, started } = supervised(p);
  supervisor.spawn({ command: 'codex', args: ['app-server'], owner: 'codex:acc_a' }); // it only reads the model list
  p.add(200, 101, 200, started[0].env?.[PROGRAM_MARK]); p.add(201, 200, 200, started[0].env?.[PROGRAM_MARK]); // the git that fetches its plugins
  supervisor.spawn({ command: 'adb', args: ['devices'], owner: 'adb', kind: 'light', leavesServer: true });
  p.add(300, 1, 300, started[1].env?.[PROGRAM_MARK]);
  for (const { child } of started) { p.gone(child.pid); child.exitCode = 0; child.emit('exit', 0, null); }
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(p.left(), [5, PROOT, RUNTIME, 300]);
});

test('an idle Codex or ACP program goes after two minutes on a phone; a PC keeps its own time', (t) => {
  const temp = mkdtempSync(path.join(tmpdir(), 'phone-idle-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const idle = (onPhone: boolean) => {
    const deps = { supervisor: {}, finder: {}, paths: { temp, data: temp }, version: '1.0.0', apiKey: async () => undefined, onPhone };
    const engines = createEngineRegistry(deps as unknown as Parameters<typeof createEngineRegistry>[0]);
    return (['codex', 'acp'] as const).map((id) => (engines.get(id) as unknown as { deps: { idleMs?: number } }).deps.idleMs);
  };
  assert.deepEqual(idle(true), [PHONE_IDLE_MS, PHONE_IDLE_MS]);
  assert.deepEqual(idle(false), [undefined, undefined]);
});

test('a lease Android ends is known by its owner, and killAll leaves nothing', async () => {
  const p = phone();
  const { supervisor, started } = supervised(p);
  supervisor.spawn({ command: 'claude', args: [], owner: 'claude:run_a' });
  p.gone(101);
  started[0].child.emit('exit', null, 'SIGKILL');
  assert.equal(await p.programs.lost(turnOwners('run_a', 'acc_a'), p.now() - 1), true);
  p.add(300, 1); // an earlier command's rest
  await supervisor.killAll();
  assert.deepEqual(p.left(), [5, PROOT, RUNTIME]);
});
