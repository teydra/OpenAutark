// call.look at a linked member's screen or camera (src/runtime/calls/linked-look.ts): only the PC holding the meeting is
// shown a window that is in it, and only pictures of the shape a window sends are taken from another PC.
// Owns: these assertions only. Never: a real link or window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord } from '../../../src/shared/model/call.ts';
import type { LookFrame } from '../../../src/shared/model/call-share.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog, writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { answerFrames } from '../../../src/runtime/calls/call-look.ts';
import { askAway, awayLegs, PEER_LOOK, serveLook } from '../../../src/runtime/calls/linked-look.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { agent, harness } from '../chat/harness.ts';

const LIVE = { live: () => true };
const pc = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id.slice(4), kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });
const FRAME: LookFrame = { mime: 'image/jpeg', dataBase64: '/9j/', width: 640, height: 360, at: 1, kind: 'camera' };

/** A company room with a call the PC `holder` holds and Momo's window is in, seen from the PC `self`. */
function setup(self: 'dev_ceo' | 'dev_momo', reply: () => unknown = () => ({ frames: [] })) {
  const h = harness();
  h.org.add(agent('ag_jonas', 'Jonas'));
  const chat = h.chats.create({ agentIds: ['ag_jonas'], createdBy: HUMAN_ID, lead: 'ag_jonas', settings: { room: true as const } });
  h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_momo', 'human', 1)", [chat.id]);
  const repo = new DevicesRepo(h.db);
  repo.upsert(pc(self, { self: true }));
  // seen from Momo's seat the CEO's PC is the employer's (joinedAs); from the CEO's PC Momo's is an employee's (personId)
  const company = self === 'dev_momo' ? pc('dev_ceo', { joinedAs: 'employee' } as Partial<DeviceRecord>) : pc('dev_ceo', { personId: 'per_dom' });
  for (const record of [company, pc('dev_momo', { personId: 'per_momo' }), pc('dev_other', { personId: 'per_momo' })].filter((one) => one.id !== self)) {
    if (record.personId) giveUser(h.db, record.personId, 'human', 1);
    repo.upsert(record);
  }
  const sent: Array<{ pc: string; method: string; params: unknown }> = [];
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Dominik' } }) },
    log: { info: () => undefined, warn: () => undefined },
    devices: { online: () => true, call: async (to: string, method: string, params: unknown) => { sent.push({ pc: to, method, params }); return reply(); } },
  });
  const s = h.services as RuntimeServices;
  const id = new CallLog(() => s).start(chat.id, { key: 'pc', name: 'office' });
  const row = h.chats.messages(chat.id, { limit: 50 }).find((m) => callRecord(m)?.id === id)!.id;
  writeCallRow(s, row, (call) => ({ ...call, pc: 'dev_ceo', holderOut: true, joined: [{ participant: 'device:pc', name: 'MacBook', pc: 'dev_momo', person: 'Momo' }] }));
  return { ...h, s, chat, id, sent };
}

test('the PC holding the call asks the member\'s PC and takes only pictures of a window\'s shape', async () => {
  let answer: unknown = { frames: [FRAME, { ...FRAME, kind: 'other' }, { ...FRAME, width: -1 }, null] };
  const h = setup('dev_ceo', () => answer);
  const legs = awayLegs(h.s, h.chat.id, h.id);
  assert.deepEqual(legs, [{ id: 'dev_momo/device:pc', name: 'Momo' }], 'also with the holder out');
  const ask = { conversationId: h.chat.id, callId: h.id, leg: legs[0]!, seconds: 0, by: 'Jonas' };
  assert.deepEqual(await askAway(h.s, ask), [FRAME]);
  assert.deepEqual(h.sent, [{ pc: 'dev_momo', method: PEER_LOOK, params: { conversationId: h.chat.id, callId: h.id, to: 'dev_momo/device:pc', seconds: 0, by: 'Jonas' } }]);
  answer = Promise.reject(new Error('unknown method'));
  assert.deepEqual(await askAway(h.s, ask), [], 'an older app: no picture, no error');
});

