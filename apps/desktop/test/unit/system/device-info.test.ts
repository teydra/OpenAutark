// What is low on this PC (system/device-info.ts) is told once, into the turns at work only, and again only after it was fine
// for RECOVER_MS; a reading that fails says nothing.
// Owns: these assertions only. Never: this PC's real numbers in an asserted text.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { CHECK_MS, DeviceInfo, RECOVER_MS, deviceHint, diskSpace } from '../../../src/runtime/system/device-info.ts';
import type { PowerEvent } from '../../../src/shared/api/host-bridge.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import { agent } from '../chat/harness.ts';
import { flush, openWakes, setup as dispatcherSetup } from '../dispatcher/fakes.ts';
import { recordingBus } from '../store/helpers.ts';
import { addAppNote, closeAppNotes, openAppNotes, takeAppNotes } from '../../../src/runtime/agents/app-notes.ts';

const GB = 1024 ** 3;

function setup(t: TestContext, platform: NodeJS.Platform = 'win32') {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const pc = { ram: 6 * GB, disk: 120 * GB as number | undefined, commit: undefined as number | undefined, pressured: false };
  const runs: Array<{ agentId: string; runId: string; queued?: 'memory' }> = [];
  const told: Array<{ runId: string; text: string }> = [];
  const warns: string[] = [];
  const { bus } = recordingBus();
  let now = 0;
  let reads = 0;
  let power: (event: PowerEvent) => void = () => undefined;
  const info = new DeviceInfo({
    dir: platform === 'win32' ? 'C:\\Users\\Ada\\Autark' : '/home/ada/autark', platform, bus,
    readings: { available: () => { reads++; return pc.ram; }, commit: () => pc.commit, pressured: () => pc.pressured },
    disk: () => (pc.disk === undefined ? undefined : { free: pc.disk, total: 237 * GB }), totalMemory: () => 12 * GB,
    onPower: (listener) => { power = listener; return () => { power = () => undefined; }; },
    runs: () => runs, tell: async (_agentId, runId, text) => { told.push({ runId, text }); },
    log: { warn: (message) => { warns.push(message); } }, now: () => now,
  });
  info.start();
  t.after(() => info.stop());
  return {
    pc, info, warns, runs, power: (event: PowerEvent) => power(event), reads: () => reads,
    /** These turns are at work now. */
    work: (...ids: string[]) => {
      runs.splice(0, runs.length, ...ids.map((runId) => ({ agentId: `ag_${runId}`, runId })));
      bus.emit('agent.activity', { active: runs.map((run) => ({ ...run, note: '', startedAt: 0 })) });
    },
    /** The next checks; what they told. */
    pass: (ms = CHECK_MS) => {
      const from = told.length;
      for (let gone = 0; gone < ms; gone += CHECK_MS) { now += CHECK_MS; t.mock.timers.tick(CHECK_MS); }
      return told.slice(from);
    },
  };
}

test('a disk that turns low is told once to every turn at work, and again only after it was fine for a while', (t) => {
  const f = setup(t);
  f.work('a', 'b');
  assert.deepEqual(f.pass(), [], 'all fine');
  f.pc.disk = 1.9 * GB;
  const text = "(Autark) This PC has only 1.9 GB free on C:. I make room from temp files, caches and build output, never from anyone's work or data.";
  assert.deepEqual(f.pass(), [{ runId: 'a', text }, { runId: 'b', text }]);
  assert.deepEqual(f.warns, ['device low'], 'the log hears it too: STATUS.md is written again');
  f.pc.disk = 0.4 * GB;
  assert.deepEqual(f.pass(RECOVER_MS), [], 'lower still: told once');
  f.pc.disk = 2.5 * GB;
  f.pass(2 * RECOVER_MS);
  f.pc.disk = 1.9 * GB;
  assert.deepEqual(f.pass(), [], 'above the low limit but never fine: not recovered');
  f.pc.disk = 3 * GB;
  f.pass(RECOVER_MS - CHECK_MS);
  f.pc.disk = 1.9 * GB;
  assert.deepEqual(f.pass(), [], 'fine, but not for long enough');
  f.pc.disk = 3 * GB;
  assert.deepEqual(f.pass(RECOVER_MS + CHECK_MS), [], 'recovery itself says nothing');
  f.pc.disk = 1.9 * GB;
  assert.equal(f.pass().length, 2, 'recovered, then low again: told again');
});

