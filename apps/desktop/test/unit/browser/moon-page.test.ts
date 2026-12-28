// The same tab as side and own use, on a recording DevTools line with the answers of the page's eyes.
// Owns: what reaches the job and what reaches the tab, including when a command stops. Never: a real browser or a real wait.

import { test } from 'node:test';
import { Script } from 'node:vm';
import { MOON_EYES } from '../../../src/shared/model/moon-eyes.ts';
import assert from 'node:assert/strict';
import type { TargetRead } from '../../../src/shared/model/commit-target.ts';
import type { MoonCall, MoonSeat } from '../../../src/shared/model/moon-call.ts';
import { MoonEngine } from '../../../src/shared/model/moon-engine.ts';
import type { EyesRead } from '../../../src/shared/model/moon-look.ts';
import { TIME_OVER } from '../../../src/shared/model/moon-permit.ts';
import { HiddenFields } from '../../../src/shared/secrets/hidden-fields.ts';
import { MoonRefused } from '../../../src/runtime/moonwalk/job-refused.ts';
import type { MoonCommand } from '../../../src/runtime/moonwalk/types.ts';
import { MoonTabPage } from '../../../src/runtime/browser/moon-page.ts';
import { commitSteps, moonGate, type MoonGate } from '../../../src/runtime/browser/moon-gate.ts';

test('the in-page script parses with the shared field reader inserted', () => {
  assert.doesNotThrow(() => new Script(MOON_EYES));
});

const url = 'https://shop.example/cart';

function tab(id = 'first') {
  const events = new Map<string, (data: any) => void>();
  const emit = (event: string, data = {}) => events.get(event)?.(data);
  const sent: { method: string; args: Record<string, unknown> }[] = [];
  const page: EyesRead = {
    title: 'Basket', url, focus: 1, lines: [['Cart: ', 0, ' ', 1]],
    items: [
      { kind: '', name: 'Pay', state: '', about: 'Basket', how: 'pay', to: '/pay' },
      { kind: 'field', name: 'Password', state: 'empty', about: '', enter: 'Submit' },
    ],
  };
  const state = {
    unchanged: true, spot: {} as object, person: false, picker: false, target: 'Pay', rev: 1,
    focused: true, moveOnKey: false, tag: 'INPUT', focusTarget: null as TargetRead | null, onProof: () => {}, onDown: () => {},
    timer: false, // the safety timer of a click ends before the browser answers
  };
  function evaluate(script: string): unknown {
    if (script === '__moon.unchanged()') return state.unchanged;
    if (script === '__moon.read()') return structuredClone(page);
    if (script === 'document.readyState') return 'complete';
    if (script === 'location.hostname') return 'shop.example';
    if (script.startsWith('__moon.rev(')) return state.rev;
    if (script.startsWith('__moon.still(')) return { rev: state.rev };
    if (script.startsWith('__moon.spot(')) return { x: 100, y: 50, top: 0, left: 0, w: 200, h: 100, ...state.spot };
    if (script.startsWith('__moon.kind(')) return { tag: state.tag, type: 'password' };
    if (script.startsWith('__moon.cursor(')) return { had: 1 };
    if (script.startsWith('__moon.holds(')) return state.focused;
    if (script.startsWith('__moon.permits(')) { state.onProof(); return null; }
    if (script.startsWith('__moon.landed(')) return null;
    if (script === 'globalThis.__moon?.end?.()') return undefined;
    if (script.includes('__moon.hand()')) return state.focusTarget;
    if (script.includes('__moon.el(')) return { role: 'button', name: state.target, url, inForm: true, formHasPayment: true, formHasText: false };
    throw new Error('unexpected script: ' + script.slice(0, 60));
  }
  const seat: MoonSeat = {
    id, hidden: new HiddenFields(), person: () => state.person,
    on: (event, listen) => { events.set(event, listen); return () => { events.delete(event); }; },
    send: async (method, args = {}) => {
      sent.push({ method, args });
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } };
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 7 };
      if (method === 'Runtime.evaluate') {
        assert.equal(args.contextId, 7);
        return { result: { value: evaluate(String(args.expression)) } };
      }
      if (method === 'Input.dispatchMouseEvent' && args.type === 'mousePressed') state.onDown();
      if (method === 'Input.dispatchMouseEvent' && args.type === 'mouseReleased' && state.picker) emit('Page.fileChooserOpened', { backendNodeId: 31 });
      if (method === 'Input.dispatchKeyEvent' && state.moveOnKey) state.focused = false;
      if (method === 'Page.handleJavaScriptDialog') emit('Page.javascriptDialogClosed');
      return {};
    },
  };
  const mouse = () => sent.filter((s) => s.method === 'Input.dispatchMouseEvent').map((s) => s.args);
  return { seat, state, sent, page, emit, mouse, events };
}

