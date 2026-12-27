// Agent-created meetings: the invitation list and time belong to the initial chat write.
// Owns: chat.open and its shared clock with chat.update. Never: real accounts, network or timers.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { validate } from '../../../src/runtime/tools/validate.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { FakeNumbers, OWNER } from '../devices/sync-net.ts';
import { runToday } from '../tools/today.ts';
import { agent, harness } from './harness.ts';

const anna = 'per_anna000000';
const meeting = { access: 'restricted', title: 'Review', with: 'ag_ben' };

function setup() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava', { spaceId: 'spc_design' }));
  h.org.add(agent('ag_ben', 'Ben', { spaceId: 'spc_design' }));
  h.org.add(agent('ag_fin', 'Finn', { spaceId: 'spc_finance' }));
  h.db.run(`INSERT INTO people (id, name, status, scopes, created_at, updated_at) VALUES (?, 'Anna Berg', 'active', '{"spaces":["spc_design"]}', 0, 0)`, [anna]);
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Sam', timezone: 'Europe/Vienna' } }) },
    people: { nameOf: (id: string) => id === anna ? 'Anna Berg' : 'Sam', get: () => undefined },
  });
  const run = async (args: Record<string, unknown>, conversationId?: string, name = 'chat.open') => {
    const ctx = {
      agent: h.org.get('ag_ava')!, runId: 'run_ava', mode: 'general', services: h.services,
      signal: new AbortController().signal, status: () => {}, conversationId,
    } as unknown as ToolContext;
    const out = await runToday(chatTools, name, args, ctx);
    const text = (out.content[0] as { text: string }).text;
    return { failed: out.isError === true, text };
  };
  const open = async (args: Record<string, unknown>) => {
    const out = await run(args);
    assert.equal(out.failed, false, out.text);
    return h.chats.get(JSON.parse(out.text).chatId)!;
  };
  const members = (id: string) => h.chats.members(id).map((m) => m.memberId).sort();
  return { ...h, run, open, members };
}

test('chat.open invites only the named members; a local time and duration survive a move', async () => {
  const h = setup();
  const args = { ...meeting, with: [anna, 'ag_ben', 'Ben'], start: '2026-11-16T15:00', end: '2026-11-16T15:30' };
  const schema = chatTools.find((tool) => tool.name === 'chat.open')!.inputSchema;
  assert.deepEqual(validate(args, schema), []);
  const chat = await h.open(args);
  assert.equal(chat.createdBy, 'ag_ava');
  assert.equal(chat.settings.meeting, 'restricted');
  assert.equal(chat.settings.room, undefined);
  assert.equal(chat.settings.everyone, undefined);
  assert.equal(chat.settings.ownOf, undefined);
  assert.deepEqual(h.members(chat.id), ['ag_ava', 'ag_ben', anna]);
  assert.deepEqual(chat.settings.when, { start: Date.UTC(2026, 10, 16, 14), end: Date.UTC(2026, 10, 16, 14, 30) });
  const move = await h.run({ chat: chat.id, start: '2026-11-17T15:00' }, chat.id, 'chat.update');
  assert.equal(move.failed, false, move.text);
  assert.deepEqual(h.chats.get(chat.id)?.settings.when, { start: Date.UTC(2026, 10, 17, 14), end: Date.UTC(2026, 10, 17, 14, 30) });
});

test('one invitee makes a new meeting, not a direct chat; room still means company access without mass invitations', async () => {
  const h = setup();
  const direct = await h.open({ with: 'ag_ben' });
  const restricted = await h.open(meeting);
  assert.notEqual(restricted.id, direct.id);
  assert.equal(restricted.settings.meeting, 'restricted');
  assert.equal(restricted.settings.when, undefined);
  assert.deepEqual(h.members(restricted.id), ['ag_ava', 'ag_ben']);
  const change = await h.run({ chat: restricted.id, add: ['per_ava'] }, restricted.id, 'chat.update');
  assert.equal(change.failed, true);
  assert.match(change.text, /Unknown member id/);
  const room = await h.open({ with: 'ag_ben', room: true, start: '+2h' });
  assert.equal(room.settings.room, true);
  assert.equal(room.settings.everyone, undefined);
  assert.equal(room.settings.meeting, undefined);
  assert.deepEqual(h.members(room.id), ['ag_ava', 'ag_ben']);
  assert.deepEqual(room.settings.when, { start: h.clock.now() + 7_200_000, end: h.clock.now() + 10_800_000 });
});

test('invalid meeting requests create nothing, not even a normal chat or a direct one', async () => {
  const h = setup();
  const count = () => h.db.all('SELECT id FROM conversations').length;
  const before = count();
  for (const change of [
    { access: 'company' }, { room: true }, { hidden: true }, { parent: 'ch_other' }, { title: ' ' },
    { with: 'per_ben' }, { with: ['ag_ben', 'ag_Ben'] }, { with: [anna, 'ag_fin'] }, { with: [anna, 'Nobody'] }, { end: '+2h' }, { start: '' },
    { start: 'bad' }, { start: '2025-01-01' }, { start: '+2h', end: '+1h' }, { start: '+1h', end: '+8d' },
  ]) assert.equal((await h.run({ ...meeting, ...change })).failed, true, JSON.stringify(change));
  assert.equal((await h.run({ with: 'ag_ben', start: '+1h' })).failed, true);
  assert.equal(count(), before);
});

test('human in another CEO’s own chat never silently invites this PC’s CEO', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: 'human', settings: { ownOf: anna } });
  const numbers = new FakeNumbers(h.bus, { user: 1, device: 1 });
  numbers.know({ list: 'users', entry: OWNER });
  numbers.know({ list: 'users', entry: { n: 2, kind: 'human', name: 'Anna', role: 'ceo', ref: anna, status: 'active' } });
  h.services.numbers = numbers;
  const out = await h.run({ ...meeting, with: ['human', 'ag_ben'] }, chat.id);
  assert.equal(out.failed, true);
  assert.match(out.text, /different CEO/);
  const byName = await h.run({ ...meeting, with: ['Sam', 'ag_ben'] }, chat.id);
  assert.equal(byName.failed, false, byName.text);
  const local = await h.open({ ...meeting, with: ['human', 'ag_ben'] });
  assert.equal(local.settings.ownOf, 'human');
  assert.deepEqual(h.members(local.id), ['ag_ava', 'ag_ben', 'human']);
});
