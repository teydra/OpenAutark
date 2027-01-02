// One phone.act (0.3.70): the tools until 0.3.69 (phone.tap, swipe, type, key, and phone.click before them) and today's form
// go through the real registry and the real security gate side by side – the gate sees the same needs, what reaches the
// phone and the answer are the same. Then what is new: steps (with their own waits), what is refused before the gate, and
// what a linked PC of either version is sent.
// Owns: these assertions and the rig. Never: adb, a real phone or a linked PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { compareAppVersions } from '../../../src/shared/model/devices.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import type { GateRequest } from '../../../src/runtime/security/gate-types.ts';
import { ctxFor, setup } from '../tools/helpers.ts';

const BOUNDED = { timeout: 20_000 };
type Args = Record<string, unknown>;

/** What the stand-in catalog holds: a password and a card's number. */
const STORED: Record<string, string> = { sec_login: 'correct-horse-battery', sec_card: '4000123412341234' };

/** The phone tools in the real registry behind the real gate, over a phone that answers from a table: WhatsApp is in
 *  front and shows "Chats". `gate` is what the gate was asked, `sent` what reached the phone. */
function rig(options?: { mode: 'trust' | 'secure'; switches?: Args }) {
  const h = setup();
  h.settings.update({ profile: { name: 'Mia' }, security: securityDefaults('trust') } as never);
  const sent: Array<[string, unknown]> = [];
  const keep = (op: string, value: unknown) => sent.push([op, JSON.parse(JSON.stringify(value ?? null))]);
  const front = { pkg: 'com.whatsapp', title: 'WhatsApp' };
  const phone = {
    available: async () => true,
    devices: async () => [{ serial: 'S1', state: 'device' }],
    state: async (serial?: string) => ({ serial: serial ?? 'S1', interactive: true, locked: false, biometric: false, front }),
    appFor: async () => ({ pkg: front.pkg, label: front.title }),
    uiTree: async (serial?: string) => ({ serial: serial ?? 'S1', nodes: [{ parent: -1, pkg: front.pkg, text: 'Chats' }], text: 'TextView "Chats" @10,10', count: 1, truncated: false }),
    tap: async (serial: unknown, x: number, y: number, step: { bubble?: boolean }) => { keep('tap', { serial, x, y, bubble: step.bubble }); },
    swipe: async (serial: unknown, from: unknown, to: unknown, durationMs: unknown, _step: unknown, via: unknown) => { keep('swipe', { serial, from, to, durationMs, via }); },
    type: async (serial: unknown, value: string) => { keep('type', { serial, value }); return undefined; },
    key: async (serial: unknown, name: string) => { keep('key', { serial, name }); return `KEYCODE_${name.toUpperCase()}`; },
  };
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
  for (const tool of phoneTools(phone as never)) registry.register({ ...tool, worksWhen: undefined });
  if (options) h.settings.update({ security: { ...securityDefaults(options.mode), ...options.switches } } as never);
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
  return { registry, call, decline, ctx: () => ctxFor(h, { mode: 'computer' }) };
}

const timeless = (text: string) => text.replace(/Waited [\d.]+ s/g, 'Waited N s');
const plain = (text: string) => timeless(text).replace(/^phone\.\w+ is now [^\n]*\n/, '');

// [what, the old name and its arguments, today's arguments of phone.act]
const SAME: Array<[string, string, Args, Args]> = [
  ['a tap', 'phone.tap', { x: 540, y: 1210 }, { action: 'tap', x: 540, y: 1210 }],
  ['a tap on the bubble', 'phone.tap', { x: 40, y: 300, bubble: true }, { action: 'tap', x: 40, y: 300, bubble: true }],
  ['a tap under its oldest name', 'phone.click', { x: 540, y: 1210 }, { action: 'tap', x: 540, y: 1210 }],
  ['a swipe', 'phone.swipe', { x1: 500, y1: 1600, x2: 500, y2: 600, durationMs: 400 }, { action: 'swipe', x: 500, y: 1600, toX: 500, toY: 600, durationMs: 400 }],
  ['a lock pattern', 'phone.swipe', { x1: 1, y1: 2, x2: 5, y2: 6, via: [{ x: 3, y: 4 }] }, { action: 'swipe', x: 1, y: 2, toX: 5, toY: 6, via: [{ x: 3, y: 4 }] }],
  ['typing', 'phone.type', { text: 'Haas' }, { action: 'type', value: 'Haas' }],
  ['typing under the old field name', 'phone.type', { text: 'Haas' }, { action: 'type', text: 'Haas' }],
  ['back', 'phone.key', { key: 'back' }, { action: 'press', key: 'back' }],
  ['enter', 'phone.key', { key: 'enter' }, { action: 'press', key: 'enter' }],
  ['home', 'phone.key', { key: 'home' }, { action: 'press', key: 'home' }],
  ['a key that waits', 'phone.key', { key: 'enter', waitFor: { text: 'Chats' } }, { action: 'press', key: 'enter', waitFor: { text: 'Chats' } }],
];

