// Review of PR #69 (01.12.2026): the runtime gives up on a side-browser call after SIDE_CALL_MAX_MS, but main went on
// pressing and typing. (a) 20,000 characters typed into something that is no text field take two round trips to the page
// each – far past that limit. (b) An act now carries until when the runtime waits (`until`); nothing is pressed, turned
// or typed after it, a button held then is let go and said, and the runtime's own timeout says steps may have run.
// Owns: these checks. Never: a real page, a real clock or a real input device (fakes, injected clock, a fake port).

import { after, afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { SideDriver } from '../../../src/main/side-driver/driver.ts';
import { HostBridgeClient, createElectronHost } from '../../../src/runtime/host-electron.ts';
import { sideCall } from '../../../src/runtime/browser/side.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { seededRandom } from '../../../src/shared/model/pointer-motion.ts';
import { SIDE_ANSWER_MARGIN_MS, SIDE_CALL_MAX_MS } from '../../../src/shared/model/side-browser.ts';
import { FakeContents, checkoutTree, fakeBrowser, pageHandlers } from './side-driver-fakes.ts';
import { cleanupB055, toolCtx } from '../browser/b055-fakes.ts';

after(cleanupB055);
beforeEach(() => { mock.method(Math, 'random', seededRandom(1)); });
afterEach(() => mock.restoreAll());

const agent = { id: 'ag_ada', name: 'Ada' };
const quads = { 20: [100, 100, 180, 100, 180, 132, 100, 132], 24: [820, 640, 900, 640, 900, 672, 820, 672] };
/** What the driver takes when the call brings no limit of its own. */
const OWN_LIMIT_MS = SIDE_CALL_MAX_MS - SIDE_ANSWER_MARGIN_MS;

function setup() {
  const clock = { now: 1_000_000 };
  const contents = new FakeContents(clock);
  pageHandlers(contents.debugger, { tree: checkoutTree(), quads });
  const browser = fakeBrowser({ 'web-1': contents });
  const driver = new SideDriver({
    browser: () => browser, pointer: () => undefined, person: () => ({ kind: 'person', id: 'owner', name: 'Lukas' }),
    // time moves only once what was sent has reached the debugger, so each call carries the time it was decided at
    now: () => clock.now, sleep: (ms) => new Promise<void>((resolve) => setImmediate(() => { clock.now += ms; resolve(); })),
  });
  driver.tab('web-1', contents as never);
  return { dbg: contents.debugger, driver, clock, start: clock.now };
}
type Setup = ReturnType<typeof setup>;

const mouseCalls = (dbg: Setup['dbg'], type: string) => dbg.named('Input.dispatchMouseEvent').filter((call) => call.params.type === type);

/** The element is no text field (a canvas editor, a custom combobox), and each key event takes `ms` to be answered. */
function keyboardOnly(s: Setup, ms: number): void {
  const plain = s.dbg.handlers['Runtime.callFunctionOn']!;
  s.dbg.handlers['Runtime.callFunctionOn'] = (p) => (String(p.functionDeclaration).includes('editable')
    ? { result: { value: { editable: false, disabled: false, readonly: false, direct: false } } } : plain(p));
  s.dbg.handlers['Input.dispatchKeyEvent'] = () => { s.clock.now += ms; return {}; };
}

test('(a) 20,000 typed characters stop before the runtime gives up, and the answer says how many were sent', async (t) => {
  const s = setup();
  keyboardOnly(s, 6);
  const value = 'abcdefghij'.repeat(2000);
  const out = await s.driver.call({ action: 'act', agent, steps: [{ action: 'type', ref: 's20', value }] });
  const took = s.clock.now - s.start;
  const downs = s.dbg.named('Input.dispatchKeyEvent').filter((call) => call.params.type !== 'keyUp');
  const ups = s.dbg.named('Input.dispatchKeyEvent').filter((call) => call.params.type === 'keyUp');
  t.diagnostic(`${downs.length} of 20000 characters in ${took} ms`);
  assert.ok(took < SIDE_CALL_MAX_MS, `the answer comes before the runtime stops waiting (${took} ms)`);
  assert.ok(downs.every((call) => call.at < s.start + OWN_LIMIT_MS), 'no key goes down after the limit');
  assert.equal(ups.length, downs.length, 'every key that went down came up');
  assert.ok(downs.length > 1000 && downs.length < 20_000, `a part was typed (${downs.length})`);
  assert.equal(downs.map((call) => call.params.key).join(''), value.slice(0, downs.length), 'the first N characters, in order');
  assert.deepEqual([out.ok, out.done], [false, 0]);
  assert.equal(out.error, `The time for one call was up after sending ${downs.length} of 20000 characters. Verify what the page took before sending any more; the next unsent character is ${downs.length + 1}.`);
  assert.doesNotMatch(out.error!, /abcdefghij/, 'the typed text (it may be a secret) is not repeated');
});

test('(b) the call’s own limit ends the act: nothing is pressed after it, and the answer says what ran', async () => {
  const s = setup();
  const until = s.start + 4_000;
  const steps = Array.from({ length: 8 }, (_, i) => ({ action: 'click' as const, ref: i % 2 ? 's20' : 's24' }));
  const out = await s.driver.call({ action: 'act', agent, steps, until });
  const presses = mouseCalls(s.dbg, 'mousePressed');
  assert.ok(out.done! >= 1 && out.done! < 8, `a part ran (${out.done} of 8)`);
  assert.equal(out.ok, false);
  assert.ok(presses.every((call) => call.at < until), 'no press after the limit');
  assert.equal(mouseCalls(s.dbg, 'mouseReleased').length, presses.length, 'every press was released');
  assert.ok(mouseCalls(s.dbg, 'mouseMoved').every((call) => call.at < until), 'no move after the limit');
  assert.equal(presses.length, out.done, 'a step it does not count did not press');
  assert.match(out.error!, /The time for one call was up/);
});

test('(b) a call that arrives after its limit (main was blocked) does nothing at all', async () => {
  const s = setup();
  const out = await s.driver.call({ action: 'act', agent, until: s.start - 1, steps: [{ action: 'click', ref: 's24' }, { action: 'press', key: 'Enter' }] });
  assert.deepEqual([out.ok, out.done, out.timeUp], [false, 0, true]);
  assert.equal(out.error, 'The time for one call was up before the first step started – nothing ran.');
  assert.equal(s.dbg.named('Input.dispatchMouseEvent').length + s.dbg.named('Input.dispatchKeyEvent').length, 0, 'no input');
});

test('(b) the limit passes on the way to a text field: nothing is inserted', async () => {
  const s = setup();
  const out = await s.driver.call({ action: 'act', agent, until: s.start + 100, steps: [{ action: 'fill', ref: 's24', value: 'hello' }] });
  assert.deepEqual([out.ok, out.done], [false, 0]);
  assert.equal(s.dbg.named('Input.insertText').length, 0);
  assert.equal(out.error, 'The time for one call was up, so this step was not finished – take a snapshot before you send it again.');
});

test('(b) the limit passes while a drag holds the button: no further move, let go there and said', async () => {
  const s = setup();
  s.dbg.handlers['Input.dispatchMouseEvent'] = (p) => { if (p.type === 'mousePressed') s.clock.now = s.start + 60_000; return {}; };
  const out = await s.driver.call({ action: 'act', agent, until: s.start + 50_000, steps: [{ action: 'drag', ref: 's20', toRef: 's24' }] });
  const [press] = mouseCalls(s.dbg, 'mousePressed');
  const releases = mouseCalls(s.dbg, 'mouseReleased');
  assert.equal(s.dbg.named('Input.dispatchMouseEvent').filter((call) => call.params.type === 'mouseMoved' && call.params.buttons === 1).length, 0, 'no held move after the limit');
  assert.equal(releases.length, 1, 'the button was let go');
  assert.deepEqual([releases[0]!.params.x, releases[0]!.params.y], [press!.params.x, press!.params.y], 'where the pointer was');
  assert.equal(out.ok, false);
  assert.match(out.error!, /^The drag broke off, so it was let go early at 140,116 – something may have been dropped there\. Take a snapshot first\./);
});

test('(b) the limit passes during node resolution: do not scroll an element into view', async () => {
  const s = setup();
  const resolve = s.dbg.handlers['DOM.resolveNode']!;
  s.dbg.handlers['DOM.resolveNode'] = (params) => { s.clock.now += 50; return resolve(params); };
  const out = await s.driver.call({ action: 'act', agent, until: s.start + 20, steps: [{ action: 'scroll_into_view', ref: 's20' }] });
  assert.equal(out.ok, false);
  assert.equal(s.dbg.named('DOM.scrollIntoViewIfNeeded').length, 0);
});

test('(b) an expired scroll command does not start a fallback scroll', async () => {
  const s = setup();
  s.dbg.handlers['DOM.scrollIntoViewIfNeeded'] = () => { s.clock.now += 50; throw new Error('test scroll failed'); };
  const out = await s.driver.call({ action: 'act', agent, until: s.start + 20, steps: [{ action: 'scroll_into_view', ref: 's20' }] });
  assert.equal(out.ok, false);
  assert.equal(s.dbg.named('DOM.scrollIntoViewIfNeeded').length, 1);
  assert.ok(!s.dbg.named('Runtime.callFunctionOn').some((call) => String(call.params.functionDeclaration).includes('el.scrollIntoView')));
});

test('(b) a shortcut spanning the deadline releases its modifier without sending the main key', async () => {
  const s = setup();
  const until = s.start + 20;
  s.dbg.handlers['Input.dispatchKeyEvent'] = () => { s.clock.now += 50; return {}; };
  const out = await s.driver.call({ action: 'act', agent, until, steps: [{ action: 'press', key: 'Control+A' }] });
  assert.equal(out.ok, false);
  assert.deepEqual(s.dbg.named('Input.dispatchKeyEvent').map((call) => [call.params.key, call.params.type, call.at < until]),
    [['Control', 'rawKeyDown', true], ['Control', 'keyUp', false]]);
});

test('(b) the runtime tells main until when it waits – for an act only', async () => {
  const sent: Array<{ id: number; args: { action: string; until?: number } }> = [];
  const bridge = new HostBridgeClient({ postMessage: (message) => { sent.push(message as (typeof sent)[number]); } });
  const host = createElectronHost(bridge, { version: '0', packaged: false, resourcesDir: '', dataDir: '', executable: '' } as never);
  const before = Date.now();
  const calls = [host.sideBrowser!({ action: 'act', agent, steps: [] }), host.sideBrowser!({ action: 'find', agent, query: 'pay' })];
  const later = Date.now();
  for (const message of sent) bridge.resolve({ id: message.id, ok: true, result: { ok: true } } as never);
  await Promise.all(calls);
  const [act, find] = sent;
  assert.ok(act!.args.until! >= before + OWN_LIMIT_MS && act!.args.until! <= later + OWN_LIMIT_MS, `until ${act!.args.until}`);
  assert.equal(find!.args.until, undefined);
});

test('(b) the app gave no answer to an act: the agent hears that steps may have run', async () => {
  const t = toolCtx({ side: async () => { throw new WorkforceError('timeout', 'The app did not answer (sideBrowser).'); } });
  await assert.rejects(sideCall(t.ctx, { action: 'act', steps: [] }), (error: WorkforceError) => error.code === 'timeout'
    && error.message === 'The app did not answer (sideBrowser). Some of the steps may have run – I take a snapshot before I send any of them again.');
  await assert.rejects(sideCall(t.ctx, { action: 'snapshot' }), (error: WorkforceError) => error.message === 'The app did not answer (sideBrowser).');
});