/** `way`: what happens to a call on its way to the tab. */
async function setup(human = false, gate?: MoonGate, way?: (call: MoonCall, wait: (ms: number) => void) => void) {
  const one = tab();
  let time = 0;
  const now = () => time;
  const wait = (ms: number): void => { time += ms; };
  const engine = new MoonEngine({ now, sleep: async (ms) => {
    if (ms === 1500 && !one.state.timer) return new Promise<void>(() => {}); // a safety timer racing a click, not a pause in the motion
    time += ms;
    one.state.person = false;
  } }, () => 0.75);
  const trips: MoonCall['op'][] = [];
  const page = await new MoonTabPage(async (call) => {
    trips.push(call.op);
    if (call.op === 'begin') { await engine.start(one.seat, call.human); return {}; }
    way?.(call, wait);
    return engine.run(call);
  }, { human, gate, now }).open();
  return { one, engine, page, trips, now, wait };
}

test('one look fills the loop; a change costs one settle and no extra trip to look', async () => {
  const { one, page, trips } = await setup();
  assert.deepEqual(page.order, [100, 101]);
  assert.deepEqual(page.index, { 100: 0, 101: 1 });
  assert.equal(page.focus, 101);
  assert.equal(page.kinds[101], 'field');
  assert.equal(page.names[101], 'Password');
  assert.equal(page.state[101], 'empty');
  assert.equal(page.what[100], 'Pay in "Basket"');
  assert.equal(page.how[100], 'pay');
  assert.equal(page.to[100], '/pay');
  assert.equal(page.enter[101], 'Submit');
  assert.equal(page.raw, url);
  assert.equal(page.url, url);
  assert.equal(page.ask || page.pending, false);
  assert.equal(page.dialog, null);
  one.page.items.reverse();
  one.page.lines = [[1, ' now']];
  assert.equal(await page.settle(), true);
  assert.deepEqual(await page.look(), { head: 'PAGE "Basket" shop.example/cart', lines: ['[100 Pay] now'], url });
  assert.deepEqual(page.order, [101, 100]);
  assert.deepEqual(trips, ['begin', 'look', 'settle']);
  await page.close();
  assert.equal(one.events.size, 0);
});

test('a late change without an approval prompt stops clicks and Enter before input', async () => {
  const { one, page } = await setup();
  one.state.unchanged = false;
  assert.match(String(await page.do({ do: 'press', n: 100 })), /page changed/);
  assert.match(String(await page.do({ do: 'key', keys: 'enter' })), /page changed/);
  assert.equal(one.mouse().some((m) => m.type === 'mousePressed'), false);
  assert.equal(one.sent.some((s) => s.method === 'Input.dispatchKeyEvent'), false);
  await page.close();
});

