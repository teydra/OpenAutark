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

test('while it rests, an agent that started working is not listed as open', () => {
  const f = look(37);
  assert.deepEqual(f.openWork.look().map((item) => item.agentId), ['a', 'b']);
  const active = [{ agentId: 'a', runId: 'run_a', note: '', startedAt: 1 }];
  assert.deepEqual(stillOpen(f.openWork.look(), active).map((item) => item.agentId), ['b']);
  assert.equal(f.passes(), 1);
});