test('the member\'s PC shows a window in the call to the holding PC only', async () => {
  const h = setup('dev_momo');
  const asked: unknown[] = [];
  h.bus.on('calls.look', (look) => { asked.push([look.device, look.away, look.by]); answerFrames(h.s, look.requestId, look.device, [FRAME]); });
  const ask = { conversationId: h.chat.id, callId: h.id, to: 'dev_momo/device:pc', seconds: 0, by: 'Jonas' };
  assert.deepEqual(await serveLook(h.s, ask, 'dev_ceo', LIVE), { frames: [FRAME] });
  assert.deepEqual(asked, [['pc', true, 'Jonas']]);
  await assert.rejects(serveLook(h.s, ask, 'dev_other', LIVE), /holding the meeting/, 'another linked PC');
  await assert.rejects(serveLook(h.s, { ...ask, to: 'dev_momo/device:phone' }, 'dev_ceo', LIVE), /holding the meeting/, 'a window that is not in the call');
  await assert.rejects(serveLook(h.s, ask, 'dev_ceo', { live: () => false }), /holding the meeting/, 'no live leg here');
  assert.equal(asked.length, 1, 'no window was asked for a refused look');
  assert.deepEqual(awayLegs(h.s, h.chat.id, h.id), [], 'a PC that does not hold the call asks nobody');
});

test('the holding PC passes the chosen source to the member and accepts no substitute or mixed reply', async () => {
  let frames = [FRAME];
  const h = setup('dev_ceo', () => ({ frames }));
  const ask = { conversationId: h.chat.id, callId: h.id, leg: awayLegs(h.s, h.chat.id, h.id)[0]!, seconds: 2, by: 'Jonas' };
  assert.deepEqual(await askAway(h.s, { ...ask, kind: 'screen' }), []);
  assert.deepEqual(h.sent[0].params, { conversationId: h.chat.id, callId: h.id, to: 'dev_momo/device:pc', seconds: 2, by: 'Jonas', kind: 'screen' });
  assert.deepEqual(await askAway(h.s, { ...ask, kind: 'camera' }), [FRAME]);
  frames = [FRAME, { ...FRAME, kind: 'screen' }];
  assert.deepEqual(await askAway(h.s, ask), [], 'one unqualified look cannot receive both');
});

test('the member asks its window for the requested kind only, and rejects invalid requests', async () => {
  const h = setup('dev_momo');
  const kinds: unknown[] = [];
  h.bus.on('calls.look', (look) => { kinds.push(look.kind); answerFrames(h.s, look.requestId, look.device, [FRAME]); });
  const ask = { conversationId: h.chat.id, callId: h.id, to: 'dev_momo/device:pc', seconds: 0, by: 'Jonas' };
  await assert.rejects(serveLook(h.s, { ...ask, kind: 'both' }, 'dev_ceo', LIVE), /Choose camera or screen/);
  assert.deepEqual(await serveLook(h.s, { ...ask, kind: 'screen' }, 'dev_ceo', LIVE), { frames: [] });
  assert.deepEqual(await serveLook(h.s, { ...ask, kind: 'camera' }, 'dev_ceo', LIVE), { frames: [FRAME] });
  assert.deepEqual(kinds, ['screen', 'camera']);
});

test('a picture that comes back after the window left is dropped', async () => {
  const h = setup('dev_momo');
  let live = true;
  h.bus.on('calls.look', (look) => { live = false; answerFrames(h.s, look.requestId, look.device, [FRAME]); });
  assert.deepEqual(await serveLook(h.s, { conversationId: h.chat.id, callId: h.id, to: 'dev_momo/device:pc', seconds: 0, by: 'Jonas' }, 'dev_ceo', { live: () => live }), { frames: [] });
});
