// 7.1.14: Call or Accept on a device while another device already talks in that call. Pages with the real start (call-start.ts,
// startLive, VoiceSessions) on the real RPC table and call log. A person's two devices never listen side by side: Call where
// the call is not known brings it here, Call on the device whose sound the person took elsewhere says so and leaves the call as
// it is. Beside another person's device a page reads nothing out until it heard a line itself, also when it came by the call's id.
// 7.1.16: the same holds for a person's two devices in a call that another person's device holds.
// Played: the microphone (a talking VoiceSessions), the reading voice, what was heard, and time.
// Owns: these assertions only. Never: audio or a provider.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord } from '../../../src/shared/model/call.ts';
import { soundLeg } from '../../../src/shared/model/call-audio.ts';
import { VoiceSessions, type ConversationRpc } from '../../../src/shared/voice/conversation.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { register as voiceRpc } from '../../../src/runtime/rpc/handlers/calls-voice.ts';
import type { MediaLegDeps } from '../../../src/ui/chat/call/media-leg.ts';
import { joinCall, startCall, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import { startLive } from '../../../src/ui/chat/call/realtime-call.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, PHONE, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

/** A second paired device of the same person. */
const TABLET: typeof PHONE = { kind: 'device', deviceId: 'dev_tablet' } as typeof PHONE;

/** Which voice the page tries first: a live one, a realtime one, or none of both (the voice conversation at once); `missed`: a live one that cannot run here. */
type Way = 'live' | 'realtime' | 'none' | 'missed';

const settle = async () => { for (let i = 0; i < 12; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

type T = { after: (fn: () => void) => void };
/** Every case twice: with pages that say their stay in what they tell the PC of a call, as today's do (stay.ts), and with those of an app from before that. */
const each = (name: string, run: (t: T, stays: boolean) => Promise<void>) => { for (const stays of [true, false]) test(stays ? name : `${name} (pages that name no stay)`, (t) => run(t, stays)); };
let pages = 0;
/** A page's own memory of its stays: a module of its own for each, as on its own device. */
const ownStays = async () => (await import(`../../../src/ui/chat/call/stay.ts?page=${++pages}`) as typeof import('../../../src/ui/chat/call/stay.ts')).staying;

function stage(t: T, stays: boolean) {
  const table = s1Table();
  calls(table);
  voiceRpc(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  f.org.add(agent('ag_alex', 'Alex'));
  createCalls(f.services as RuntimeServices);
  t.after(() => stopCalls(f.services));
  const chat = f.chats.create({ agentIds: ['ag_alex'], createdBy: HUMAN_ID });
  const row = () => f.chats.messages(chat.id, { limit: 50 }).find((message) => callRecord(message))!;
  const record = () => callRecord(row())!;

  const page = async (scope: typeof OWNER | typeof PHONE, way: Way = 'none', noMic = false) => {
    const client = new TestClient(f.server, scope);
    const heard: string[] = [], read: string[] = [], told: string[] = [], missed: string[] = [];
    const plain = async (method: string, params?: unknown): Promise<unknown> => {
      if (method === 'agents.activity') return [];
      if (method === 'voice.transcribe') return { text: heard.shift() ?? '' };
      try { return await client.call(method, params); } catch (error) { throw new RpcError(error as never); }
    };
    const call = (stays ? (await ownStays())(plain as never) : plain) as typeof plain;
    const on = (event: string, fn: (data: never) => void) => client.raw.onFrame((frame) => { const one = frame as { event?: string; data?: unknown }; if (one.event === event) fn(one.data as never); });
    await call('events.subscribe', { topics: ['chats', `chat:${chat.id}`] });
    let ids = 0;
    const talk = new VoiceSessions({
      rpc: { call, on, subscribe: async () => () => undefined } as unknown as ConversationRpc,
      publish: () => undefined, speak: (micId, text) => { read.push(text); setImmediate(() => talk.spokenDone(micId)); }, silence: () => undefined,
      newId: () => `v${++ids}`, after: () => () => undefined,
    });
    const deps = {
      call, prepare: () => null, discard: () => undefined, move: async () => false, pause: async () => undefined, miss: (_id: string, miss: { why: string }) => { missed.push(miss.why); },
      engine: async () => (way === 'live' ? { engine: 'codex-live' } : way === 'missed' ? { miss: { engine: 'codex-live', why: 'no live voice' } } : null), realtimeOn: () => way === 'realtime',
      live: ((id, onEnd, output, callId, there) => startLive(id, onEnd, output, callId, { call } as unknown as MediaLegDeps, there)) as TalkDeps['live'],
      realtime: ((id: string, _onEnd: unknown, _output: unknown, callId?: string) => call('calls.realtimeOpen', { conversationId: id, ...(callId ? { callId } : {}) })) as unknown as TalkDeps['realtime'],
      voice: (async (id, callId) => { try { await talk.start(id, callId); return true; } catch (error) { told.push((error as Error).message); return false; } }) as TalkDeps['voice'],
      microphone: async () => { if (noMic) throw new Error('No microphone here.'); return { close: () => undefined }; },
      error: (error: unknown) => { told.push((error as Error).message); },
    } as unknown as TalkDeps;
    t.after(() => { talk.stopAll(); client.detach(); });
    return {
      read, told, missed,
      talks: () => talk.active,
      /** Its start failed and nobody hung up: the page tells the PC so (lost-pc.ts leaveCall). */
      drop: async () => { await call('calls.end', { callId: record().id, dropped: true }); await settle(); },
      /** The person hangs up on it. */
      hangUp: async () => { await call('calls.end', { callId: record().id }); await settle(); },
      /** Call, without the id of a call. */
      tap: async () => { await startCall(chat.id, undefined, deps); await settle(); },
      /** Accept of a ring that another device answered in the same moment. */
      accept: async (callId: string) => { await startCall(chat.id, callId, deps); await settle(); },
      join: async (callId: string) => { await joinCall(chat.id, callId, deps); await settle(); },
      say: async (text: string) => { heard.push(text); await talk.utterance(talk.view()!.id, 'file_1'); await settle(); },
    };
  };
  return {
    page, record,
    /** Who has the sound, and who else is in. */
    legs: () => [record().participant, ...(record().joined ?? []).map((leg) => `${leg.participant}${leg.quiet ? ' quiet' : ''}`)],
    /** The device that has the sound of the person whose phone or tablet is in the call. */
    sound: () => { const mine = record().joined?.find((leg) => /^device:dev_(phone|tablet)$/.test(leg.participant))?.personId; return mine ? soundLeg(record(), mine)?.split('/')[1] : undefined; },
    /** The row is written once more, as with every line of the call: each page hears it. */
    touch: async () => { writeCallRow(f.services as RuntimeServices, row().id, (one) => ({ ...one, name: `${one.name} ` })); await settle(); },
    /** The device that holds the call is another person's. */
    someoneElse: () => writeCallRow(f.services as RuntimeServices, row().id, (one) => ({ ...one, personId: 'user:9', person: 'Sam' })),
    answer: async (body: string) => {
      f.chats.send({ conversationId: chat.id, body, authorId: 'ag_alex', authorKind: 'agent', meta: { call: { id: record().id, participant: 'agent:ag_alex', name: 'Alex', spoken: true } } });
      await settle();
    },
  };
}

each('Call in a window that does not know the call on the person\'s phone: the call comes here, and only the window listens', async (t, stays) => {
  const s = stage(t, stays);
  const phone = await s.page(PHONE), window = await s.page(OWNER);
  await phone.tap();
  assert.deepEqual([phone.talks(), s.legs()], [true, ['device:dev_phone']]);
  await window.tap();
  assert.deepEqual([window.talks(), phone.talks()], [true, false], 'one microphone');
  assert.deepEqual(s.legs(), ['device:pc', 'device:dev_phone quiet']);
});

for (const way of ['live', 'realtime', 'none'] as const) {
  each(`Call in the window after the person took its call to the phone (first voice: ${way}): the phone alone listens, the window says where the call is and stays in, quiet`, async (t, stays) => {
    const s = stage(t, stays);
    const window = await s.page(OWNER), phone = await s.page(PHONE);
    await window.tap();
    const again = await s.page(OWNER, way);
    await phone.join(s.record().id);
    assert.deepEqual([window.talks(), phone.talks(), s.legs()], [false, true, ['device:dev_phone', 'device:pc quiet']]);
    await again.tap();
    assert.equal(again.talks(), false, 'no second microphone beside the phone\'s');
    assert.equal(phone.talks(), true);
    assert.deepEqual(s.legs(), ['device:dev_phone', 'device:pc quiet'], 'what the window shows in the call stays');
    assert.equal(again.told.length, 1, 'said once');
    assert.match(again.told[0]!, /other device.*Join/);
  });
}

each('its Join then brings the call to the window', async (t, stays) => {
  const s = stage(t, stays);
  const window = await s.page(OWNER), phone = await s.page(PHONE);
  await window.tap();
  await phone.join(s.record().id);
  await window.tap();
  await window.join(s.record().id);
  assert.deepEqual([window.talks(), phone.talks(), s.legs()], [true, false, ['device:pc', 'device:dev_phone quiet']]);
});

for (const way of ['realtime', 'none'] as const) {
  each(`a call taken by its id that another person's device holds by then (first voice: ${way}): what that device reads out is not read here too, the answer to a line heard here is`, async (t, stays) => {
    const s = stage(t, stays);
    const window = await s.page(OWNER), phone = await s.page(PHONE, way);
    await window.tap();
    s.someoneElse();
    await phone.accept(s.record().id);
    assert.deepEqual([window.talks(), phone.talks(), s.legs()], [true, true, ['device:pc', 'device:dev_phone']]);
    await s.answer('The plan is ready.');
    assert.deepEqual(window.read, ['The plan is ready.']);
    assert.deepEqual(phone.read, [], 'the other device reads it');
    await phone.say('And what does it cost?');
    await s.answer('It costs nothing.');
    assert.deepEqual(phone.read, ['It costs nothing.']);
  });
}

/** Another person's window holds the call; the person of the phone and the tablet is in it with the phone, which talks. */
async function inTheirCall(t: T, stays: boolean) {
  const s = stage(t, stays);
  const theirs = await s.page(OWNER), phone = await s.page(PHONE), tablet = await s.page(TABLET);
  await theirs.tap();
  s.someoneElse();
  await phone.accept(s.record().id);
  assert.deepEqual([theirs.talks(), phone.talks(), s.sound()], [true, true, 'device:dev_phone']);
  return { ...s, theirs, phone, tablet };
}

each('7.1.16: in another person\'s call, Join on the tablet brings the person\'s sound there: the phone goes quiet and stays in, the other person talks on', async (t, stays) => {
  const s = await inTheirCall(t, stays);
  await s.tablet.join(s.record().id);
  assert.deepEqual([s.tablet.talks(), s.phone.talks(), s.theirs.talks()], [true, false, true], 'one microphone per person');
  assert.equal(s.sound(), 'device:dev_tablet');
  assert.deepEqual(s.legs(), ['device:pc', 'device:dev_phone quiet', 'device:dev_tablet']);
  await s.phone.join(s.record().id);
  assert.deepEqual([s.tablet.talks(), s.phone.talks(), s.theirs.talks(), s.sound()], [false, true, true, 'device:dev_phone'], 'and back');
  assert.deepEqual(s.legs(), ['device:pc', 'device:dev_phone', 'device:dev_tablet quiet']);
  assert.deepEqual([...s.tablet.told, ...s.phone.told], [], 'nothing to say about it');
});

each('7.1.16: Join on a tablet whose microphone does not open: the phone keeps the person\'s sound and talks on, and the tablet does not come in', async (t, stays) => {
  const s = await inTheirCall(t, stays);
  const legs = s.legs(), mute = await s.page(TABLET, 'none', true);
  await assert.rejects(mute.join(s.record().id), /No microphone here/);
  assert.deepEqual([mute.talks(), s.phone.talks(), s.theirs.talks(), s.sound(), s.legs()], [false, true, true, 'device:dev_phone', legs]);
});

each('7.1.16: Call on the tablet that does not know the call: it comes there, and only the tablet listens for this person', async (t, stays) => {
  const s = await inTheirCall(t, stays);
  await s.tablet.tap();
  assert.deepEqual([s.tablet.talks(), s.phone.talks(), s.theirs.talks(), s.sound()], [true, false, true, 'device:dev_tablet']);
});

for (const way of ['live', 'realtime', 'none'] as const) {
  each(`7.1.16: Call on the quiet tablet in another person's call (first voice: ${way}): no second microphone beside the phone's, said once, and it stays in`, async (t, stays) => {
    const s = await inTheirCall(t, stays);
    await s.tablet.join(s.record().id);
    await s.phone.join(s.record().id);
    const again = await s.page(TABLET, way);
    await again.tap();
    assert.deepEqual([again.talks(), s.phone.talks(), s.theirs.talks(), s.sound()], [false, true, true, 'device:dev_phone']);
    assert.deepEqual(s.legs(), ['device:pc', 'device:dev_phone', 'device:dev_tablet quiet'], 'the tablet stays in');
    assert.equal(again.told.length, 1, 'said once');
    assert.match(again.told[0]!, /other device.*Join/);
  });
}

each('7.1.16: the phone with the person\'s sound drops out: the quiet tablet has the sound, and Call there talks and keeps talking', async (t, stays) => {
  const s = await inTheirCall(t, stays);
  await s.tablet.join(s.record().id);
  await s.phone.join(s.record().id);
  await s.phone.drop();
  assert.deepEqual([s.legs(), s.sound()], [['device:pc', 'device:dev_tablet'], 'device:dev_tablet']);
  await s.tablet.tap();
  assert.deepEqual([s.tablet.talks(), s.tablet.told], [true, []]);
  await s.touch();
  assert.deepEqual([s.tablet.talks(), s.theirs.talks()], [true, true], 'the next word of the call does not make it quiet');
});

each('7.1.16: the person hangs up on the phone with their sound: the quiet tablet is out too and stays silent, the other person talks on, and Call on the tablet comes in again', async (t, stays) => {
  const s = await inTheirCall(t, stays);
  await s.tablet.join(s.record().id);
  await s.phone.join(s.record().id);
  await s.phone.hangUp();
  assert.deepEqual([s.legs(), s.tablet.talks(), s.theirs.talks()], [['device:pc'], false, true]);
  await s.touch();
  assert.deepEqual([s.legs(), s.tablet.talks()], [['device:pc'], false], 'and so it stays');
  await s.tablet.tap();
  assert.deepEqual([s.legs(), s.sound(), s.tablet.talks(), s.theirs.talks()], [['device:pc', 'device:dev_tablet'], 'device:dev_tablet', true, true]);
});

each('7.1.16: the person hangs up on the quiet tablet: only the tablet leaves, the phone talks on', async (t, stays) => {
  const s = await inTheirCall(t, stays);
  await s.tablet.join(s.record().id);
  await s.phone.join(s.record().id);
  await s.tablet.hangUp();
  assert.deepEqual([s.legs(), s.sound(), s.phone.talks(), s.theirs.talks()], [['device:pc', 'device:dev_phone'], 'device:dev_phone', true, true]);
});

each('7.1.16: both devices of the person drop out, one after the other: nobody has their sound then, the other person talks on, and Call brings a device back with it', async (t, stays) => {
  const s = await inTheirCall(t, stays);
  const person = s.record().joined![0]!.personId!;
  await s.tablet.join(s.record().id);
  await s.tablet.drop();
  assert.deepEqual([s.legs(), s.record().sound?.[person]?.split('/')[1]], [['device:pc', 'device:dev_phone'], 'device:dev_phone']);
  await s.phone.drop();
  assert.deepEqual([s.legs(), s.record().sound?.[person], s.theirs.talks()], [['device:pc'], undefined, true]);
  const again = await s.page(PHONE);
  await again.tap();
  assert.deepEqual([again.talks(), s.sound(), s.theirs.talks()], [true, 'device:dev_phone', true]);
});

each('7.1.16: Call on the quiet tablet where no live voice can run: it says where the call is, not that a live voice failed', async (t, stays) => {
  const s = await inTheirCall(t, stays);
  await s.tablet.join(s.record().id);
  await s.phone.join(s.record().id);
  const again = await s.page(TABLET, 'missed');
  await again.tap();
  assert.deepEqual([again.talks(), again.missed, again.told.length], [false, [], 1]);
});

each('a Call that talks where no live voice can run says so once', async (t, stays) => {
  const s = stage(t, stays);
  const window = await s.page(OWNER, 'missed');
  await window.tap();
  assert.deepEqual([window.talks(), window.missed, window.told], [true, ['no live voice'], []]);
});

each('7.1.16: a line said on the tablet that has the sound does not wake the phone', async (t, stays) => {
  const s = await inTheirCall(t, stays);
  await s.tablet.join(s.record().id);
  await s.tablet.say('Can you hear me?');
  assert.deepEqual([s.tablet.talks(), s.phone.talks(), s.theirs.talks()], [true, false, true]);
});