test('a closed address opens neither as the start, nor typed, nor by a link or a key on it', async () => {
  const { one, engine, now } = await setup();
  const closed = 'https://closed.example/do/post';
  one.page.items[0]!.to = closed;
  one.page.focus = 0;
  const trips: MoonCall['op'][] = [];
  const page = await new MoonTabPage(async (call) => {
    trips.push(call.op);
    if (call.op === 'begin') { await engine.start(one.seat, call.human); return {}; }
    return engine.run(call);
  }, { now, refuse: (address) => (address === closed ? 'stays closed' : undefined) }).open();
  const n = page.order.find((k) => page.to[k] === closed)!;
  assert.equal(page.focus, n);
  trips.length = 0;
  assert.equal(await page.go(closed), 'stays closed');
  for (const command of [
    { do: 'address', text: closed }, { do: 'address', text: 'x', whole: closed },
    { do: 'press', n }, { do: 'right', n }, { do: 'path', n, points: [[50, 50]] },
    { do: 'key', keys: 'Return' }, { do: 'key', keys: 'ctrl+enter' }, { do: 'write', text: 'x\n' },
  ] as MoonCommand[]) assert.equal(await page.do(command), 'stays closed', JSON.stringify(command));
  assert.deepEqual(trips, []);
  await page.do({ do: 'key', keys: 'tab' }); // leaving the link is no way into it
  assert.deepEqual(trips, ['do']);
  await page.close();
});

test('gone, changed, covered and just used by the person: no press', async () => {
  const { one, page } = await setup();
  const press = () => page.do({ do: 'press', n: 100 });
  one.state.spot = { gone: true };
  assert.match(String(await press()), /not on the page/);
  one.state.spot = { changed: true };
  assert.match(String(await press()), /something else/);
  one.state.spot = { over: 'Help' };
  assert.match(String(await press()), /Help/);
  one.state.person = true;
  assert.match(String(await press()), /person used/);
  assert.deepEqual(one.mouse(), []);
  await page.close();
});

test('even a one pixel move at the end of travel needs a new point before pressing', async () => {
  const { one, page } = await setup();
  const send = one.seat.send;
  one.seat.send = (method, args) => {
    if (method === 'Input.dispatchMouseEvent' && args?.type === 'mouseMoved') one.state.spot = { x: 101 };
    return send(method, args);
  };
  assert.equal(await page.do({ do: 'press', n: 100 }), null);
  assert.equal(one.mouse().find((m) => m.type === 'mousePressed')?.x, 101);
  await page.close();
});

test('the first of two clicks covered the target; no second click', async () => {
  const { one, page } = await setup();
  const send = one.seat.send;
  one.seat.send = (method, args) => {
    if (method === 'Input.dispatchMouseEvent' && args?.type === 'mouseReleased') one.state.spot = { over: 'Other' };
    return send(method, args);
  };
  assert.match(String(await page.do({ do: 'double', n: 100 })), /Other/);
  assert.equal(one.mouse().filter((m) => m.type === 'mousePressed').length, 1);
  await page.close();
});

test('a failed focus stops ordinary typing, clearing, writing and Enter', async () => {
  const { one, page } = await setup();
  one.state.focused = false;
  for (const step of [
    { do: 'type', n: 101, text: 'sample' }, { do: 'type', n: 101, text: '' },
    { do: 'write', text: 'sample' }, { do: 'key', keys: 'enter' },
  ] as const) assert.match(String(await page.do(step)), /focus/);
  assert.equal(one.sent.some((s) => s.method.startsWith('Input.')), false);
  assert.ok(one.sent.some((s) => String(s.args.expression).startsWith('__moon.holds(1')));
  assert.ok(one.sent.some((s) => s.args.expression === '__moon.holds(null)'));
  await page.close();
});

test('a field of one line gets one line, and a break alone is not written', async () => {
  const ENTER = /[\n\v\f\r\u2028\u2029]/;
  for (const human of [false, true]) {
    const { one, page } = await setup(human);
    const put = () => one.sent.filter((s) => s.method === 'Input.insertText' || (s.method === 'Input.dispatchKeyEvent' && s.args.type === 'keyDown')).map((s) => String(s.args.text ?? '')).join('');
    const steps = (text: string) => [{ do: 'type', n: 101, text }, { do: 'add', n: 101, text }, { do: 'write', text }] as const;
    for (const text of ['blue\nred\n', 'blue\r\nred\r\n\r\n', 'blue\u2028red\u2029']) for (const step of steps(text)) {
      one.sent.length = 0;
      assert.equal(await page.do(step), null, step.do);
      assert.equal(put(), 'blue red', step.do);
      assert.equal(one.sent.some((s) => s.method.startsWith('Input.') && ENTER.test(String(s.args.text ?? ''))), false);
    }
    for (const step of steps('\n')) {
      one.sent.length = 0;
      assert.match(String(await page.do(step)), /press enter as a key/, step.do);
      assert.equal(one.sent.some((s) => s.method === 'Input.insertText' || s.method === 'Input.dispatchKeyEvent'), false, step.do);
    }
    one.state.tag = 'TEXTAREA';
    for (const step of steps('blue\nred')) {
      one.sent.length = 0;
      assert.equal(await page.do(step), null, step.do);
      assert.equal(put(), 'blue\nred', step.do);
    }
    await page.close();
  }
});

