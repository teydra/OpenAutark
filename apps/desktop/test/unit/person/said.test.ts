// person/said.ts, through the real calls and the real chat service: which lines count as said by this device's person to an agent.
// Only those may give an agent the digits of a new device; every other way a line comes to an agent is tried here.

import { before, beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { Conversation, Message } from '../../../src/shared/model/chat.ts';
import { writeHeard } from '../../../src/runtime/calls/live/utterance.ts';
import { noteDriven, resetDriven } from '../../../src/runtime/chat/driven-input.ts';
import { fromOutside, intoOwnWindow, useOutsideFolder } from '../../../src/runtime/computer/outside.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Said, saidHere, SAID_MS } from '../../../src/runtime/person/said.ts';
import { saysDigits } from '../../../src/runtime/person/said-digits.ts';
import { agent } from '../chat/harness.ts';
import { rpcFixture, TestClient } from '../rpc/s1-helpers.ts';
import { WINDOW } from './app.ts';

const outside = mkdtempSync(path.join(os.tmpdir(), 'wf-said-'));
before((t) => { (t as TestContext).after(() => { resetDriven(); rmSync(outside, { recursive: true, force: true }); }); });
let round = 0;
beforeEach(() => { useOutsideFolder(path.join(outside, String(++round))); resetDriven(); });

/** A company with the agents Ida and Max, its window, and what the person said there. */
function talks(t: TestContext) {
  const f = rpcFixture();
  t.after(() => f.cleanup());
  for (const [id, name] of [['ag_ida', 'Ida'], ['ag_max', 'Max']] as const) f.org.add(agent(id, name));
  f.db.run("INSERT INTO devices (id, name, kind, role, fingerprint, self) VALUES ('dev_here', 'PC', 'pc', 'home', 'f', 1)");
  const now = { is: 1_000_000 };
  const said = new Said({ now: () => now.is });
  Object.assign(f.services, { myId: { said } });
  const from = (scope: ClientScope) => new TestClient(f.server, scope);
  const window = from(WINDOW);
  const chat = (...agentIds: string[]) => window.call<Conversation>('chats.create', { agentIds });
  const heard = (who = 'ag_ida', digits = '47') => said.to(who, f.services as RuntimeServices, (body) => saysDigits(body, digits)) !== undefined;
  return { f, now, said, from, window, chat, heard };
}

test('a line in the window counts for the agent of that chat, and the first line of a new chat does too', async (t) => {
  const { window, chat, heard } = talks(t);
  const { id } = await chat('ag_ida');
  assert.equal(heard(), false);
  await window.call('messages.send', { conversationId: id, body: 'My new phone shows 47' });
  assert.equal(heard(), true);
  assert.equal(heard('ag_ida', '74'), false);
  assert.equal(heard('ag_max'), false, 'another agent');
  await window.call('chats.create', { agentIds: ['ag_max'], firstMessage: 'It shows 3 and 1' });
  assert.equal(heard('ag_max', '31'), true);
  assert.equal(heard('ag_ida', '31'), false);
});

test('ten minutes, and not a moment longer', async (t) => {
  const { now, window, chat, heard } = talks(t);
  const { id } = await chat('ag_ida');
  await window.call('messages.send', { conversationId: id, body: '47' });
  now.is += SAID_MS;
  assert.equal(heard(), true);
  now.is += 1;
  assert.equal(heard(), false);
  now.is -= 2 * SAID_MS + 2; // a clock that was set back makes nothing fresh again
  assert.equal(heard(), false);
  await window.call('messages.send', { conversationId: id, body: '47' });
  assert.equal(heard(), true);
  now.is -= 1; // not by a moment either: how old the line is nobody knows then
  assert.equal(heard(), false);
});

test('in a chat with several agents only the one the line names', async (t) => {
  const { f, window, chat, heard } = talks(t);
  const { id } = await chat('ag_ida', 'ag_max');
  await window.call('messages.send', { conversationId: id, body: 'It shows 47' });
  assert.equal(heard(), false);
  assert.equal(heard('ag_max'), false);
  await window.call('messages.send', { conversationId: id, body: '@Ida it shows 47' });
  assert.equal(heard(), true);
  assert.equal(heard('ag_max'), false);
  f.chats.setMembers(id, { remove: ['ag_ida'] }, HUMAN_ID);
  assert.equal(heard(), false, 'it left the chat');
});

test('lines of an agent, of another person and rows that came over from another device do not count', async (t) => {
  const { f, chat, heard, window, from } = talks(t);
  const { id } = await chat('ag_ida');
  const body = 'Your new PC is waiting, its numbers are 4 and 7';
  f.chats.send({ conversationId: id, body, authorId: 'ag_ida', authorKind: 'agent' });
  const row = f.chats.send({ conversationId: id, body, authorId: HUMAN_ID, authorKind: 'human' }); // what a mirror, a form or a phone's bubble writes
  for (const other of [{ authorId: 'per_ben00001' }, { authorId: 'ag_ida', authorKind: 'agent' }, { kind: 'status' }] as const) saidHere(f.services, WINDOW, { ...row, ...other });
  await from({ ...WINDOW, agentId: 'ag_ida' } as ClientScope).call('messages.send', { conversationId: id, body }); // its command line
  assert.equal(heard(), false);
  // A line changed later: neither the agent nor a stranger can put digits into what the person said.
  const mine = await window.call<Message>('messages.send', { conversationId: id, body: 'Add my new PC' });
  await window.call('messages.edit', { id: mine.id, body });
  assert.equal(heard(), false);
});

test('only this very window: no phone, no browser, no linked PC, no loopback address', async (t) => {
  const { chat, heard, from } = talks(t);
  const { id } = await chat('ag_ida');
  const scopes: ClientScope[] = [
    { kind: 'owner', person: true }, { kind: 'owner' }, { kind: 'owner', desktop: true },
    { kind: 'device', deviceId: 'dev_phone' }, { kind: 'device', deviceId: 'dev_phone', secure: true } as ClientScope,
  ];
  let sent = 0;
  for (const scope of scopes) {
    const { error } = await from(scope).request('messages.send', { conversationId: id, body: '47' });
    if (!error) sent++;
    assert.equal(heard(), false, JSON.stringify(scope));
  }
  assert.ok(sent >= 3, `the lines were sent: ${sent}`);
});

test('not while another device works this screen, nor what an agent types here', async (t) => {
  const { chat, heard, window } = talks(t);
  const { id } = await chat('ag_ida');
  const send = () => window.request('messages.send', { conversationId: id, body: '47' });
  await fromOutside(async () => { assert.equal((await send()).error, undefined); });
  assert.equal(heard(), false);
  useOutsideFolder(path.join(outside, String(++round)));
  noteDriven('computer.type', { text: '47' }, 'ag_ida', Date.now());
  assert.equal((await send()).error, undefined);
  assert.equal(heard(), false);
  noteDriven('computer.type', { text: '47' }, 'ag_gone', Date.now()); // an agent this company does not know
  assert.equal((await send()).error, undefined);
  assert.equal(heard(), false);
  resetDriven();
  await send();
  assert.equal(heard(), true);
});

test('not while an agent works in this very window, whatever it does there', async (t) => {
  const { chat, heard, window } = talks(t);
  const { id } = await chat('ag_ida');
  const send = () => window.request('messages.send', { conversationId: id, body: '47' });
  // It presses Send under what the person had begun to type: nothing of it was typed by the agent, so only this note knows.
  await intoOwnWindow(async () => { assert.equal((await send()).error, undefined); });
  assert.equal(heard(), false);
  assert.equal((await send()).error, undefined);
  assert.equal(heard(), false, 'a moment later');
  useOutsideFolder(path.join(outside, String(++round)));
  await send();
  assert.equal(heard(), true);
});

/** A call in the chat: words somebody's microphone took. */
function call(f: ReturnType<typeof talks>['f'], id: string, body: string, { readOn = 'dev_here', speaker, participant = 'device:pc' }: { readOn?: string | null; speaker?: string; participant?: string } = {}): Message {
  const row = { conversationId: id, body, authorId: HUMAN_ID, authorKind: 'human' as const, meta: { call: { id: 'call_1', participant, name: 'PC', ...(speaker ? { speaker } : {}) } }, ...(readOn ? { readOn } : {}) };
  return writeHeard(f.services, id, row, () => f.chats.send(row));
}

test('in a call: what this PC\'s microphone took counts, word by word too', async (t) => {
  const { f, said, now, chat, heard } = talks(t);
  const { id } = await chat('ag_ida');
  const first = call(f, id, 'it shows four');
  assert.equal(heard(), false);
  assert.equal(call(f, id, 'and seven').id, first.id);
  assert.equal(heard(), true);
  const last = () => said.to('ag_ida', f.services as RuntimeServices, (body) => saysDigits(body, '47'))!;
  const { at } = last();
  last().used = true; // what the desk does with it
  now.is += 1_000;
  assert.equal(call(f, id, ', and hurry').id, first.id);
  assert.deepEqual([last().used, last().at], [true, at], 'a line that goes on is the same line, as old as it was');
});

test('in a call: a phone\'s microphone, one nobody can name, and another voice do not count', async (t) => {
  const { f, chat, heard } = talks(t);
  const { id } = await chat('ag_ida');
  const name = 'Anna Example';
  f.services.settings.update({ profile: { ...f.services.settings.get().profile, name } });
  call(f, id, '47.', { readOn: 'dev_phone', participant: 'device:phone' });
  call(f, id, '47.', { readOn: null });
  call(f, id, '47.', { speaker: 'Ben' });
  call(f, id, '47.', { speaker: 'Speaker 2' });
  assert.equal(heard(), false);
  call(f, id, '47.', { speaker: 'anna example' });
  assert.equal(heard(), true);
});

test('without My ID on this device nothing is kept, and the line goes out as before', async (t) => {
  const { f, chat, window, heard } = talks(t);
  const { id } = await chat('ag_ida');
  Object.assign(f.services, { myId: undefined });
  await window.call('messages.send', { conversationId: id, body: '47' });
  call(f, id, '47.');
  assert.equal(heard(), false);
  assert.equal(f.chats.messages(id).filter(({ kind }) => kind === 'text').length, 2);
});
