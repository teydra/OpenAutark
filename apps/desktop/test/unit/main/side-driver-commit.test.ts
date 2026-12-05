// Browser-Ask in the person's browser (Konrad 05.12.2026) against the fake DevTools debugger: `describe` reads what one step's
// element is and runs nothing; a step carrying `expect` (the role and name the person agreed to) clicks, types or presses only
// while its element still reads like that – else nothing happens and the batch stops with one sentence; the call validation
// of both fields. The page's own answer is the test's: the in-page reader itself is tested in browser/commit-target.test.ts.
// Owns: these assertions. Never: a real page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SideDriver } from '../../../src/main/side-driver/driver.ts';
import { checkCall } from '../../../src/main/side-driver/validate.ts';
import type { TargetRead } from '../../../src/shared/model/commit-target.ts';
import { FakeContents, checkoutTree, fakeBrowser, pageHandlers } from './side-driver-fakes.ts';

const agent = { id: 'ag_ada', name: 'Ada' };
const PAY: TargetRead = { role: 'button', name: 'Pay', url: 'https://shop.example/cart', inForm: true, formHasText: false, formHasPayment: true, textHash: '', preview: '' };

/** A tab whose element reads as `state.read` – for a node (callFunctionOn) and for the focused element or a point (evaluate in the driver's world). */
function setup(state: { read: TargetRead | null } = { read: PAY }) {
  const clock = { now: 1_000_000 };
  const contents = new FakeContents(clock);
  pageHandlers(contents.debugger, { tree: checkoutTree() });
  const dbg = contents.debugger;
  const base = { evaluate: dbg.handlers['Runtime.evaluate']!, call: dbg.handlers['Runtime.callFunctionOn']! };
  dbg.handlers['Runtime.evaluate'] = (p) => (String(p.expression).includes('const sha256') ? { result: { value: state.read } } : base.evaluate(p));
  dbg.handlers['Runtime.callFunctionOn'] = (p) => (String(p.functionDeclaration).includes('const sha256') ? { result: { value: state.read } } : base.call(p));
  const browser = fakeBrowser({ 'web-1': contents });
  const driver = new SideDriver({
    browser: () => browser, pointer: () => undefined, person: () => ({ kind: 'person', id: 'owner', name: 'Lukas' }),
    now: () => clock.now, sleep: async (ms) => { clock.now += ms; },
  });
  driver.tab('web-1', contents as never);
  return { dbg, driver, state, presses: () => dbg.named('Input.dispatchMouseEvent').filter((call) => call.params.type === 'mousePressed').length };
}

test('describe reads the step\'s element and does nothing: no mouse, no key, no text', async () => {
  const { driver, dbg, presses } = setup();
  await driver.call({ action: 'snapshot', agent });
  const out = await driver.call({ action: 'describe', agent, steps: [{ action: 'click', ref: 's24' }] });
  assert.equal(out.ok, true, out.error);
  assert.deepEqual(out.target, PAY);
  assert.equal(presses(), 0);
  assert.equal(dbg.named('Input.dispatchKeyEvent').length + dbg.named('Input.insertText').length, 0);
  assert.equal(dbg.named('Input.dispatchMouseEvent').length, 0, 'not even a mouse move');
});

test('describe of a key press with no element reads the focused element; nothing focused is null', async () => {
  const { driver, state } = setup({ read: { ...PAY, role: 'textbox', name: 'Message', focusEditable: true } });
  const focused = await driver.call({ action: 'describe', agent, steps: [{ action: 'press', key: 'Enter' }] });
  assert.equal(focused.ok, true, focused.error);
  assert.equal(focused.target?.role, 'textbox');
  state.read = null;
  const none = await driver.call({ action: 'describe', agent, steps: [{ action: 'press', key: 'Enter' }] });
  assert.deepEqual([none.ok, none.target], [true, null]);
});

test('a click with expect clicks when the element still reads as agreed – exactly once', async () => {
  const { driver, presses } = setup();
  await driver.call({ action: 'snapshot', agent });
  const out = await driver.call({ action: 'act', agent, motion: 'instant', steps: [{ action: 'click', ref: 's24', expect: { role: 'button', name: 'Pay' } }] });
  assert.equal(out.ok, true, out.error);
  assert.equal(out.done, 1);
  assert.equal(presses(), 1);
});

