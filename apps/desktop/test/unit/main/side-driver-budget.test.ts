// B1 (review of PR #69, 01.12.2026): a hand-like pointer takes 1.5–2.5 s per click, so an act of 20 clicks at the Slow
// pace outlasted the runtime's wait for the side browser – the runtime reported a timeout while main went on clicking,
// and an agent that sent the batch again clicked twice. An act now starts no step after SIDE_ACT_BUDGET_MS and answers
// with the steps done; the agent's text says how many ran and that only the rest is to be sent again.
// Owns: these checks. Never: the motion model's own timings (pointer-human tests) or a real page (fakes, injected clock).

import { after, afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { SideDriver } from '../../../src/main/side-driver/driver.ts';
import { browserTools } from '../../../src/runtime/browser/tools.ts';
import { SIDE_ACT_BUDGET_MS, SIDE_CALL_MAX_MS, SIDE_WAIT_MAX_MS, type SideBrowserCall, type SideBrowserResult } from '../../../src/shared/model/side-browser.ts';
import { seededRandom } from '../../../src/shared/model/pointer-motion.ts';
import { FakeContents, checkoutTree, fakeBrowser, pageHandlers } from './side-driver-fakes.ts';
import { cleanupB055, scriptBrowser, textOf, toolCtx } from '../browser/b055-fakes.ts';

after(cleanupB055);
// every move takes another seed (freshSeed uses Math.random): a fixed stream here, so the counts and times repeat
beforeEach(() => { mock.method(Math, 'random', seededRandom(1)); });
afterEach(() => mock.restoreAll());

const agent = { id: 'ag_ada', name: 'Ada' };
// two buttons in opposite corners of a 1000×800 page: every click travels ~850 px
const quads = { 20: [100, 100, 180, 100, 180, 132, 100, 132], 24: [820, 640, 900, 640, 900, 672, 820, 672] };
const twenty = Array.from({ length: 20 }, (_, i) => ({ action: 'click' as const, ref: i % 2 ? 's20' : 's24' }));
/** What the runtime waited for one side call before B1 (host-electron.ts: SIDE_WAIT_MAX_MS + 15 s). */
const OLD_WAIT_MS = SIDE_WAIT_MAX_MS + 15_000;

function setup() {
  const clock = { now: 1_000_000 };
  const contents = new FakeContents(clock);
  pageHandlers(contents.debugger, { tree: checkoutTree(), quads });
  const browser = fakeBrowser({ 'web-1': contents });
  const driver = new SideDriver({
    browser: () => browser, pointer: () => undefined, person: () => ({ kind: 'person', id: 'owner', name: 'Lukas' }),
    now: () => clock.now, sleep: async (ms) => { clock.now += ms; },
  });
  driver.tab('web-1', contents as never);
  return { dbg: contents.debugger, driver, clock };
}

const presses = (dbg: ReturnType<typeof setup>['dbg']) => dbg.named('Input.dispatchMouseEvent').filter((call) => call.params.type === 'mousePressed');

test('20 hand-like clicks at the Slow pace: no step starts after the budget, the act answers in time with the steps done', async (t) => {
  const { driver, dbg, clock } = setup();
  const start = clock.now;
  const out = await driver.call({ action: 'act', agent, pace: 1.5, steps: twenty });
  const took = clock.now - start;
  t.diagnostic(`${out.done} of 20 steps in ${took} ms`);
  assert.equal(out.timeUp, true, `the batch stopped itself (done ${out.done}, ${took} ms)`);
  assert.equal(out.ok, false, 'not every step ran, so it is no success');
  assert.ok(out.done! >= 10 && out.done! < 20, `a part ran (${out.done} of 20)`);
  assert.equal(presses(dbg).length, out.done, 'every step it counts pressed once, none after it');
  const begun = dbg.named('DOM.resolveNode'); // each click begins by resolving its element
  assert.equal(begun.length, out.done, 'no step began that it does not count');
  assert.ok(begun.at(-1)!.at - start < SIDE_ACT_BUDGET_MS, 'the last step began inside the budget');
  assert.ok(took < OLD_WAIT_MS && took < SIDE_CALL_MAX_MS, `the answer comes before the runtime stops waiting (${took} ms)`);
  const n = out.done!;
  assert.equal(out.error, `The time for one call was up, so steps ${n + 1}–20 did not start – steps 1–${n} ran; send only steps ${n + 1}–20 again.`);
  assert.ok(out.changes !== undefined || out.text !== undefined, 'what changed comes with it, like any act that ran steps');
});

test('a batch inside the budget is not cut: 20 instant clicks all run, two clicks at the slowest pace too', async () => {
  const { driver } = setup();
  const quick = await driver.call({ action: 'act', agent, motion: 'instant', steps: twenty });
  assert.deepEqual([quick.ok, quick.done, quick.timeUp], [true, 20, undefined]);
  const { driver: slow, clock } = setup();
  const start = clock.now;
  const one = await slow.call({ action: 'act', agent, pace: 4, steps: [{ action: 'click', ref: 's24' }, { action: 'click', ref: 's20' }] });
  assert.deepEqual([one.ok, one.done, one.timeUp], [true, 2, undefined], `two slow clicks fit (${clock.now - start} ms)`);
});

test('the whole way: main stops the batch, the runtime tells the agent how many ran and to send only the rest', async () => {
  const { driver } = setup();
  const { browser } = scriptBrowser();
  const tools = browserTools(browser);
  // the host bridge carries the answer as a message (JSON), the person's setting brings the Slow pace
  const t = toolCtx({ side: async (call: SideBrowserCall) => JSON.parse(JSON.stringify(await driver.call(call))) as SideBrowserResult });
  (t.services as unknown as { settings: unknown }).settings = { get: () => ({ pointer: { pace: 1.5 } }) };
  const batch = tools.find((entry) => entry.name === 'browser.batch')!;
  const out = await batch.run({ where: 'global', steps: twenty }, t.ctx);
  const call = t.sideCalls.at(-1)!;
  assert.equal(call.pace, 1.5, 'the setting reached the side browser');
  const done = (out.structured as { done: number }).done;
  assert.ok(done > 0 && done < 20, `a part ran (${done})`);
  assert.deepEqual(out.structured, { url: 'https://shop.example/cart', tab: 'web-1', done, total: 20, timeUp: true });
  assert.notEqual(out.isError, true, 'steps ran: no error for the whole call');
  const head = textOf(out).split('\n')[0]!;
  const summary = done % 2 ? 'click element s20' : 'click element s24';
  assert.equal(head, `Batch: ${done} of 20 steps done – stopped before step ${done + 1} (${summary}) because one call's time was up: steps ${done + 1}–20 did not run. Steps 1–${done} ran and must not be sent again; send only steps ${done + 1}–20 as a new batch.`);
  assert.doesNotMatch(textOf(out), /failed/, 'nothing failed: the rest never started');
  // a sending step among those that ran leaves the outside effect open; one among those that never started did not happen
  const sentFirst = await batch.run({ where: 'global', steps: twenty.map((step, i) => (i === 0 ? { ...step, submit: true } : step)) }, t.ctx);
  assert.deepEqual(sentFirst.effect, { status: 'unknown' }, 'step 1 sent: it may have happened');
  const sentLast = await batch.run({ where: 'global', steps: twenty.map((step, i) => (i === 19 ? { ...step, submit: true } : step)) }, t.ctx);
  assert.deepEqual(sentLast.effect, { status: 'failed' }, 'step 20 never started');
});

test('a started submit that runs out of time after its first click is not journaled as failed', async () => {
  const { driver, dbg, clock } = setup();
  const { browser } = scriptBrowser();
  const until = clock.now + 200;
  dbg.handlers['Input.dispatchMouseEvent'] = (params) => {
    if (params.type === 'mousePressed') clock.now = until;
    return {};
  };
  const ctx = toolCtx({ side: async (call: SideBrowserCall) => driver.call({ ...call, until }) });
  const act = browserTools(browser).find((entry) => entry.name === 'browser.act')!;
  const out = await act.run({ where: 'global', motion: 'instant', action: 'double_click', x: 50, y: 50, submit: true }, ctx.ctx);
  assert.equal(presses(dbg).length, 1, 'the first click can already have an outside effect');
  assert.equal(out.isError, true, 'the step did not finish');
  assert.deepEqual(out.effect, { status: 'unknown' });
});
