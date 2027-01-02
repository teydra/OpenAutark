// calendar.meeting is calendar.save since 0.3.70 (its `action` read from the fields). Both go through the real registry and
// the real security gate: a meeting with others asks like a message, and in Secure mode a declined one stops before the
// tool runs, under the old name as under today's. That an old name runs as today's tool: tools/old-names.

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
const TODAY = ['calendar.save'];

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