test('the element changed after the person agreed (another name): nothing is clicked, the batch stops with one sentence', async () => {
  const { driver, state, presses } = setup();
  await driver.call({ action: 'snapshot', agent });
  state.read = { ...PAY, name: 'Delete account' };
  const out = await driver.call({ action: 'act', agent, motion: 'instant', steps: [{ action: 'click', ref: 's24', expect: { role: 'button', name: 'Pay' } }, { action: 'click', ref: 's24' }] });
  assert.equal(out.ok, false);
  assert.equal(out.done, 0);
  assert.match(out.error!, /not what the person agreed to any more \(it was "button Pay", it is "button Delete account"\) – nothing was done/);
  assert.equal(presses(), 0, 'no click, and none for the step after it');
});

test('a key press or typing with expect checks the focused element first; no focus is a refusal too', async () => {
  const { driver, dbg, state } = setup({ read: { ...PAY, role: 'textbox', name: 'Message' } });
  const typed = await driver.call({ action: 'act', agent, steps: [{ action: 'press', key: 'Enter', expect: { role: 'textbox', name: 'Message' } }] });
  assert.equal(typed.ok, true, typed.error);
  assert.equal(dbg.named('Input.dispatchKeyEvent').length, 2);
  dbg.calls = [];
  state.read = { ...PAY, role: 'textbox', name: 'Search' };
  const moved = await driver.call({ action: 'act', agent, steps: [{ action: 'type', value: 'hello\n', expect: { role: 'textbox', name: 'Message' } }] });
  assert.equal(moved.ok, false);
  assert.match(moved.error!, /it was "textbox Message", it is "textbox Search"/);
  state.read = null;
  const none = await driver.call({ action: 'act', agent, steps: [{ action: 'press', key: 'Enter', expect: { role: 'textbox', name: 'Message' } }] });
  assert.match(none.error!, /it is nothing/);
  assert.equal(dbg.named('Input.dispatchKeyEvent').length, 0);
  assert.equal(dbg.named('Input.insertText').length, 0);
});

test('a step without expect is as before: no read of the element', async () => {
  const { driver, dbg, presses } = setup();
  await driver.call({ action: 'snapshot', agent });
  dbg.calls = [];
  const out = await driver.call({ action: 'act', agent, motion: 'instant', steps: [{ action: 'click', ref: 's24' }] });
  assert.equal(out.ok, true);
  assert.equal(presses(), 1);
  assert.ok(!dbg.named('Runtime.callFunctionOn').some((call) => String(call.params.functionDeclaration).includes('const sha256')));
});

test('validation: describe takes exactly one step; expect is { role, name } of bounded texts', () => {
  const call = (extra: Record<string, unknown>) => checkCall({ agent, ...extra });
  assert.ok('call' in call({ action: 'describe', steps: [{ action: 'click', ref: 's1' }] }));
  assert.match((call({ action: 'describe', steps: [] }) as { error: string }).error, /step/i);
  assert.match((call({ action: 'describe', steps: [{ action: 'click', ref: 's1' }, { action: 'click', ref: 's2' }] }) as { error: string }).error, /one step|exactly one/i);
  const ok = call({ action: 'act', steps: [{ action: 'click', ref: 's1', expect: { role: 'button', name: 'Pay' } }] }) as { call: { steps: Array<{ expect?: unknown }> } };
  assert.deepEqual(ok.call.steps[0]!.expect, { role: 'button', name: 'Pay' });
  assert.match((call({ action: 'act', steps: [{ action: 'click', ref: 's1', expect: 'Pay' }] }) as { error: string }).error, /expect must be/);
  assert.match((call({ action: 'act', steps: [{ action: 'click', ref: 's1', expect: { role: 'b'.repeat(41), name: 'x' } }] }) as { error: string }).error, /expect\.role/);
  assert.match((call({ action: 'act', steps: [{ action: 'click', ref: 's1', expect: { role: 'button', name: 'x'.repeat(301) } }] }) as { error: string }).error, /expect\.name/);
});
