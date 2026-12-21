// Step 6 of the simpler tool set (0.3.70): chat.delete is chat.edit with delete: true, patterns.find and patterns.load are
// agents.templates, calendar.meeting is calendar.save (its `action` read from the fields), media.look is media.view (and
// fileId is file). Each old call and today's form go through the real registry and the real security gate side by side:
// the gate is asked the same, the tool runs with the same arguments, and the answer is the same but for the line that
// names the new tool. In Secure mode a declined message stops both before the tool runs.
// Owns: these assertions and the rig. Never: a real calendar, chat or media library – the tools' own runs are
// tested in their folders (calendar/meeting-tool, tools/chat-messages, patterns/*, media/look-tool, tools/media-view).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import type { GateRequest } from '../../../src/runtime/security/gate-types.ts';
import { ctxFor, setup } from './helpers.ts';

const BOUNDED = { timeout: 20_000 };
type Args = Record<string, unknown>;
const TODAY = ['chat.edit', 'agents.templates', 'calendar.save', 'media.view'];
const FILE = 'a'.repeat(64);

/** Today's tools in the real registry behind the real gate; each run only records the arguments it got. */
function rig(mode: 'trust' | 'secure' = 'trust') {
  const h = setup();
  h.settings.update({ profile: { name: 'Mia' }, security: securityDefaults(mode) } as never);
  const security = new Security({ services: () => h.services as never, waitMs: 5_000 });
  (h.services as unknown as Args).security = security;
  const gate: Array<Partial<GateRequest>> = [];
  const asked = security.gate.bind(security);
  security.gate = (request: GateRequest) => {
    const { capability, app, path: file, job, scope, summary } = request;
    gate.push({ capability, ...(app ? { app } : {}), ...(file ? { path: file } : {}), ...(job ? { job } : {}), ...(scope ? { scope } : {}), summary });
    return asked(request);
  };
  const ran: Array<[string, Args]> = [];
  const registry = new Registry({ services: () => h.services });
  for (const tool of builtinTools().filter((one) => TODAY.includes(one.name))) {
    registry.register({ ...tool, worksWhen: undefined, run: async (args) => { ran.push([tool.name, JSON.parse(JSON.stringify(args))]); return { content: [{ type: 'text', text: `${tool.name} ran` }] }; } });
  }
  /** Answers the one card the call raises (and says which switch asked); undefined when none came. */
  const answer = async (with_: 'once' | 'decline'): Promise<string | undefined> => {
    for (let n = 0; n < 100; n++) {
      const [request] = security.requests();
      if (request) { security.answer(request.id, with_); return request.capability; }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return undefined;
  };
  let calls = 0;
  // Each call is its own turn: a second Secure refusal in the same turn and chat is only a short reference to the first
  // (service.ts reasonFor), and the old and today's call are compared as the first of their turn.
  const call = async (name: string, args: Args, card?: 'once' | 'decline') => {
    gate.length = 0;
    ran.length = 0;
    const n = ++calls;
    const [out, asking] = await Promise.all([registry.call(name, args, ctxFor(h, { runId: `run_${n}` }), `call_${n}`), card ? answer(card) : undefined]);
    const text = out.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    return { out, text, asking, gate: [...gate], ran: [...ran] };
  };
  return { h, call };
}

const plain = (text: string) => text.replace(/^[\w.]+ is now [\w.]+\.\n/, '');

// [what, the old name and its arguments, today's name and arguments, 'message' when the gate is asked about one]
const SAME: Array<[string, string, Args, string, Args, 'message'?]> = [
  ['a message deleted by seq', 'chat.delete', { chatId: 'CHAT', seq: 3 }, 'chat.edit', { chat: 'CHAT', seq: 3, delete: true }],
  ['a message deleted by id', 'chat.delete', { messageId: 'msg_1' }, 'chat.edit', { messageId: 'msg_1', delete: true }],
  ['a message edited with the old chatId', 'chat.edit', { chatId: 'CHAT', seq: 3, text: 'Draft by 6' }, 'chat.edit', { chat: 'CHAT', seq: 3, text: 'Draft by 6' }],
  ['all example teams', 'patterns.find', {}, 'agents.templates', {}],
  ['example teams for a query', 'patterns.find', { query: 'agency' }, 'agents.templates', { query: 'agency' }],
  ['one example team', 'patterns.load', { id: 'small-agency' }, 'agents.templates', { id: 'small-agency' }],
  ['an entry of my own', 'calendar.meeting', { action: 'create', title: 'Focus', start: '2026-12-21T09:00', minutes: 60 }, 'calendar.save', { title: 'Focus', start: '2026-12-21T09:00', minutes: 60 }],
  ['a company entry', 'calendar.meeting', { action: 'create', title: 'Shipped 0.3.70', start: '2026-12-21', company: true }, 'calendar.save', { title: 'Shipped 0.3.70', start: '2026-12-21', company: true }],
  ['a meeting with others', 'calendar.meeting', { action: 'create', title: 'Sync', start: '2026-12-21T14:00', with: ['bob@example.com'] }, 'calendar.save', { title: 'Sync', start: '2026-12-21T14:00', with: ['bob@example.com'] }, 'message'],
  ['a changed meeting', 'calendar.meeting', { action: 'change', id: 'evt_1', start: '2026-12-22T14:00' }, 'calendar.save', { id: 'evt_1', start: '2026-12-22T14:00' }, 'message'],
  ['a cancelled meeting', 'calendar.meeting', { action: 'cancel', id: 'evt_1', comment: 'Ill today' }, 'calendar.save', { id: 'evt_1', cancel: true, comment: 'Ill today' }, 'message'],
  ['an answered invitation', 'calendar.meeting', { action: 'answer', id: 'evt_2', answer: 'tentative' }, 'calendar.save', { id: 'evt_2', answer: 'tentative' }, 'message'],
  ['a video watched', 'media.look', { fileId: FILE }, 'media.view', { file: FILE }],
  ['a video watched with frames', 'media.look', { fileId: FILE, frames: 3 }, 'media.view', { file: FILE, frames: 3 }],
  ['an image with the old fileId', 'media.view', { fileId: FILE }, 'media.view', { file: FILE }],
];

test('step 6: each old call is today\'s – the same gate, the same arguments into the tool, the same answer', BOUNDED, async () => {
  const { h, call } = rig();
  const chatId = (args: Args): Args => JSON.parse(JSON.stringify(args).replaceAll('"CHAT"', JSON.stringify(h.chat.id)));
  for (const [what, oldName, oldArgs, name, args, needs] of SAME) {
    const before = await call(oldName, chatId(oldArgs));
    const now = await call(name, chatId(args));
    assert.equal(now.out.isError, undefined, `${what}: ${now.text}`);
    assert.deepEqual(before.gate, now.gate, `${what}: the gate is asked the same`);
    assert.deepEqual(now.gate.map((row) => row.capability), needs ? ['message'] : [], `${what}: what the gate is asked`);
    assert.deepEqual(before.ran, now.ran, `${what}: the tool runs with the same arguments`);
    assert.equal(now.ran.length, 1, `${what}: it ran`);
    assert.equal(plain(before.text), now.text, what);
    if (oldName !== name) assert.ok(before.text.startsWith(`${oldName} is now ${name}.\n`), `${what}: the answer names the new tool`);
  }
});

test('step 6: a meeting with others and every change of one go through the message switch, as before; a new entry of my own does not', BOUNDED, async () => {
  const { call } = rig();
  const card = (rows: Array<Partial<GateRequest>>) => rows.map((row) => row.capability);
  assert.deepEqual(card((await call('calendar.save', { id: 'evt_1', answer: 'accepted' })).gate), ['message']);
  assert.deepEqual(card((await call('calendar.save', { id: 'evt_1', cancel: true })).gate), ['message']);
  assert.deepEqual(card((await call('calendar.save', { id: 'evt_1', title: 'Renamed' })).gate), ['message']);
  assert.deepEqual(card((await call('calendar.save', { title: 'Sync', start: '2026-12-21T14:00', with: ['bob@example.com'] })).gate), ['message']);
  assert.deepEqual(card((await call('calendar.save', { title: 'Focus', start: '2026-12-21T09:00' })).gate), []);
  assert.deepEqual(card((await call('calendar.save', { title: 'Focus', start: '2026-12-21T09:00', with: [] })).gate), [], 'nobody invited');
});

test('step 6: a path for media.view is a file on this PC either way; a stored file is not', BOUNDED, async () => {
  const { call } = rig();
  const path = await call('media.view', { path: 'pics/logo.png' });
  assert.deepEqual(path.gate.map((row) => row.capability), ['read']);
  assert.match(String(path.gate[0]?.path), /pics[\\/]logo\.png$/);
  assert.deepEqual((await call('media.look', { fileId: FILE })).gate, []);
  assert.deepEqual((await call('media.view', { file: FILE })).gate, []);
});

test('step 6, Secure mode: a declined message stops the old and today\'s calendar call before the tool runs, with the same answer', BOUNDED, async () => {
  const { call } = rig('secure');
  const pairs: Array<[Args, Args]> = [
    [{ action: 'change', id: 'evt_1', start: '2026-12-22T14:00' }, { id: 'evt_1', start: '2026-12-22T14:00' }],
    [{ action: 'cancel', id: 'evt_1' }, { id: 'evt_1', cancel: true }],
    [{ action: 'answer', id: 'evt_2', answer: 'declined' }, { id: 'evt_2', answer: 'declined' }],
    [{ action: 'create', title: 'Sync', start: '2026-12-21T14:00', with: ['bob@example.com'] }, { title: 'Sync', start: '2026-12-21T14:00', with: ['bob@example.com'] }],
  ];
  for (const [oldArgs, args] of pairs) {
    const before = await call('calendar.meeting', oldArgs, 'decline');
    const now = await call('calendar.save', args, 'decline');
    assert.equal(now.asking, 'message', JSON.stringify(args));
    assert.equal(before.asking, 'message', JSON.stringify(oldArgs));
    assert.deepEqual([before.ran, now.ran], [[], []], 'the tool never ran');
    assert.equal(now.out.isError, true);
    assert.deepEqual(before.gate, now.gate);
    assert.equal(plain(before.text), now.text);
  }
});