test('memory: RAM, Windows\' commit or the system\'s own pressure signal; values that swing around the limit are told once', (t) => {
  const f = setup(t);
  f.work('a');
  f.pc.ram = 0.9 * GB;
  assert.deepEqual(f.pass().map((note) => note.text), ['(Autark) This PC has only 0.9 GB of RAM free. I run heavy steps one after another until it is back.']);
  for (let i = 0; i < 20; i++) {
    f.pc.ram = (i % 2 ? 0.8 : 2) * GB;
    assert.deepEqual(f.pass(), [], 'swings every check');
  }
  f.pc.ram = 6 * GB;
  f.pass(RECOVER_MS + CHECK_MS);
  f.pc.commit = 0.8 * GB;
  assert.match(f.pass()[0].text, /This PC has only 0\.8 GB left of RAM plus page file\./);
  f.pc.commit = 5 * GB;
  f.pass(RECOVER_MS + CHECK_MS);
  f.pc.pressured = true;
  assert.match(f.pass()[0].text, /This PC reports memory pressure\./);
});

test('nobody is woken and nothing is read while no turn runs; what is low at the start is in the turn\'s line, no alert', (t) => {
  const f = setup(t);
  f.pc.disk = 1 * GB;
  assert.deepEqual(f.pass(RECOVER_MS), []);
  assert.equal(f.reads(), 0, 'idle: no reading');
  f.work('a');
  assert.deepEqual(f.pass(RECOVER_MS), [], 'low since before the turn');
  assert.match(deviceHint(f.info.read()), /only 1\.0 GB free on C:/);
  f.work();
  const before = f.reads();
  f.pass(RECOVER_MS);
  assert.equal(f.reads(), before, 'idle again');
});

test('a turn held at the memory gate is not told: it has no prompt yet', (t) => {
  const f = setup(t);
  f.work('a', 'b');
  f.runs[1].queued = 'memory';
  f.pc.ram = 0.5 * GB;
  assert.deepEqual(f.pass().map((note) => note.runId), ['a']);
});

test('through the real dispatcher: the alert is an app note for the running turn – never steered in as a person\'s line, no second turn, nothing woken', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const h = dispatcherSetup();
  Object.assign(h.services, { splits: { turnFor: () => ({ splitId: 'sp_1', groupId: 'sg_1', idx: 1, of: 1, title: 'Part', parentRunId: 'run_old', parentThread: 'ch_x', context: 'brief', firstTurn: true }), inputFor: () => [], get: () => undefined, onSplitRunEnd: () => {}, afterParentTurn: () => {}, stop: () => 0 } });
  h.org.add(agent('ag_tom', 'Tom'));
  let free = 120 * GB;
  const info = new DeviceInfo({
    dir: 'C:\\data', platform: 'win32', bus: h.services.bus, onPower: () => () => undefined, log: { warn() {} }, now: () => 0,
    readings: { available: () => 6 * GB, commit: () => undefined, pressured: () => false }, disk: () => ({ free, total: 237 * GB }),
    runs: () => h.dispatcher.activity(), tell: async (_agentId, runId, text) => addAppNote(runId, text), // as compose/services.ts
  });
  info.start();
  t.after(() => info.stop());
  h.dispatcher.start();
  h.dispatcher.startSplit({ agentId: 'ag_tom', splitId: 'sp_1' });
  await flush();
  const steered: string[] = [];
  const { runId } = h.executor.last().request;
  h.executor.last().request.control.engine = { id: 'claude', steer: async (_runId: string, text: string) => { steered.push(text); return true; } } as unknown as Engine;
  openAppNotes(runId); // the attempt's queue (turn-attempt.ts)
  t.after(() => closeAppNotes(runId));
  free = 1.9 * GB;
  t.mock.timers.tick(2 * CHECK_MS);
  await flush();
  assert.deepEqual(takeAppNotes(runId), ["(Autark) This PC has only 1.9 GB free on C:. I make room from temp files, caches and build output, never from anyone's work or data."]);
  assert.deepEqual(steered, []);
  assert.equal(h.executor.calls.length, 1);
  assert.equal(openWakes(h.db).length, 0);
  h.executor.last().finish();
  await flush();
});

test('a disk that cannot be read is neither low nor recovered; a failing reading stops nothing', (t) => {
  const f = setup(t);
  f.work('a');
  f.pc.disk = undefined;
  assert.deepEqual(f.pass(), []);
  f.pc.disk = 1 * GB;
  assert.equal(f.pass().length, 1);
  f.pc.disk = undefined;
  f.pass(2 * RECOVER_MS);
  f.pc.disk = 1 * GB;
  assert.deepEqual(f.pass(), []);
  assert.equal(diskSpace('/no/such/folder/anywhere'), undefined);
  const here = diskSpace(process.cwd());
  assert.ok(here && here.total > 0 && here.free <= here.total);
});