test('a hidden value of several lines is not squeezed into one; a break at its end is dropped', async () => {
  const { one, page } = await setup();
  const step = { do: 'secret', n: 101, host: 'shop.example' } as const;
  const put = () => one.sent.filter((s) => s.method === 'Input.insertText').map((s) => s.args.text);
  assert.match(String(await page.do({ ...step, text: 'sample\nvalue' })), /has several, so nothing was written/);
  assert.deepEqual(put(), []);
  assert.equal(await page.do({ ...step, text: 'sample+value\n' }), null);
  assert.deepEqual(put(), ['sample+value']);
  await page.close();
});

test('focus moved on the first letter in human mode; no second letter', async () => {
  const { one, page } = await setup(true);
  one.state.moveOnKey = true;
  assert.match(String(await page.do({ do: 'type', n: 101, text: 'abc' })), /moved on/);
  const keys = one.sent.filter((s) => s.method === 'Input.dispatchKeyEvent' && s.args.type === 'keyDown');
  assert.deepEqual(keys.map((s) => s.args.text), ['a']);
  await page.close();
});

test('a different document on the same tab cannot take a key from the old look', async () => {
  const { one, page } = await setup();
  one.emit('Runtime.executionContextsCleared');
  one.emit('Runtime.executionContextCreated', { context: { name: 'workforce-moon', id: 7, auxData: { frameId: 'main' } } });
  assert.match(String(await page.do({ do: 'key', keys: 'enter' })), /look/);
  assert.equal(one.sent.some((s) => s.method.startsWith('Input.')), false);
  await page.look();
  assert.equal(await page.do({ do: 'key', keys: 'enter' }), null);
  assert.equal(one.sent.filter((s) => s.method === 'Input.dispatchKeyEvent').length, 2);
  await page.close();
});

test('a replacement prompt with identical words inherits neither OK nor a pending reply', async () => {
  const { one, page } = await setup();
  const ask = () => one.emit('Page.javascriptDialogOpening', { type: 'prompt', message: 'A colour?' });
  ask();
  await page.look();
  const first = page.dialog;
  assert.equal(await page.do({ do: 'type', n: page.order[2]!, text: 'blue' }), null);
  await page.look();
  assert.deepEqual(page.dialog, first);
  one.emit('Page.javascriptDialogClosed');
  ask();
  const ok = () => page.do({ do: 'press', n: page.order[0]! });
  assert.match(String(await ok()), /look/);
  assert.equal(one.sent.some((s) => s.method === 'Page.handleJavaScriptDialog'), false);
  await page.look();
  assert.notDeepEqual(page.dialog, first);
  assert.equal(await ok(), null);
  assert.deepEqual(one.sent.find((s) => s.method === 'Page.handleJavaScriptDialog')?.args, { accept: true });
  await page.close();
});

function decliningGate(asked: string[]) {
  return moonGate({
    agent: { id: 'test', name: 'Test' },
    services: { security: {
      check: () => 'ask',
      gate: async ({ capability }: { capability: string }) => {
        asked.push(capability);
        return { ok: false, text: 'Not approved' };
      },
    } },
  } as never);
}

test('the real browser gate holds a payment before any input goes out', async () => {
  const asked: string[] = [];
  const gate = decliningGate(asked);
  const { one, page, trips } = await setup(false, gate);
  assert.deepEqual(await gate({ do: 'press', n: 100 }, async () => null), { retry: '100 is not on the page any more' });
  await assert.rejects(page.do({ do: 'press', n: 100 }), (error) => error instanceof MoonRefused && error.message === 'Not approved');
  assert.deepEqual(asked, ['money']);
  assert.deepEqual(trips, ['begin', 'look', 'aim']);
  assert.deepEqual(one.mouse(), []);
  await page.close();
});