test('every old action and today\'s form ask the gate the same, send the phone the same and answer the same', BOUNDED, async () => {
  for (const [what, oldName, oldArgs, args] of SAME) {
    const old = await rig().call(oldName, oldArgs);
    const now = await rig().call('phone.act', args);
    assert.equal(old.out.isError ?? false, false, `${what}: ${old.text}`);
    assert.ok(old.gate.length > 0 && old.gate.every((need) => need.capability === 'phone'), `${what}: the phone switch is asked`);
    assert.deepEqual(now.gate, old.gate, what);
    assert.ok(old.sent.length > 0, what);
    assert.deepEqual(now.sent, old.sent, `${what}: what reaches the phone`);
    assert.deepEqual([now.out.isError, now.out.structured, now.out.effect], [old.out.isError, old.out.structured, old.out.effect], what);
    assert.equal(timeless(now.text), plain(old.text), what);
    assert.ok(old.text.startsWith(`${oldName} is now phone.act.\n`), `${what}: the old name learns today's: ${old.text.slice(0, 120)}`);
  }
});

test('a tap names its app for a kept yes, a tap on the bubble never does, and typing asks as phone.type always did', BOUNDED, async () => {
  const r = rig();
  const scope = (name: string, args: Args) => r.registry.get(name)!.needs!.scope!(args as never, r.ctx());
  const app = { id: 'com.whatsapp', name: 'WhatsApp' };
  assert.deepEqual([await scope('phone.act', { action: 'tap', x: 1, y: 2 }), await scope('phone.tap', { x: 1, y: 2 })], [app, app]);
  assert.deepEqual([await scope('phone.act', { action: 'tap', x: 1, y: 2, bubble: true }), await scope('phone.tap', { x: 1, y: 2, bubble: true })], [undefined, undefined], "Autark's own overlay: no kept yes");
  assert.deepEqual([await scope('phone.act', { action: 'swipe', x: 1, y: 2, toX: 3, toY: 4 }), await scope('phone.act', { action: 'press', key: 'back' })], [app, app]);
  assert.equal(await scope('phone.act', { steps: [{ action: 'tap', x: 1, y: 2 }] }), undefined, 'steps: no kept yes for one app');
  const tap = await r.call('phone.act', { action: 'tap', x: 1, y: 2 });
  assert.equal(tap.gate[0]!.job, 'use');
  const typed = await r.call('phone.act', { action: 'type', value: 'Haas' });
  assert.equal(typed.gate[0]!.job, undefined, 'typing: no job, as phone.type');
});

