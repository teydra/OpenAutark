// One computer.act (0.3.70): the tools until 0.3.69 (computer.click, type, key, scroll, drag, batch, wait) and today's form go
// through the real registry and the real security gate side by side – the gate sees the same needs, the journal's description,
// what reaches the helper and the answer are the same. Then what is new: steps that wait, an element by its name, a tree that
// waits first, what is refused before the gate, and what a linked PC of either version is sent.
// Owns: these assertions and the rig. Never: PowerShell, a screen, a real pointer or a linked PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { ComputerService } from '../../../src/runtime/computer/service.ts';
import { computerTools } from '../../../src/runtime/computer/tools.ts';
import type { HelperClient } from '../../../src/runtime/computer/helper.ts';
import type { HelperOp } from '../../../src/runtime/computer/protocol.ts';
import type { GateRequest } from '../../../src/runtime/security/gate-types.ts';
import type { Host } from '../../../src/runtime/host.ts';
import { MemoryLogger } from '../fakes.ts';
import { ctxFor, setup } from '../tools/helpers.ts';

const BOUNDED = { timeout: 20_000 };
type Args = Record<string, unknown>;

const NODES = [
  { d: 0, p: -1, rid: '1.1', role: 'edit', name: 'File name', rect: [100, 100, 200, 20], patterns: ['value'], value: '' },
  { d: 0, p: -1, rid: '1.2', role: 'button', name: 'Save', rect: [300, 200, 80, 24], patterns: ['invoke'] },
  { d: 0, p: -1, rid: '1.3', role: 'button', name: 'Save as', rect: [400, 200, 80, 24], patterns: ['invoke'] },
];
const WINDOWS = [{ hwnd: 7, title: 'Editor', process: 'editor', pid: 1, foreground: true }, { hwnd: 8, title: 'Mail', process: 'mail', pid: 2 }];

/** What the stand-in catalog holds: a password and a card's number. */
const STORED: Record<string, string> = { sec_login: 'correct-horse-battery', sec_card: '4000123412341234' };

/** The computer tools in the real registry behind the real gate, over a helper that answers from a table. Window 7 (editor)
 *  is in front and its three elements are known; `gate` is what the gate was asked, `sent` what reached the helper.
 *  The options hold from the first call on, after that look around. */