test('Enter and Space on a focused Send button ask before any key reaches the page', async () => {
  const asked: string[] = [];
  const { one, page } = await setup(false, decliningGate(asked));
  for (const target of [
    { role: 'button', name: 'Send', url },
    { inputType: 'submit', name: 'Send', url, inForm: true, defaultSubmitName: 'Save' },
  ]) {
    one.state.focusTarget = target;
    for (const keys of ['enter', 'shift+enter', 'ctrl+return', 'space', 'shift+spacebar']) {
      await assert.rejects(page.do({ do: 'key', keys }), (error) => error instanceof MoonRefused && error.message === 'Not approved');
      assert.deepEqual(asked.splice(0), ['message']);
    }
  }
  assert.equal(one.sent.some((s) => s.method.startsWith('Input.')), false);
  await page.close();
});

test('only multiline Shift+Enter is a newline; single-line Enter checks the default submit even with Shift', async () => {
  const asked: string[] = [];
  const gate = decliningGate(asked);
  const field = async () => ({ role: 'textbox', url, inForm: true, defaultSubmitName: 'Send' });
  const editor = async () => ({ ...await field(), focusEditable: true });
  assert.deepEqual(await gate({ do: 'key', keys: 'shift+enter' }, editor), {});
  assert.deepEqual(asked, []);
  for (const keys of ['enter', 'shift+enter', 'ctrl+shift+return']) {
    assert.deepEqual(await gate({ do: 'key', keys }, field), { blocked: 'Not approved' });
    assert.deepEqual(asked.splice(0), ['message']);
  }
});

test('a stale target can be read again; after approval, the same button must still be there', async () => {
  let yes = false;
  const { one, page, trips } = await setup(false, async (_, read) => {
    const target = await read();
    assert.equal(target?.name, 'Pay');
    if (!yes) return { retry: 'missing target' };
    one.state.target = 'Subscribe';
    return { expect: { role: 'button', name: 'Pay' } };
  });
  assert.deepEqual(commitSteps({ do: 'press', n: 100 }), [{ action: 'click' }]);
  assert.ok(commitSteps({ do: 'type', n: 101, text: 'a', enter: true }).some((s) => s.key === 'Enter'));
  assert.deepEqual(commitSteps({ do: 'key', n: 101, keys: 'enter', submit: true }), [{ action: 'press', key: 'Enter', submit: true }]);
  assert.deepEqual(commitSteps({ do: 'key', keys: 'enter' }), [{ action: 'press', key: 'Enter' }]);
  assert.equal(await page.do({ do: 'press', n: 100 }), 'missing target');
  assert.deepEqual(trips, ['begin', 'look', 'aim']);
  yes = true;
  assert.match(String(await page.do({ do: 'press', n: 100 })), /not what was agreed/);
  assert.equal(one.mouse().some((m) => m.type === 'mousePressed'), false);
  await page.close();
});

test('the allowed press stays out once an approval or a slow page has used up the time of the job', async () => {
  const permit = { button: 'Pay', to: 'Ben', fields: [{ text: 'Hi' }] };
  for (const [where, spent, goes] of [['approval', 1500, false], ['approval', 500, true], ['proof', 1500, false], ['proof', 500, true]] as const) {
    let wait: (ms: number) => void = () => {};
    const made = await setup(false, async () => { if (where === 'approval') wait(spent); return {}; });
    wait = made.wait;
    if (where === 'proof') made.one.state.onProof = () => { wait(spent); };
    assert.equal(await made.page.do({ do: 'press', n: 100, permit, within: 1000 }), goes ? null : TIME_OVER, `${where} ${spent}`);
    assert.equal(made.one.mouse().filter((m) => m.type === 'mousePressed').length, goes ? 1 : 0, `${where} ${spent}`);
    await made.page.close();
  }
});

