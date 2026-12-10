import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { OpenWorkLook, stillOpen } from '../../../src/runtime/rpc/open-work.ts';
import { watchLoopLag } from '../../../src/runtime/system/loop-lag.ts';

function look(cost: number) {
  let now = 0;
  let passes = 0;
  const list = [{ agentId: 'a', open: 2 }, { agentId: 'b', open: 1 }];
  const openWork = new OpenWorkLook(() => { passes += 1; now += cost; return list; }, () => now);
  return { openWork, passes: () => passes, later: (ms: number) => { now += ms; } };
}

test('a costly open-work pass rests: a stream of activity events computes it once per rest', () => {
  const f = look(37); // measured 10.12.2026 with 175 open tasks
  for (let event = 0; event < 50; event++) { f.openWork.look(); f.later(100); }
  assert.equal(f.passes(), 4); // 5 s of events, 1.5 s rest each
  assert.ok(f.openWork.wait() > 0);
});

test('a cheap pass runs at every event', () => {
  const f = look(1);
  for (let event = 0; event < 5; event++) f.openWork.look();
  assert.equal(f.passes(), 5);
  assert.equal(f.openWork.wait(), 0);
});

test('while it rests, an agent that started working is not listed as open', () => {
  const f = look(37);
  assert.deepEqual(f.openWork.look().map((item) => item.agentId), ['a', 'b']);
  const active = [{ agentId: 'a', runId: 'run_a', note: '', startedAt: 1 }];
  assert.deepEqual(stillOpen(f.openWork.look(), active).map((item) => item.agentId), ['b']);
  assert.equal(f.passes(), 1);
});

test('the event-loop lateness is the median of the last ten ticks', () => {
  let now = 0;
  let tick = (): void => {};
  const lag = watchLoopLag(() => now, (next) => { tick = next; return () => {}; });
  const run = (lateness: number) => { now += 500 + lateness; tick(); };
  for (let i = 0; i < 4; i++) run(900);
  assert.equal(lag.ms(), undefined);
  run(900);
  assert.equal(lag.ms(), 900);
  for (let i = 0; i < 10; i++) run(i === 0 ? 7000 : 3); // one long pause does not count
  assert.equal(lag.ms(), 3);
});