async function rig(options?: { mode: 'trust' | 'secure'; switches?: Args }) {
  const h = setup();
  h.settings.update({ profile: { name: 'Mia' }, security: securityDefaults('trust') } as never);
  const sent: Array<[string, Args]> = [];
  const answers: Partial<Record<HelperOp, (args: Args) => unknown>> = {
    windows: () => WINDOWS,
    find: (args) => ({ hwnd: args.hwnd ?? 7, nodes: NODES.filter((node) => !args.name || node.name.toLowerCase().includes(String(args.name).toLowerCase())) }),
    cursor: () => ({ x: 100, y: 100, idleMs: 60_000, injectedAgoMs: null }),
  };
  const helper: HelperClient = {
    async call<T>(op: HelperOp, args: Args = {}): Promise<T> { sent.push([op, JSON.parse(JSON.stringify(args)) as Args]); return (answers[op]?.(args) ?? { done: true }) as T; },
    running: () => true,
    async dispose() {},
  };
  const host = { kind: 'electron', app: { version: '1.0.0', packaged: false, resourcesDir: '/r', dataDir: '/d', executable: 'node' }, async idleSeconds() { return 60; }, onPower: () => () => {} } as unknown as Host;
  const computer = new ComputerService({ host, supervisor: { spawn: () => { throw new Error('no processes in tests'); } }, resourcesDir: '/r', log: new MemoryLogger(), helper, platform: 'win32' });
  const security = new Security({ services: () => h.services as never, waitMs: 5_000 });
  (h.services as unknown as Args).security = security;
  Object.assign(h.services.secrets as object, { list: () => Object.keys(STORED).map((id) => ({ id, label: id, kind: id === 'sec_card' ? 'card' : 'password', createdAt: 0 })), use: async (id: string) => STORED[id] });
  const gate: Array<Partial<GateRequest>> = [];
  const asked = security.gate.bind(security);
  security.gate = (request: GateRequest) => {
    const { capability, app, path: file, job, scope, summary } = request;
    gate.push({ capability, ...(app ? { app } : {}), ...(file ? { path: file } : {}), ...(job ? { job } : {}), ...(scope ? { scope } : {}), summary });
    return asked(request);
  };
  const registry = new Registry({ services: () => h.services });
  h.services.tools = registry; // a wait looks through it
  for (const tool of computerTools(computer)) registry.register({ ...tool, worksWhen: undefined });
  let calls = 0;
  const call = async (name: string, args: Args) => {
    gate.length = 0;
    sent.length = 0;
    const out = await registry.call(name, args, ctxFor(h, { mode: 'computer' }), `call_${++calls}`);
    const text = out.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    return { out, text, gate: [...gate], sent: [...sent] };
  };
  /** Waits for the card, declines it and says which switch asked. */
  const decline = async (): Promise<string> => {
    for (let n = 0; n < 400; n++) {
      const [request] = security.requests();
      if (request) { security.answer(request.id, 'decline'); return request.capability; }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('nobody asked');
  };
  await call('computer.windows', {});
  const seen = await call('computer.ui_tree', { window: 7, name: 'e' });
  const ref = /"File name".*?\[ref=(\w+)\]/.exec(seen.text)?.[1] ?? assert.fail(seen.text);
  if (options) h.settings.update({ security: { ...securityDefaults(options.mode), ...options.switches } } as never);
  return { registry, ref, call, decline };
}

const timeless = (text: string) => text.replace(/Waited [\d.]+ s/g, 'Waited N s');
const plain = (text: string) => timeless(text).replace(/^computer\.\w+ is now [^\n]*\n/, '');
/** What moved the pointer, pressed a key or touched an element. */
const moved = (sent: Array<[string, Args]>) => sent.filter(([op]) => op !== 'find' && op !== 'windows' && op !== 'cursor' && op !== 'presence');
const AT = { x: 640, y: 360, motion: 'instant' };

// [what, the old name and its arguments, today's arguments of computer.act]; REF stands for the ref of "File name"
const SAME: Array<[string, string, Args, Args]> = [
  ['a click at a point', 'computer.click', AT, { action: 'click', ...AT }],
  ['a double click', 'computer.click', { ...AT, count: 2 }, { action: 'double_click', ...AT }],
  ['a triple click', 'computer.click', { ...AT, count: 3 }, { action: 'triple_click', ...AT }],
  ['a right click', 'computer.click', { ...AT, button: 'right' }, { action: 'right_click', ...AT }],
  ['a middle click', 'computer.click', { ...AT, button: 'middle' }, { action: 'middle_click', ...AT }],
  ['the pointer only', 'computer.click', { ...AT, button: 'none' }, { action: 'hover', ...AT }],
  ['typing', 'computer.type', { text: 'Ada' }, { action: 'type', value: 'Ada' }],
  ['typing into an element', 'computer.type', { text: 'Ada\n', ref: 'REF' }, { action: 'type', value: 'Ada\n', ref: 'REF' }],
  ['a shortcut', 'computer.key', { keys: 'ctrl+s' }, { action: 'press', key: 'ctrl+s' }],
  ['a key several times', 'computer.key', { keys: 'tab', repeat: 3 }, { action: 'press', key: 'tab', repeat: 3 }],
  ['the wheel', 'computer.scroll', { dy: 3, motion: 'instant' }, { action: 'wheel', dy: 3, motion: 'instant' }],
  ['the wheel at a point', 'computer.scroll', { dy: -2, ...AT }, { action: 'wheel', dy: -2, ...AT }],
  ['the wheel over an element', 'computer.scroll', { dy: 1, at: { ref: 'REF' }, motion: 'instant' }, { action: 'wheel', dy: 1, ref: 'REF', motion: 'instant' }],
  ['a drag between points', 'computer.drag', { x1: 10, y1: 20, x2: 110, y2: 20, motion: 'instant' }, { action: 'drag', from: { x: 10, y: 20 }, to: { x: 110, y: 20 }, motion: 'instant' }],
  ['a drag from an element', 'computer.drag', { from: { ref: 'REF', x: 0.1 }, by: { dx: 40, dy: 0 }, motion: 'instant' }, { action: 'drag', from: { ref: 'REF', x: 0.1 }, by: { dx: 40, dy: 0 }, motion: 'instant' }],
  ['a step that waits', 'computer.key', { keys: 'enter', waitFor: { window: 'edit' } }, { action: 'press', key: 'enter', waitFor: { window: 'edit' } }],
];

test('every old action and today\'s form ask the gate the same, send the helper the same and answer the same', BOUNDED, async () => {
  for (const [what, oldName, oldArgs, args] of SAME) {
    const run = async (name: string, given: Args) => { const r = await rig(); return r.call(name, JSON.parse(JSON.stringify(given).replaceAll('REF', r.ref)) as Args); };
    const old = await run(oldName, oldArgs);
    const now = await run('computer.act', args);
    assert.equal(old.out.isError ?? false, false, `${what}: ${old.text}`);
    assert.ok(old.gate.length > 0 && old.gate.every((need) => need.capability === 'computer'), `${what}: the computer switch is asked`);
    assert.deepEqual(now.gate, old.gate, what);
    assert.ok(moved(old.sent).length > 0, what);
    assert.deepEqual(now.sent, old.sent, `${what}: what reaches the helper`);
    assert.deepEqual([now.out.isError, now.out.structured, now.out.effect], [old.out.isError, old.out.structured, old.out.effect], what);
    assert.equal(timeless(now.text), plain(old.text), what);
    assert.ok(old.text.startsWith(`${oldName} is now computer.act.\n`), `${what}: the old name learns today's: ${old.text.slice(0, 120)}`);
  }
});

test('several actions: computer.batch and steps ask the gate the same and do the same', BOUNDED, async () => {
  const old = await (await rig()).call('computer.batch', { steps: [{ tool: 'key', args: { keys: 'ctrl+l' } }, { tool: 'type', args: { text: 'Ada' } }, { tool: 'click', args: { x: 5, y: 6, motion: 'instant' } }] });
  const now = await (await rig()).call('computer.act', { steps: [{ action: 'press', key: 'ctrl+l' }, { action: 'type', value: 'Ada' }, { action: 'click', x: 5, y: 6 }], motion: 'instant' });
  assert.deepEqual(now.gate, old.gate);
  assert.equal(now.gate[0]!.summary, 'Batch of 3: Press ctrl+l; Type 3 characters; Click at 5,6');
  assert.deepEqual(now.sent, old.sent);
  assert.match(now.text, /^Batch: 3 of 3 steps done\.\n#1 press: Pressed ctrl\+l\./);
  assert.deepEqual([(now.out.structured as Args).done, (now.out.structured as Args).total], [3, 3]);
});

test('Secure mode asks under both names, and a no moves nothing', BOUNDED, async () => {
  for (const [name, args] of [
    ['computer.key', { keys: 'enter' }], ['computer.act', { action: 'press', key: 'enter' }],
    ['computer.type', { text: 'Ada' }], ['computer.act', { action: 'type', value: 'Ada' }],
    ['computer.batch', { steps: [{ tool: 'key', args: { keys: 'enter' } }] }], ['computer.act', { steps: [{ action: 'press', key: 'enter' }, { action: 'type', value: 'Ada' }] }],
  ] as Array<[string, Args]>) {
    const r = await rig({ mode: 'secure', switches: { computer: 'ask' } });
    const held = r.call(name, args);
    assert.equal(await r.decline(), 'computer', `${name} ${JSON.stringify(args)}`);
    const { out, sent } = await held;
    assert.equal(out.isError, true);
    assert.deepEqual(moved(sent), [], 'declined: no key, no text');
  }
});

test('a stored secret asks for its own switch too, under the old names as in today\'s forms, and its value reaches the helper only', BOUNDED, async () => {
  for (const [id, own] of [['sec_login', ['accounts']], ['sec_card', ['accounts', 'money']]] as const) {
    const value = `secret://${id}`;
    const run = async (name: string, args: Args) => {
      const seen = await (await rig()).call(name, args);
      assert.deepEqual(seen.gate.map((need) => need.capability).sort(), [...own, 'computer'].sort(), `${name} ${JSON.stringify(args)}: ${seen.text}`);
      assert.ok(JSON.stringify(seen.sent).includes(STORED[id]!), `${name}: typed`);
      assert.ok(!JSON.stringify([seen.out, seen.gate]).includes(STORED[id]!), `${name}: neither the answer nor the card shows it`);
      return seen;
    };
    const [old, now] = [await run('computer.type', { text: value }), await run('computer.act', { action: 'type', value })];
    assert.deepEqual([now.gate, now.sent, now.text], [old.gate, old.sent, plain(old.text)]);
    const [batch, steps] = [await run('computer.batch', { steps: [{ tool: 'key', args: { keys: 'tab' } }, { tool: 'type', args: { text: value } }] }), await run('computer.act', { steps: [{ action: 'press', key: 'tab' }, { action: 'type', value }] })];
    assert.deepEqual([steps.gate, steps.sent], [batch.gate, batch.sent]);
  }
  for (const [name, args] of [['computer.type', { text: 'secret://sec_gone' }], ['computer.act', { action: 'type', value: 'secret://sec_gone' }], ['computer.act', { steps: [{ action: 'press', key: 'tab' }, { action: 'type', value: 'secret://sec_gone' }] }]] as Array<[string, Args]>) {
    const { out, text, sent } = await (await rig()).call(name, args);
    assert.equal(out.isError, true, name);
    assert.match(text, /secret:\/\/sec_gone is not in the secrets catalog/);
    assert.deepEqual(moved(sent), [], 'a list with an unknown secret runs none of its steps');
  }
});

test('one action or steps: a mix, a field of another action or a wrong step runs nothing, asks nobody and says why', BOUNDED, async () => {
  const r = await rig();
  for (const [args, why] of [
    [{ action: 'click', ref: 'e1', steps: [{ action: 'click', ref: 'e1' }] }, /one action or steps: with steps, action, ref goes into a step/],
    [{ ref: 'e1' }, /"action" is missing – or steps/],
    [{ action: 'press', key: 'a', window: 7 }, /press takes key, repeat, asked, not window\. It goes to the window in front: a step with focus/],
    [{ action: 'type', value: 'x', window: 7 }, /type goes to the window in front/],
    [{ action: 'hover', ref: 'e1', x: 1, y: 1 }, /an element or a point \(x and y\), not both/],
    [{ action: 'click', x: 1 }, /needs both x and y/],
    [{ action: 'click', x: 1, y: 1, window: 7 }, /x and y count on the screen/],
    [{ action: 'wheel' }, /wheel needs dy/],
    [{ action: 'drag', from: { ref: 'e1' } }, /drag needs from, and either to/],
    [{ steps: [{ action: 'press', key: 'a' }, { action: 'press' }] }, /steps\[1\]: press needs key/],
    [{ steps: [{ action: 'press', key: 'a' }, { action: 'fly' }] }, /steps\[1\]/],
  ] as Array<[Args, RegExp]>) {
    const { out, text, gate, sent } = await r.call('computer.act', args);
    assert.equal(out.isError, true, JSON.stringify(args));
    assert.match(text, why);
    assert.deepEqual([gate, sent], [[], []], `refused before the gate: ${JSON.stringify(args)}`);
  }
});

test('an element by its name: the one that matches is acted on; several or none are named back and nothing moves', BOUNDED, async () => {
  const r = await rig();
  const typed = await r.call('computer.act', { action: 'type', value: 'Ada', name: 'File', window: 7 });
  assert.equal(typed.out.isError ?? false, false, typed.text);
  assert.equal(typed.gate[0]!.summary, 'Type 3 characters ("File")');
  assert.equal(typed.sent.find(([op]) => op === 'act')?.[1].action, 'focus', 'the element first, then the keys');
  const several = await r.call('computer.act', { action: 'hover', name: 'Save' });
  assert.match(several.text, /Several elements match "Save"; a ref names one:[\s\S]*"Save as"/);
  const none = await r.call('computer.act', { action: 'hover', name: 'Print' });
  assert.match(none.text, /No element matches "Print"\. computer\.ui_tree shows/);
  assert.deepEqual([moved(several.sent), moved(none.sent)], [[], []]);
});

test('a step waits before the next one; when it does not come, the next one does not run', BOUNDED, async () => {
  const r = await rig();
  const next = { action: 'press', key: 'enter' };
  const came = await r.call('computer.act', { steps: [{ action: 'press', key: 'ctrl+s', waitFor: { text: 'Save as', timeoutMs: 2_000 } }, next] });
  assert.match(came.text, /Waited [\d.]+ s: it came/);
  assert.deepEqual([(came.out.structured as Args).done, (came.out.structured as Args).total], [2, 2], came.text);
  const stopped = await r.call('computer.act', { steps: [{ action: 'press', key: 'ctrl+s', waitFor: { text: 'Never', timeoutMs: 150 } }, next] });
  assert.match(stopped.text, /did not come in time[\s\S]*Step 2 did not run\./);
  assert.equal(moved(stopped.sent).length, 1, 'one shortcut, no enter');
});

test('computer.ui_tree with waitFor waits, then reads the window it waited for; the gate sees what computer.wait asked', BOUNDED, async () => {
  const r = await rig();
  const old = await r.call('computer.wait', { title: 'mail' });
  assert.ok(old.text.startsWith('computer.wait is now computer.ui_tree.\n'), old.text);
  const now = await r.call('computer.ui_tree', { waitFor: { window: 'mail' }, name: 'File' });
  const switches = (call: typeof old) => [...new Set(call.gate.map((need) => need.capability))];
  assert.deepEqual([switches(now), switches(old)], [['computer'], ['computer']]);
  assert.match(now.text, /^Waited [\d.]+ s: it came[\s\S]*"File name".*\[ref=/);
  assert.equal(now.sent.filter(([op]) => op === 'find').at(-1)![1].hwnd, 8, 'the window that came, not the one in front');
  const late = await r.call('computer.ui_tree', { waitFor: { text: 'Never', timeoutMs: 150 }, window: 7, name: 'File' });
  assert.match(late.text, /did not come in time[\s\S]*"File name"/, 'what is there now still comes');
});

test('a linked PC gets the call in the words it knows, and only what it cannot do needs a newer Autark there', BOUNDED, async () => {
  const { registry } = await rig();
  const wire = (name: string, args: Args) => registry.get(name)!.wire!(args as never);
  for (const [args, name, old] of [
    [{ action: 'invoke', ref: 'e1' }, 'computer.act', { action: 'invoke', ref: 'e1' }],
    [{ action: 'click', x: 1, y: 2, coords: 'screenshot' }, 'computer.click', { x: 1, y: 2, coords: 'screenshot' }],
    [{ action: 'triple_click', x: 1, y: 2 }, 'computer.click', { x: 1, y: 2, count: 3 }],
    [{ action: 'type', value: 'Ada', ref: 'e1' }, 'computer.type', { text: 'Ada', ref: 'e1' }],
    [{ action: 'press', key: 'tab', repeat: 2, waitFor: { text: 'Saved' } }, 'computer.key', { keys: 'tab', repeat: 2, waitFor: { text: 'Saved' } }],
    [{ action: 'wheel', dy: 3, ref: 'e1' }, 'computer.scroll', { dy: 3, at: { ref: 'e1' } }],
    [{ action: 'drag', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } }, 'computer.drag', { x1: 1, y1: 2, x2: 3, y2: 4 }],
    [{ action: 'drag', from: { ref: 'e1' }, to: { ref: 'e2' } }, 'computer.drag', { from: { ref: 'e1' }, to: { ref: 'e2' } }],
    [{ steps: [{ action: 'press', key: 'tab' }, { action: 'invoke', ref: 'e1' }] }, 'computer.batch', { steps: [{ tool: 'key', args: { keys: 'tab' } }, { tool: 'act', args: { action: 'invoke', ref: 'e1' } }] }],
  ] as Array<[Args, string, Args]>) {
    assert.deepEqual(wire('computer.act', args), { name, args: old }, JSON.stringify(args));
    assert.ok(registry.get(name), `${name} still runs here, for a call from an older PC`);
  }
  for (const args of [
    { action: 'hover', ref: 'e1' }, { action: 'type', value: 'Ada', name: 'File' }, { action: 'drag', from: { ref: 'e1' }, to: { x: 3, y: 4 } },
    { steps: [{ action: 'press', key: 'tab', waitFor: { text: 'Saved' } }, { action: 'press', key: 'enter' }] },
  ] as Args[]) assert.deepEqual(wire('computer.act', args), { name: 'computer.act', args, since: '0.3.70' }, JSON.stringify(args));
  assert.deepEqual(wire('computer.ui_tree', { window: 7 }), { name: 'computer.ui_tree', args: { window: 7 } });
  assert.deepEqual(wire('computer.ui_tree', { waitFor: { text: 'Saved' } }), { name: 'computer.ui_tree', args: { waitFor: { text: 'Saved' } }, since: '0.3.70' });
  for (const name of ['click', 'type', 'key', 'scroll', 'drag', 'batch']) assert.equal(registry.get(`computer.${name}`)?.hidden, 'computer.act', name);
  assert.equal(registry.get('computer.wait')?.hidden, 'computer.ui_tree');
});