const PERMIT = { button: 'Pay', to: 'Ben', fields: [{ text: 'Hi' }] };
const downs = (one: { mouse(): Record<string, unknown>[] }): number => one.mouse().filter((m) => m.type === 'mousePressed').length;

test('a wait on the way to the tab counts against the time of the allowed press, thinking before it does not', async () => {
  for (const [thought, way, goes] of [[0, 1500, false], [0, 500, true], [60_000, 1500, false], [60_000, 500, true]] as const) {
    const made = await setup(false, undefined, (call, wait) => { if (call.op === 'do') wait(way); });
    made.wait(thought);
    assert.equal(await made.page.do({ do: 'press', n: 100, permit: PERMIT, within: 1000 }), goes ? null : TIME_OVER, `${thought} ${way}`);
    assert.equal(downs(made.one), goes ? 1 : 0, `${thought} ${way}`);
    await made.page.close();
  }
});

test('whatever ends the allowed press before it touches the page is a reason; for any other command it is an error', async () => {
  type Made = Awaited<ReturnType<typeof setup>>;
  const cases: [string, RegExp, (stop: () => void) => MoonGate | undefined, (made: Made) => void][] = [
    ['the approval breaks', /no answer from the app/, () => async () => { throw new Error('no answer from the app'); }, () => {}],
    ['a stop while the approval is open', /job is over/, (stop) => async () => { stop(); return {}; }, () => {}],
    ['the tab breaks during the proof', /the page does not answer/, () => undefined, (made) => { made.one.state.onProof = () => { throw new Error('Target closed'); }; }],
  ];
  for (const [title, why, gate, prepare] of cases) {
    for (const permit of [PERMIT, undefined]) {
      if (!permit && title.includes('proof')) continue; // only the allowed press is proved
      let made: Made | undefined;
      made = await setup(false, gate(() => { void made!.page.close(); }));
      prepare(made);
      const going = made.page.do({ do: 'press', n: 100, permit, within: 1000 });
      if (permit) assert.match(String(await going), why, title);
      else await assert.rejects(going, why, title);
      assert.equal(downs(made.one), 0, title);
      await made.page.close();
    }
  }
  const asked: string[] = [];
  const refused = await setup(false, decliningGate(asked));
  await assert.rejects(refused.page.do({ do: 'press', n: 100, permit: PERMIT, within: 1000 }), (error) => error instanceof MoonRefused);
  await refused.page.close();
});

test('an error once the allowed press has begun stays an error: nobody knows whether it went', async () => {
  for (const [human, timer] of [[false, false], [false, true], [true, true]]) {
    const made = await setup(human);
    made.one.state.timer = timer!;
    made.one.state.onDown = () => { throw new Error('Target closed'); };
    await assert.rejects(made.page.do({ do: 'press', n: 100, permit: PERMIT, within: 5000 }), /Target closed/, `${human} ${timer}`);
    assert.equal(downs(made.one), 1);
    await made.page.close();
  }
});

test('a tab or a job that ends while the allowed press goes leaves it uncertain; any other press goes on as before', async () => {
  type Made = Awaited<ReturnType<typeof setup>>;
  const ends: [string, (made: Made) => void][] = [
    ['its tab closes', (made) => made.engine.gone('first')],
    ['the job is stopped', (made) => { void made.page.close(); }],
    ['its window closes and the tab behind it is next', (made) => made.engine.gone('window')],
  ];
  for (const [title, end] of ends) {
    for (const permit of [PERMIT, undefined]) {
      const made = await setup();
      let { one } = made;
      if (title.includes('window')) {
        one = tab('window');
        made.engine.follow(one.seat);
        await made.page.look();
      }
      one.state.onDown = () => end(made);
      const going = made.page.do({ do: 'press', n: made.page.order[0], permit, within: 1000 });
      if (permit) await assert.rejects(going, /ended while it was pressed/, title);
      else assert.equal(await going, null, title);
      assert.equal(downs(one), 1, title);
      await made.page.close();
    }
  }
});

