// 0.3.29 (task_ks3th4t1): a watched side tab's pictures reach a viewer as the rectangles that changed. Main numbers each picture it
// passes on (seq) and may attach the one changed rectangle (patch, base = the picture before); the runtime chains them by stamp
// (side-patches.ts) and answers a pull that asks (`patches`) with the chain from the picture the viewer named, when that is
// clearly smaller than the whole picture – else with the whole picture as before. Any break (a patch whose base is not the
// picture held, another size, a picture without a patch) starts the chain anew.
// Owns: these assertions only. Never: real timers, Electron or a socket.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SideViews, sideCaller, sidePullOf } from '../../../src/runtime/browser/side-view.ts';
import { PatchLog, MAX_STEPS } from '../../../src/runtime/browser/side-patches.ts';
import type { PullTimers } from '../../../src/runtime/browser/view-pull.ts';
import type { SideCastUpdate, SideFrame } from '../../../src/shared/model/side-view.ts';

const TAB = 'web-aaaa';
const tick = () => new Promise((resolve) => setImmediate(resolve));

function clock(): PullTimers & { advance(ms: number): Promise<void> } {
  let now = 10_000;
  let seq = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  return {
    now: () => now,
    set: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: now + ms }); return id; },
    clear: (id) => { timers.delete(id as number); },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at;
        timers.delete(next[0]);
        next[1].fn();
        await tick();
      }
      now = end;
      await tick();
    },
  };
}

const WHOLE = 'W'.repeat(1000); // a whole picture's characters
const small = (n: number) => `p${n}`.padEnd(40, '.');

function rig() {
  const timers = clock();
  const host = { cast: async () => ({ ok: true as const, page: { url: 'https://site.example/', title: 'Site', back: false, forward: false, loading: false } }), input: async () => ({ ok: true as const }), nav: async () => ({ ok: true as const }) };
  const views = new SideViews({ host: () => host, pc: () => 'office-pc', timers });
  let seq = 0;
  /** A picture main passed on: the next number, with a patch whose base is `base` (default: the number before). */
  const send = (data: string, patch?: { data: string; x?: number; base?: number; width?: number }, size = { deviceWidth: 412, deviceHeight: 780 }) => {
    seq += 1;
    const frame: NonNullable<SideCastUpdate['frame']> = { data, seq, meta: { ...size, offsetTop: 0, pageScaleFactor: 1, zoom: 1 } };
    if (patch) frame.patch = { base: patch.base ?? seq - 1, x: patch.x ?? 32, y: 0, width: patch.width ?? 32, height: 32, data: patch.data };
    views.update({ tab: TAB, live: true, page: { url: 'https://site.example/', title: 'Site', back: false, forward: false, loading: false }, frame });
  };
  const pull = (after: { state?: number; frame?: number }, patches = true, who = 'dev_phone') =>
    views.pull(sideCaller(who), { tab: TAB, after, waitMs: 1000, ...(patches ? { patches: true as const } : {}) }, new AbortController().signal);
  const first = async (data = WHOLE) => {
    const start = await pull({});
    send(data);
    return pull({ state: start.state.at });
  };
  return { timers, views, send, pull, first };
}

test('a viewer that has the picture before gets only the rectangle; the others get the whole picture', async () => {
  const r = rig();
  const one = await r.first();
  assert.equal(one.frame?.data, WHOLE);
  assert.equal(one.frame?.patches, undefined, 'the first picture is whole');
  await r.timers.advance(300);
  r.send(`${WHOLE}2`, { data: small(2) });
  const two = await r.pull({ state: one.state.at, frame: one.frame!.at });
  assert.equal(two.frame?.data, '');
  assert.deepEqual(two.frame?.patches, [{ from: one.frame!.at, at: two.frame!.at, x: 32, y: 0, width: 32, height: 32, data: small(2) }]);
  assert.deepEqual([two.frame?.width, two.frame?.height], [412, 780]);
  // the same phone's next answer waits for its frame gap on the fake clock (it hung here for want of this advance)
  await r.timers.advance(300);
  const whole = await r.pull({ state: one.state.at, frame: one.frame!.at }, false);
  assert.equal(whole.frame?.data, `${WHOLE}2`, 'a viewer that did not ask gets the whole picture');
  const fresh = await r.pull({}, true, 'new_viewer');
  assert.equal(fresh.frame?.data, `${WHOLE}2`, 'a viewer with no picture gets the whole one');
  await r.timers.advance(300);
  const lost = await r.pull({ state: one.state.at, frame: one.frame!.at - 1 });
  assert.equal(lost.frame?.data, `${WHOLE}2`, 'a picture the log does not know starts from the whole one');
});

