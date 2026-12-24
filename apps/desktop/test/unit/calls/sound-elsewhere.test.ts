// 7.1.16: whose device has the sound, asked where the answer can be old. The call's row is written by the PC that holds the
// call, so on any other PC it still names the earlier device for a moment after a Join: that old row neither refuses the
// Join its microphone (CallLog.soundElsewhere) nor cuts off the page that just joined (conversation-parts.ts outOf).
// Owns: these assertions only. Never: audio, a mesh or a provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { CallRecord } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { entered, outOf, type TalkingChat } from '../../../src/shared/voice/conversation-parts.ts';
import { agent, harness } from '../chat/harness.ts';

const WINDOW = { key: 'pc', name: 'Ben PC', personId: 'user:1' };
const HERE = '/device:pc', PHONE = 'dev_anna/device:dev_phone', QUIET = { quiet: true as const };

/** Anna's PC holds the call and writes its row; Ben is in it with his phone and this window. `sound`: which of them has his sound (the other one is quiet), in which epoch. */
const theirs = (startedAt: number, sound: string, audioSeq: number): CallRecord => ({
  id: 'call_1', participant: 'device:pc', name: 'Anna PC', pc: 'dev_anna', personId: 'user:9', startedAt, lines: [],
  joined: [{ participant: 'device:dev_phone', name: 'Ben phone', pc: 'dev_anna', personId: 'user:1', ...(sound === PHONE ? {} : QUIET) }, { participant: 'device:pc', name: 'Ben PC', personId: 'user:1', ...(sound === HERE ? {} : QUIET) }],
  sound: { 'user:1': sound }, audioSeq,
});

function otherPc(t: { after: (fn: () => void) => void }) {
  const h = harness();
  t.after(h.cleanup);
  h.org.add(agent('ag_alex', 'Alex'));
  const services = h.services as RuntimeServices;
  const chat = h.chats.create({ agentIds: ['ag_alex'], createdBy: HUMAN_ID });
  const log = new CallLog(() => services);
  t.after(() => log.stop());
  const first = theirs(h.clock.now(), PHONE, 3);
  const row = h.chats.send({ conversationId: chat.id, body: 'Call from Anna PC', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Call from Anna PC' }, call: first } });
  return {
    elsewhere: () => log.soundElsewhere(chat.id, 'call_1', WINDOW),
    join: (handoff: boolean) => log.attach(chat.id, 'call_1', WINDOW, { handoff }),
    /** The row as Anna's PC wrote it comes here. */
    comes: (sound: string, epoch: number) => writeCallRow(services, row.id, () => theirs(first.startedAt, sound, epoch)),
  };
}

test('a Join asks for the sound: the row that does not know it yet refuses nothing, the row that answers it counts, a later one too', (t) => {
  const s = otherPc(t);
  s.join(true);
  assert.equal(s.elsewhere(), false, 'asked just now, the row is from before');
  s.comes(HERE, 4);
  assert.equal(s.elsewhere(), false, 'it is here');
  s.comes(PHONE, 5);
  assert.equal(s.elsewhere(), true, 'the phone took it back');
});

test('the Join lost against another one: the row that says so counts', (t) => {
  const s = otherPc(t);
  s.join(true);
  s.comes(PHONE, 5);
  assert.equal(s.elsewhere(), true);
});

test('a device that asked for the sound and comes in again without asking, before the row knows of it: its asking still counts', (t) => {
  const s = otherPc(t);
  s.join(true);
  s.join(false); // a reconnect, or its next line
  assert.equal(s.elsewhere(), false);
  s.comes(PHONE, 5);
  assert.equal(s.elsewhere(), true, 'until a newer row says otherwise');
});

test('a device that comes in without asking for the sound stays quiet beside the one that has it', (t) => {
  const s = otherPc(t);
  s.join(false);
  assert.equal(s.elsewhere(), true);
});

const joined = (answer: object): TalkingChat => {
  const chat = { id: 'v1', conversationId: 'c1', title: '', starting: true, sentSeq: null, awaiting: false, sending: false, pending: '', spoken: new Set() } as unknown as TalkingChat;
  entered(chat, { callId: 'call_1', holder: HERE, joined: true, ...answer } as never);
  return chat;
};

test('the page that joined hears an old row first: it talks on until its own sound went to the other device', () => {
  const chat = joined({});
  assert.equal(outOf(chat, theirs(0, PHONE, 3)), false, 'a row from before its Join');
  assert.equal(outOf(chat, theirs(0, HERE, 4)), false);
  assert.equal(outOf(chat, theirs(0, PHONE, 5)), true, 'taken to the phone');
});

test('the page whose Join was answered with the sound goes quiet at the first row that names the other device', () => {
  assert.equal(outOf(joined({ sound: true }), theirs(0, PHONE, 5)), true);
});

test('a device that lost its connection and comes back talks on, though the sound went to the person\'s other device meanwhile: nobody took it', () => {
  const chat = joined({ sound: true });
  const [phone, window] = theirs(0, HERE, 4).joined!;
  const row = { ...theirs(0, PHONE, 5), joined: [phone!, { ...window!, quiet: undefined }] };
  assert.equal(outOf(chat, { ...row, joined: [phone!] }), false, 'out of the row for a while');
  assert.equal(outOf(chat, row), false, 'back in it');
});

test('beside another person\'s device nothing but the person\'s own devices counts', () => {
  const chat = joined({ sound: true });
  const alone: CallRecord = { ...theirs(0, HERE, 4), joined: [{ participant: 'device:pc', name: 'Ben PC', personId: 'user:1' }, { participant: 'device:dev_kim', name: 'Kim', pc: 'dev_anna', personId: 'user:3' }], sound: { 'user:1': HERE, 'user:3': 'dev_anna/device:dev_kim' } };
  assert.equal(outOf(chat, alone), false);
  const nobody: CallRecord = { ...alone, joined: alone.joined!.map(({ personId: _personId, ...leg }) => leg) };
  assert.equal(outOf(chat, nobody), false, 'a leg without a proven person has its own sound');
  assert.equal(outOf(chat, { ...alone, endedAt: 1 }), true, 'the call is over');
});