test('a window that the allowed press opens shows that it arrived', async () => {
  const made = await setup();
  made.one.state.onDown = () => made.one.emit('Page.javascriptDialogOpening', { type: 'alert', message: 'Sent' });
  assert.equal(await made.page.do({ do: 'press', n: 100, permit: PERMIT, within: 1000 }), null);
  await made.page.close();
});

test('a password stays on its host and is hidden in the address, the page, the loop and the next dialog', async () => {
  const { one, page } = await setup();
  const text = 'sample+value';
  const step = { do: 'secret', n: 101, text } as const;
  assert.match(String(await page.do({ ...step, host: 'elsewhere.example' })), /nothing was written/);
  assert.equal(await page.do({ ...step, host: 'shop.example' }), null);
  assert.equal(one.sent.filter((s) => s.method === 'Input.insertText').length, 1);
  one.page.url += '?q=' + encodeURIComponent(text);
  one.page.title = text;
  one.page.lines = [[text, 1]];
  one.page.items[1]!.state = text;
  const shown = await page.look();
  assert.doesNotMatch(JSON.stringify([shown, page.raw, page.state, page.safe(text)]), /sample/);
  one.emit('Page.javascriptDialogOpening', { type: 'prompt', message: text, defaultPrompt: text });
  assert.doesNotMatch(JSON.stringify([await page.look(), page.dialog]), /sample/);
  assert.equal(page.ask, true);
  assert.equal(await page.do({ do: 'type', n: page.order[2]!, text: 'blue' }), null);
  assert.equal(await page.do({ do: 'press', n: page.order[0]! }), null);
  assert.deepEqual(one.sent.find((s) => s.method === 'Page.handleJavaScriptDialog')?.args, { accept: true, promptText: 'blue' });
  await page.close();
});

test('a code in six plain boxes is not six visible digits', async () => {
  const { one, page } = await setup();
  const boxes = [...'926314'];
  one.seat.hidden.typed(boxes.join(''));
  const items = boxes.map((_, i) => i);
  one.page.codes = { values: [], loose: [{ items, boxes, sure: false }] };
  one.page.items = boxes.map((state) => ({ kind: 'field', name: 'Digit', state, about: '' }));
  one.page.lines = [items];
  await page.look();
  assert.deepEqual(Object.values(page.state), boxes.map(() => 'filled, hidden'));
  await page.close();
});

test('a new tab opens and closes; an upload goes only to the file field it opens', async () => {
  const { one, engine, page } = await setup();
  const next = tab('next');
  next.page.title = 'Receipt';
  engine.follow(next.seat);
  assert.match((await page.look()).head, /Receipt/);
  next.state.picker = true;
  const step = { do: 'upload', n: 100, text: 'note' } as const;
  assert.match(String(await page.do(step)), /no file/);
  assert.deepEqual(next.mouse(), []);
  page.files = { note: '/fixture/note.txt' };
  assert.equal(await page.do(step), null);
  assert.deepEqual(next.sent.find((s) => s.method === 'DOM.setFileInputFiles')?.args, { backendNodeId: 31, files: ['/fixture/note.txt'] });
  assert.deepEqual(one.mouse(), []);
  engine.gone('next');
  assert.match((await page.look()).head, /Basket/);
  await page.close();
});

test('normal goes at once, human travels, and a path keeps the button down until its end', async () => {
  for (const human of [false, true]) {
    const { one, page, now } = await setup(human);
    assert.equal(await page.do({ do: 'press', n: 100 }), null);
    assert.equal(now() > 0, human);
    assert.equal(one.mouse().length > 3, human);
    assert.equal(one.mouse().at(-1)?.type, 'mouseReleased');
    one.sent.length = 0;
    assert.equal(await page.do({ do: 'path', n: 100, points: [[0, 0], [50, 50], [100, 100]] }), null);
    const moves = one.mouse();
    const held = moves.slice(moves.findIndex((m) => m.type === 'mousePressed') + 1, -1);
    assert.ok(held.length >= 2 && held.every((m) => m.buttons === 1));
    assert.deepEqual([moves.at(-1)?.type, moves.at(-1)?.x, moves.at(-1)?.y], ['mouseReleased', 200, 100]);
    await page.close();
  }
});