test('a viewer a few pictures behind gets the chain in order, up to what the whole picture would cost', async () => {
  const r = rig();
  const one = await r.first();
  r.send(`${WHOLE}2`, { data: small(2) });
  await r.timers.advance(300);
  const two = await r.pull({ state: one.state.at, frame: one.frame!.at });
  r.send(`${WHOLE}3`, { data: small(3), x: 64 });
  await r.timers.advance(300);
  r.send(`${WHOLE}4`, { data: small(4), x: 96 });
  await r.timers.advance(300);
  const four = await r.pull({ state: two.state.at, frame: two.frame!.at });
  assert.deepEqual(four.frame?.patches?.map((step) => [step.x, step.data]), [[64, small(3)], [96, small(4)]]);
  assert.equal(four.frame?.patches?.[0]?.from, two.frame!.at);
  assert.equal(four.frame?.patches?.[0]?.at, four.frame?.patches?.[1]?.from, 'each step follows the one before');
  assert.equal(four.frame?.patches?.at(-1)?.at, four.frame?.at);
  // a chain that costs more than 60% of the whole picture is not worth it
  r.send(`${WHOLE}5`, { data: 'B'.repeat(700) });
  await r.timers.advance(300);
  const big = await r.pull({ state: four.state.at, frame: four.frame!.at });
  assert.equal(big.frame?.data, `${WHOLE}5`);
  assert.equal(big.frame?.patches, undefined);
});

test('a patch that does not follow the picture held, one of another size, or none at all starts the chain anew', async () => {
  const r = rig();
  const one = await r.first();
  r.send(`${WHOLE}2`, { data: small(2), base: 99 }); // main's update before it was lost
  await r.timers.advance(300);
  const two = await r.pull({ state: one.state.at, frame: one.frame!.at });
  assert.equal(two.frame?.data, `${WHOLE}2`, 'a wrong base gives no patch');
  r.send(`${WHOLE}3`, { data: small(3) });
  await r.timers.advance(300);
  const three = await r.pull({ state: two.state.at, frame: two.frame!.at });
  assert.equal(three.frame?.patches?.length, 1, 'the chain starts again with the next good patch');
  r.send(`${WHOLE}4`, { data: small(4) }, { deviceWidth: 600, deviceHeight: 780 });
  await r.timers.advance(300);
  const four = await r.pull({ state: three.state.at, frame: three.frame!.at });
  assert.equal(four.frame?.data, `${WHOLE}4`, 'a new size is the whole picture');
  r.send(`${WHOLE}5`);
  await r.timers.advance(300);
  const five = await r.pull({ state: four.state.at, frame: four.frame!.at });
  assert.equal(five.frame?.data, `${WHOLE}5`, 'a picture without a patch is the whole picture');
  r.send(`${WHOLE}6`, { data: small(6) });
  await r.timers.advance(300);
  assert.equal((await r.pull({ state: five.state.at, frame: five.frame!.at })).frame?.patches?.length, 1);
});

test('a picture identical to the one held moves the number on, so the next patch still follows', async () => {
  const r = rig();
  const one = await r.first();
  r.send(WHOLE); // the same pixels again (main sends no patch for it)
  r.send(`${WHOLE}2`, { data: small(2) });
  await r.timers.advance(300);
  const two = await r.pull({ state: one.state.at, frame: one.frame!.at });
  assert.deepEqual(two.frame?.patches?.map((step) => step.from), [one.frame!.at]);
});

test('every answer says this runtime can answer with rectangles; a pull may name patches only as true', async () => {
  const r = rig();
  assert.equal((await r.pull({}, false)).patches, true);
  assert.equal(sidePullOf({ tab: TAB, patches: true }).request.patches, true);
  assert.equal(sidePullOf({ tab: TAB }).request.patches, undefined);
  assert.equal(sidePullOf({ tab: TAB, patches: null }).request.patches, undefined);
  for (const bad of [false, 'yes', 1]) assert.throws(() => sidePullOf({ tab: TAB, patches: bad }), /patches/);
});

test('PatchLog: bounded, and it drops what cannot be trusted', () => {
  const log = new PatchLog();
  const big = 'W'.repeat(5000); // so the whole chain stays under the share of a whole picture and only the bound can refuse it
  const frame = (at: number): SideFrame => ({ tab: TAB, data: big, width: 412, height: 780, at });
  log.note({ seq: 1 }, undefined, frame(1), true);
  const last = MAX_STEPS + 5;
  for (let n = 2; n <= last; n++) log.note({ seq: n, patch: { base: n - 1, x: 0, y: 0, width: 16, height: 16, data: small(n) } }, frame(n - 1), frame(n), true);
  const few = log.slim(frame(last), last - 3)?.patches;
  assert.equal(few?.length, 3, 'a viewer three pictures behind gets three steps');
  const all = log.slim(frame(last), last - MAX_STEPS)?.patches;
  assert.equal(all?.length, MAX_STEPS, 'the oldest step the log keeps');
  assert.equal(log.slim(frame(last), last - MAX_STEPS - 1), undefined, 'one further back: the oldest steps are gone, the whole picture');
  assert.equal(log.slim(frame(last), 1), undefined);
  const bad = new PatchLog();
  bad.note({ seq: 1 }, undefined, frame(1), true);
  for (const patch of [{ base: 1, x: -1, y: 0, width: 16, height: 16, data: 'x' }, { base: 1, x: 0, y: 0, width: 0, height: 16, data: 'x' }, { base: 1, x: 0, y: 0, width: 16, height: 16, data: '' }, { base: 1, x: 0, y: 0, width: 16, height: 16, data: 'x'.repeat(300_000) }, { base: 1, x: 1.5, y: 0, width: 16, height: 16, data: 'x' }, 'text']) {
    bad.note({ seq: 2, patch }, frame(1), frame(2), true);
    assert.equal(bad.slim(frame(2), 1), undefined);
    bad.note({ seq: 1 }, undefined, frame(1), true);
  }
});