test('several actions as steps: one card for the batch, done in order, each line under its number', BOUNDED, async () => {
  const now = await rig().call('phone.act', { steps: [{ action: 'tap', x: 540, y: 1210 }, { action: 'type', value: 'Haas' }, { action: 'press', key: 'enter' }] });
  assert.equal(now.out.isError ?? false, false, now.text);
  assert.equal(now.gate.filter((need) => need.capability === 'phone').length, 1, 'one card');
  assert.equal(now.gate[0]!.summary, 'Batch of 3: Tap the phone at 540,1210; Type 4 characters on the phone; Press enter on the phone');
  assert.equal(now.gate[0]!.job, undefined, 'steps that act: no kept yes covers them');
  assert.deepEqual(now.sent.map(([op]) => op), ['tap', 'type', 'key']);
  assert.match(now.text, /^Batch: 3 of 3 steps done\.\n#1 tap: Tapped 540,1210\.\n#2 type: Typed 4 characters\.\n#3 press: Pressed KEYCODE_ENTER\./);
  assert.equal(now.text.split('phone.ui_tree').length - 1 <= 1, true, 'the look comes once, at the end');
  assert.deepEqual([(now.out.structured as Args).done, (now.out.structured as Args).total], [3, 3]);
  const look = await rig().call('phone.act', { steps: [{ action: 'press', key: 'home' }, { action: 'press', key: 'wakeup' }] });
  assert.equal(look.gate[0]!.job, 'look', 'steps that only leave keep the look a kept yes covers');
});

test('Secure mode asks under both names, and a no moves nothing on the phone', BOUNDED, async () => {
  for (const [name, args] of [
    ['phone.key', { key: 'enter' }], ['phone.act', { action: 'press', key: 'enter' }],
    ['phone.type', { text: 'Haas' }], ['phone.act', { action: 'type', value: 'Haas' }],
    ['phone.tap', { x: 1, y: 2 }], ['phone.act', { action: 'tap', x: 1, y: 2 }],
    ['phone.act', { steps: [{ action: 'tap', x: 1, y: 2 }, { action: 'type', value: 'Haas' }] }],
  ] as Array<[string, Args]>) {
    const r = rig({ mode: 'secure', switches: { phone: 'ask' } });
    const held = r.call(name, args);
    assert.equal(await r.decline(), 'phone', `${name} ${JSON.stringify(args)}`);
    const { out, sent } = await held;
    assert.equal(out.isError, true);
    assert.deepEqual(sent, [], 'declined: no tap, no text');
  }
});

test('a stored secret asks the same under the old name and today\'s, and its value reaches the phone only', BOUNDED, async () => {
  for (const id of ['sec_login', 'sec_card']) {
    const value = `secret://${id}`;
    const run = async (name: string, args: Args) => {
      const seen = await rig().call(name, args);
      assert.equal(seen.out.isError ?? false, false, seen.text);
      assert.ok(JSON.stringify(seen.sent).includes(STORED[id]!), `${name}: typed`);
      assert.ok(!JSON.stringify([seen.out, seen.gate]).includes(STORED[id]!), `${name}: neither the answer nor the card shows it`);
      return seen;
    };
    const [old, now] = [await run('phone.type', { text: value }), await run('phone.act', { action: 'type', value })];
    assert.deepEqual([now.gate, now.sent, now.text], [old.gate, old.sent, plain(old.text)]);
    const steps = await run('phone.act', { steps: [{ action: 'tap', x: 1, y: 2 }, { action: 'type', value }] });
    for (const capability of new Set(old.gate.map((need) => need.capability))) assert.ok(steps.gate.some((need) => need.capability === capability), `steps ask ${capability} too`);
  }
  for (const [name, args] of [['phone.type', { text: 'secret://sec_gone' }], ['phone.act', { action: 'type', value: 'secret://sec_gone' }], ['phone.act', { steps: [{ action: 'tap', x: 1, y: 2 }, { action: 'type', value: 'secret://sec_gone' }] }]] as Array<[string, Args]>) {
    const { out, text, sent } = await rig().call(name, args);
    assert.equal(out.isError, true, `${name} ${JSON.stringify(args)}: ${text}`);
    assert.match(text, /secret:\/\/sec_gone is not in the secrets catalog/);
    assert.deepEqual(sent, [], 'a list with an unknown secret runs none of its steps');
  }
});

test('one action or steps: a mix, a field of another action or a wrong step runs nothing, asks nobody and says why', BOUNDED, async () => {
  const r = rig();
  for (const [args, why] of [
    [{ action: 'tap', x: 1, y: 2, steps: [{ action: 'tap', x: 1, y: 2 }] }, /one action or steps: with steps, action, x, y goes into a step/],
    [{ x: 1, y: 2 }, /"action" is missing – or steps/],
    [{ action: 'press', key: 'back', x: 1 }, /press takes key, not x\./],
    [{ action: 'type', value: 'Haas', bubble: true }, /type takes value, box, not bubble\./],
    [{ action: 'press' }, /press needs key/],
    [{ action: 'type' }, /type needs value/],
    [{ action: 'tap', x: 1 }, /tap needs x and y, in phone pixels/],
    [{ action: 'swipe', x: 1, y: 2 }, /swipe needs toX and toY/],
    [{ action: 'swipe', x: 1, y: 2, toX: 3, toY: 4, via: [{ x: 1 }] }, /via: each point is \{x, y\}/],
    [{ steps: [{ action: 'press', key: 'back' }, { action: 'press' }] }, /steps\[1\]: press needs key/],
    [{ steps: [{ action: 'press', key: 'back' }, { action: 'fly' }] }, /steps\[1\]/],
  ] as Array<[Args, RegExp]>) {
    const { out, text, gate, sent } = await r.call('phone.act', args);
    assert.equal(out.isError, true, JSON.stringify(args));
    assert.match(text, why);
    assert.deepEqual([gate, sent], [[], []], `refused before the gate: ${JSON.stringify(args)}`);
  }
});

test('a step waits before the next one; when it does not come, the next one does not run', BOUNDED, async () => {
  const r = rig();
  const next = { action: 'press', key: 'enter' };
  const came = await r.call('phone.act', { steps: [{ action: 'tap', x: 1, y: 2, waitFor: { text: 'Chats', timeoutMs: 2_000 } }, next] });
  assert.match(came.text, /Waited [\d.]+ s: it came/);
  assert.deepEqual([(came.out.structured as Args).done, (came.out.structured as Args).total], [2, 2], came.text);
  const stopped = await r.call('phone.act', { steps: [{ action: 'tap', x: 1, y: 2, waitFor: { text: 'Never', timeoutMs: 150 } }, next] });
  assert.match(stopped.text, /did not come in time[\s\S]*Step 2 did not run\./);
  assert.deepEqual(stopped.sent.map(([op]) => op), ['tap'], 'one tap, no enter');
});

test('a linked PC gets the call in the words it knows, and only what it cannot do needs a newer Autark there', BOUNDED, () => {
  const { registry } = rig();
  const wire = (name: string, args: Args) => registry.get(name)!.wire!(args as never);
  for (const [args, name, old] of [
    [{ action: 'tap', x: 1, y: 2, serial: 'S1' }, 'phone.tap', { x: 1, y: 2, serial: 'S1' }],
    [{ action: 'tap', x: 1, y: 2, bubble: true }, 'phone.tap', { x: 1, y: 2, bubble: true }],
    [{ action: 'swipe', x: 1, y: 2, toX: 3, toY: 4, durationMs: 400 }, 'phone.swipe', { x1: 1, y1: 2, x2: 3, y2: 4, durationMs: 400 }],
    [{ action: 'type', value: 'Haas', waitFor: { text: 'Sent' } }, 'phone.type', { text: 'Haas', waitFor: { text: 'Sent' } }],
    [{ action: 'press', key: 'back' }, 'phone.key', { key: 'back' }],
  ] as Array<[Args, string, Args]>) {
    assert.deepEqual(wire('phone.act', args), { name, args: old }, JSON.stringify(args));
    assert.ok(registry.get(name), `${name} still runs here, for a call from an older PC`);
  }
  const steps = { steps: [{ action: 'tap', x: 1, y: 2 }, { action: 'press', key: 'enter' }], serial: 'S1' };
  assert.deepEqual(wire('phone.act', steps), { name: 'phone.act', args: steps, since: '0.3.70' });
  assert.deepEqual(wire('phone.act', { action: 'press', key: 'show' }), { name: 'phone.key', args: { key: 'show' }, since: '0.3.76-beta.8' });
  assert.deepEqual(wire('phone.key', { key: 'Show' }), { name: 'phone.key', args: { key: 'Show' }, since: '0.3.76-beta.8' });
  assert.deepEqual(wire('phone.key', { key: 'wake' }), { name: 'phone.key', args: { key: 'wake' } });
  const showing = { steps: [{ action: 'press', key: 'home' }, { action: 'press', key: 'show' }] };
  assert.deepEqual(wire('phone.act', showing), { name: 'phone.act', args: showing, since: '0.3.76-beta.8' });
  const showSince = wire('phone.key', { key: 'show' }).since!; // beta.7 shipped without show, so a PC on it is refused before anything is sent
  assert.ok(compareAppVersions('0.3.76-beta.7', showSince) < 0);
  for (const version of ['0.3.76-beta.8', '0.3.76', '0.3.77']) assert.ok(compareAppVersions(version, showSince) >= 0, `show reaches a PC on ${version}`);
  assert.deepEqual(wire('phone.connect', { off: '192.168.1.5:5555' }), { name: 'phone.disconnect', args: { serial: '192.168.1.5:5555' } });
  assert.deepEqual(wire('phone.connect', { off: 4 }), { name: 'phone.connect', args: { off: 4 }, since: '0.3.70' });
  assert.deepEqual(wire('phone.connect', { phone: 4 }), { name: 'phone.connect', args: { phone: 4 }, since: '0.3.76-beta.7' });
  const since = wire('phone.connect', { phone: 4 }).since!; // how the registry compares before it sends
  for (const version of ['0.3.76-beta.3', '0.3.76-beta.6']) assert.ok(compareAppVersions(version, since) < 0, `${version}, a beta before full access, is refused`);
  for (const version of ['0.3.76-beta.7', '0.3.76', '0.3.77']) assert.ok(compareAppVersions(version, since) >= 0, `two PCs on ${version} may ask each other`);
  assert.deepEqual(wire('phone.connect', { address: '192.168.1.5:5555' }), { name: 'phone.connect', args: { address: '192.168.1.5:5555' } });
  assert.deepEqual(wire('phone.status', {}), { name: 'phone.devices', args: {} }, 'the list, as an older PC names it');
  assert.deepEqual(wire('phone.status', { serial: 'S1' }), { name: 'phone.status', args: { serial: 'S1' } });
  for (const name of ['tap', 'swipe', 'type', 'key']) assert.equal(registry.get(`phone.${name}`)?.hidden, 'phone.act', name);
  assert.equal(registry.get('phone.disconnect')?.hidden, 'phone.connect');
  assert.equal(registry.get('phone.act')?.hidden, undefined);
});
