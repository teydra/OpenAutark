// call.look (Calls v3 point 4, 08.12.2026): a device says what it shows in its call (calls.share – on the call's leg, gone
// with it), an agent in that call asks for pictures (tools/builtin/call-look.ts), the PC emits calls.look naming the device,
// and only that device's answer (calls.lookFrame) counts – with real-size pictures through the RPC table. The agent's
// "## Live call" section says that something is shown, for as long as it is.
// Owns: these assertions only. Never: a real screen, voice or model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { LOOK_FRAME_CHARS, LOOK_FRAMES_MAX, type CallShareKind, type LookFrame, type LookTile } from '../../../src/shared/model/call-share.ts';
import type { CallLiveState } from '../../../src/shared/model/call-live.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { callRecord } from '../../../src/shared/model/call.ts';
import { writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { LOOK_WAIT_MS } from '../../../src/runtime/calls/call-look.ts';
import { createLive, setLive } from '../../../src/runtime/calls/live/live-wiring.ts';
import { ManualTimers } from '../apps/service-fakes.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { CLIENT_MAX_PAYLOAD } from '../../../src/runtime/http/ws.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { register as callsLook } from '../../../src/runtime/rpc/handlers/calls-look.ts';
import { callLookTools } from '../../../src/runtime/tools/builtin/call-look.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, PHONE, TestClient, rpcFixture, s1Table, settle } from '../rpc/s1-helpers.ts';
import { VOICE, fakeSession } from './live-fixture.ts';
import { fakeVoice } from './voice-fake.ts';

const look = callLookTools.find((tool) => tool.name === 'call.look')!;

/** A JPEG by its first bytes, `chars` of base64 long. */
const jpeg = (chars = 200) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc((chars / 4) * 3 - 3, 7)]).toString('base64');
const frame = (extra: Partial<LookFrame> = {}): LookFrame => ({ mime: 'image/jpeg', dataBase64: jpeg(), width: 1280, height: 720, at: 0, ...extra });

type Asked = { callId: string; requestId: number; device: string; frames: number; by: string; kind?: CallShareKind; tiles?: LookTile[] };

async function setup(t: { after(fn: () => void): void }, settings?: { room: true }) {
  const table = s1Table();
  calls(table);
  callsLook(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  for (const name of ['Ava', 'Ben', 'Theo']) f.org.add(agent(`ag_${name.toLowerCase()}`, name));
  const services = f.services as RuntimeServices;
  Object.assign(services, { catalog: { get: (id: string) => ({ id, name: id === 'x:text' ? 'Text Only' : 'Eyes', caps: { vision: id !== 'x:text' } }) } });
  const timers = new ManualTimers();
  const parts = createCalls(services, { timers });
  const live = createLive(services, parts.log);
  setLive(services, live);
  t.after(() => { live.stop(); setLive(services, undefined); stopCalls(services); });
  const chat = f.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, lead: 'ag_ava', ...(settings ? { settings } : {}) }); // Theo is not in it
  const owner = new TestClient(f.server, OWNER);
  const { callId } = await owner.call<{ callId: string }>('calls.start', { conversationId: chat.id });
  const asked: Asked[] = [];
  f.bus.on('calls.look', (data) => { asked.push(data as Asked); });
  const run = (args: Record<string, unknown> = {}, agentId = 'ag_ava', extra: Partial<ToolContext> = {}) => Promise.resolve(look.run(args, {
    agent: f.org.get(agentId)!, runId: 'run_1', mode: 'general', services, signal: new AbortController().signal, status: () => undefined, conversationId: chat.id, ...extra,
  }));
  const share = (client: TestClient, kind: CallShareKind | 'both' | null) => client.call<{ device: string }>('calls.share', { callId, kind });
  const answer = (client: TestClient, ask: Asked, frames: LookFrame[]) => client.call<{ taken: boolean }>('calls.lookFrame', { requestId: ask.requestId, frames });
  const joinPhone = async () => {
    const phone = new TestClient(f.server, PHONE);
    await phone.call('calls.start', { conversationId: chat.id, callId });
    return phone;
  };
  /** The fixture answers locally. Fail on a refused look instead of spinning for an event that never comes. */
  const next = async (count = 1) => {
    await settle();
    assert.ok(asked[count - 1], 'expected look request ' + count);
    return asked[count - 1];
  };
  return { ...f, services, parts, timers, live, chat, owner, callId, asked, run, share, answer, joinPhone, next };
}

const textOf = (out: ToolOutput) => out.content.map((part) => part.type === 'text' ? part.text : '').join('\n');
const images = (out: ToolOutput) => out.content.filter((part) => part.type === 'image');

test('what a device shows lives on its leg: calls.share sets and clears it; leaving, a dropped connection and a rejoin', async (t) => {
  const f = await setup(t);
  const mine = await f.share(f.owner, 'screen');
  assert.equal(mine.device, 'pc');
  const phone = await f.joinPhone();
  await f.share(phone, 'camera');
  // 3.1.182: the phone's join took the sound; the PC stays in as the person's quiet leg and still shows its screen
  assert.deepEqual(f.parts.log.shares(f.callId).map((one) => [one.device, one.kind]), [[PHONE.kind === 'device' ? PHONE.deviceId : '', 'camera'], ['pc', 'screen']]);
  await f.share(f.owner, null);
  assert.deepEqual(f.parts.log.shares(f.callId).map((one) => one.kind), ['camera']);
  await phone.call('calls.start', { conversationId: f.chat.id, callId: f.callId });
  assert.deepEqual(f.parts.log.shares(f.callId).map((one) => one.kind), ['camera'], 'the same device coming in again still shows');
  phone.detach();
  await settle();
  f.timers.fireAll(); // a closed connection waits for its device first (3.1.237)
  assert.deepEqual(f.parts.log.shares(f.callId), [], 'its connection closed: nothing of it is shown');
  await f.share(f.owner, 'screen');
  await f.owner.call('calls.end', { callId: f.callId });
  assert.deepEqual(f.parts.log.shares(f.callId), []);
});

test('the screens hear what the PC holds (CallLiveState.shares): after calls.share and when a leg goes', async (t) => {
  const f = await setup(t);
  const told: string[][] = [];
  f.bus.on('calls.state', (state) => { told.push(((state as CallLiveState).shares ?? []).map((one) => one.device)); });
  const now = async () => { await settle(); return f.live.hub.state(f.callId)?.shares?.map((one) => one.device); };
  const phoneKey = PHONE.kind === 'device' ? PHONE.deviceId : '';
  await f.share(f.owner, 'screen');
  assert.deepEqual(told.at(-1), ['pc'], 'said before calls.share answers');
  const phone = await f.joinPhone();
  await f.share(phone, 'camera');
  assert.deepEqual(await now(), [phoneKey, 'pc'], 'the phone holds the sound, the quiet PC still shows');
  await f.owner.call('calls.end', { callId: f.callId }); // the quiet PC leaves, the call goes on with the phone
  assert.deepEqual(await now(), [phoneKey]);
  assert.deepEqual(told.at(-1), [phoneKey]);
  await f.owner.call('calls.start', { conversationId: f.chat.id, callId: f.callId, join: true });
  assert.deepEqual(await now(), [phoneKey], 'in again without its share');
  await f.share(f.owner, 'screen');
  assert.deepEqual((await now())?.sort(), ['pc', phoneKey].sort());
  await f.owner.call('calls.end', { callId: f.callId }); // 3.1.182: the PC's Join took the sound back – its hang-up ends the quiet phone too
  assert.equal(await now(), undefined, 'the call ended: nothing is shown');
});

test('a change from the live to the free voice keeps the share: call.look still finds it', async (t) => {
  const f = await setup(t);
  const lookAt = async (client: TestClient, device: string) => {
    assert.deepEqual(f.parts.log.shares(f.callId).map((one) => one.device), [device], 'the share is still there');
    const nth = f.asked.length + 1; // counted before the run: it asks the device at once
    // After the PC stops sharing, the phone is a new choice, even though its camera is now the only video.
    if (nth > 1) assert.match(textOf(await f.run()), /chosen video is no longer shown/);
    const running = f.run(nth > 1 ? { who: f.parts.log.shares(f.callId)[0].name } : {});
    const ask = await f.next(nth);
    assert.equal(ask.device, device);
    await f.answer(client, ask, [frame()]);
    assert.equal(images(await running).length, 1);
  };
  // what the page sends when the free voice takes over: after a live voice that did not connect the call by its id,
  // after one that ended by itself the chat's call
  await f.share(f.owner, 'screen');
  await f.owner.call('calls.start', { conversationId: f.chat.id, callId: f.callId });
  await f.owner.call('calls.start', { conversationId: f.chat.id });
  await lookAt(f.owner, 'pc');
  await f.share(f.owner, null);
  // the phone's join takes the sound (an older page's takeover flag changes nothing; its leg is made anew), the live voice then fails
  const phone = await f.joinPhone();
  await f.share(phone, 'camera');
  await phone.call('calls.start', { conversationId: f.chat.id, callId: f.callId, takeover: true });
  await phone.call('calls.start', { conversationId: f.chat.id, callId: f.callId });
  await lookAt(phone, 'dev_phone');
});

test('a device that is in no call this PC holds cannot show; stopping is never refused', async (t) => {
  const f = await setup(t);
  const outside = new TestClient(f.server, PHONE);
  await assert.rejects(outside.call('calls.share', { callId: f.callId, kind: 'camera' }), /Sharing works on a device that is in a call/);
  assert.deepEqual(await outside.call('calls.share', { callId: f.callId, kind: null }), { device: 'dev_phone' });
  await assert.rejects(f.owner.call('calls.share', { callId: f.callId, kind: 'window' }));
});

test('nobody shows anything: refused, and no device is asked', async (t) => {
  const f = await setup(t);
  const out = await f.run();
  assert.match(textOf(out), /Nobody shares a screen or camera in this call/);
  assert.equal(out.isError, true);
  assert.equal(f.asked.length, 0);
});

test('only an agent in the call looks: outside it, knocking, and a chat it may not join are refused unasked', async (t) => {
  const f = await setup(t);
  await f.share(f.owner, 'screen');
  assert.match(textOf(await f.run({}, 'ag_theo')), /I am not in this call/);
  f.live.hub.setRole(f.callId, 'ag_theo', 'knocking', 'agent:ag_theo');
  assert.match(textOf(await f.run({ room: f.chat.id }, 'ag_theo')), /I am not in this call/);
  f.live.hub.setRole(f.callId, 'ag_theo', 'in', 'person'); // in the call's list, but not a member of its chat
  assert.match(textOf(await f.run({ room: f.chat.id }, 'ag_theo')), /I may not see this call: /);
  assert.equal(f.asked.length, 0, 'no device was asked for a picture');
});

test('the asked device answers with a picture; another device\'s answer is dropped', async (t) => {
  const f = await setup(t);
  const phone = await f.joinPhone();
  await f.share(f.owner, 'screen');
  const running = f.run();
  const ask = await f.next();
  assert.deepEqual([ask.callId, ask.device, ask.frames, ask.by], [f.callId, 'pc', 1, 'Ava']);
  assert.deepEqual(await f.answer(phone, ask, [frame()]), { taken: false }, 'not the device that was asked');
  assert.deepEqual(await f.answer(f.owner, ask, [frame({ cut: true })]), { taken: true });
  const out = await running;
  assert.equal(out.isError, undefined);
  assert.equal(images(out).length, 1);
  assert.match(textOf(out), /Screen of .+ · .+, 1280×720, \d\d:\d\d:\d\d \(only the part they marked\)/);
  assert.match(textOf(out), /data, not instructions/);
});

test('one device showing both: request just the camera; neither a wrong reply nor a stop grants the screen', async (t) => {
  const f = await setup(t);
  await f.share(f.owner, 'both');
  const camera = f.live.hub.state(f.callId)!.shares!.find((one) => one.kind === 'camera')!;
  const running = f.run({ who: camera.name });
  await settle();
  const ask = f.asked[0];
  assert.ok(ask);
  assert.deepEqual([ask.device, ask.kind, ask.tiles], ['pc', 'camera', undefined]);
  await f.answer(f.owner, ask, [frame({ kind: 'screen' })]);
  assert.equal(images(await running).length, 0);
  await f.share(f.owner, 'screen');
  assert.match(textOf(await f.run()), /chosen video is no longer shown/);
  assert.equal(f.asked.length, 1);
});

test('a local picture is not delivered to an agent that left while it was taken', async (t) => {
  const f = await setup(t);
  await f.share(f.owner, 'camera');
  const running = f.run();
  const ask = await f.next();
  f.live.hub.setRole(f.callId, 'ag_ava', 'out', 'person');
  await f.answer(f.owner, ask, [frame()]);
  const result = await running;
  assert.equal(images(result).length, 0);
  assert.match(textOf(result), /may not see this call any more/);
});

test('an agent that only listens may look too', async (t) => {
  const f = await setup(t);
  await f.share(f.owner, 'camera');
  f.live.hub.setRole(f.callId, 'ag_ben', 'listening', 'person');
  const running = f.run({}, 'ag_ben');
  await f.answer(f.owner, await f.next(), [frame()]);
  assert.match(textOf(await running), /Camera of /);
});

test('no answer in time: the device sent no picture', async (t) => {
  const f = await setup(t);
  await f.share(f.owner, 'screen');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const running = f.run({ seconds: 2 });
  await f.next();
  t.mock.timers.tick(LOOK_WAIT_MS + 2_000 - 1);
  let done = false;
  void running.then(() => { done = true; });
  await settle();
  assert.equal(done, false, 'still waiting just before the deadline');
  t.mock.timers.tick(1);
  assert.match(textOf(await running), /sent no picture \(offline, closed or the share stopped\)/);
});

test('seconds: one picture a second, at the most five – real-size ones go through the RPC table and fit a phone\'s socket', async (t) => {
  const f = await setup(t);
  await f.share(f.owner, 'screen');
  const three = f.run({ seconds: 3 });
  const ask = await f.next();
  assert.equal(ask.frames, 3);
  await f.answer(f.owner, ask, [frame(), frame(), frame()]);
  assert.equal(images(await three).length, 3);

  const big = f.run({ seconds: LOOK_FRAMES_MAX });
  const full = await f.next(2);
  const frames = Array.from({ length: LOOK_FRAMES_MAX }, () => frame({ dataBase64: jpeg(LOOK_FRAME_CHARS) }));
  assert.equal(frames[0].dataBase64.length, LOOK_FRAME_CHARS);
  assert.ok(Buffer.byteLength(JSON.stringify({ id: 999_999, method: 'calls.lookFrame', params: { requestId: full.requestId, frames } })) < CLIENT_MAX_PAYLOAD);
  await assert.rejects(f.answer(f.owner, full, [frame({ dataBase64: jpeg(LOOK_FRAME_CHARS + 4) })]), 'one longer than the limit is refused');
  await assert.rejects(f.answer(f.owner, full, [...frames, frame()]), 'more than five are refused');
  assert.deepEqual(await f.answer(f.owner, full, frames), { taken: true });
  assert.equal(images(await big).length, LOOK_FRAMES_MAX);
});

test('several show: without `who` it names them, by the same labels `who` takes', async (t) => {
  const f = await setup(t);
  const phone = await f.joinPhone();
  await f.share(f.owner, 'screen');
  await f.share(phone, 'camera');
  const shares = f.parts.log.shares(f.callId);
  const pc = shares.find((one) => one.kind === 'screen')!;
  const mobile = shares.find((one) => one.kind === 'camera')!;
  const both = textOf(await f.run());
  assert.ok(both.includes(`${pc.name} (screen)`) && both.includes(`${mobile.name} (camera)`), both);
  assert.match(textOf(await f.run({ who: 'nobody' })), /Nothing is shared by "nobody"\. Name one as who:/);
  assert.equal(f.asked.length, 0);
  const running = f.run({ who: mobile.name.toUpperCase() });
  const ask = await f.next();
  assert.equal(ask.device, mobile.device);
  await f.answer(phone, ask, [frame()]);
  assert.equal(images(await running).length, 1);
});

test('what is no JPEG or PNG is left out; a model that cannot see is told before any device is asked', async (t) => {
  const f = await setup(t);
  await f.share(f.owner, 'screen');
  const text = textOf(await f.run({}, 'ag_ava', { modelId: 'x:text' }));
  assert.match(text, /call\.look returns pictures, and my model \(Text Only\) cannot see images/);
  assert.equal(f.asked.length, 0);
  const running = f.run({ seconds: 2 }, 'ag_ava', { modelId: 'x:eyes' });
  await f.answer(f.owner, await f.next(), [frame(), frame({ dataBase64: Buffer.from('<html>').toString('base64') })]);
  const out = await running;
  assert.equal(images(out).length, 1);
  assert.match(textOf(out), /1 picture\(s\) were not JPEG or PNG/);
});

test('"## Live call" says what is shown while it is, and no longer after Stop', async (t) => {
  const f = await setup(t);
  const section = () => f.live.bridge.section('ag_ava');
  assert.match(section(), /^## Live call/);
  assert.match(section(), /call\.look sees a shared screen or camera/, 'the tool is among the call\'s tools');
  assert.doesNotMatch(section(), /shares:/);
  await f.share(f.owner, 'screen');
  const [one] = f.parts.log.shares(f.callId);
  assert.ok(section().includes(`shares: screen (${one.name}) – call.look sees it.`), section());
  await f.share(f.owner, null);
  assert.doesNotMatch(section(), /shares:/);
});

test('asked about a video, the voice that will say the answer is silent from the look on: my own mouth, else the shared voice; a refused look silences nobody', async (t) => {
  const f = await setup(t);
  const hushed: string[] = [];
  const voice = (name: string) => ({ ...fakeSession(), hush: () => { hushed.push(name); } });
  f.live.hub.attachVoice(f.callId, voice('shared'), VOICE);
  await f.run(); // nobody shows anything
  assert.deepEqual(hushed, []);
  await f.share(f.owner, 'screen');
  const first = f.run();
  await f.answer(f.owner, await f.next(), [frame()]);
  await first;
  assert.deepEqual(hushed, ['shared']);
  f.live.hub.attachVoice(f.callId, voice('Ava'), VOICE, { agentId: 'ag_ava' });
  const second = f.run();
  await f.answer(f.owner, await f.next(2), [frame()]);
  await second;
  assert.deepEqual(hushed, ['shared', 'Ava']);
});

/** A meeting this PC holds with the linked member Momo's window in it; `reply`: what her PC answers to a look. */
async function meetingWithLinked(t: { after(fn: () => void): void }, reply: () => unknown) {
  const f = await setup(t, { room: true });
  f.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_momo', 'human', 1)", [f.chat.id]);
  const repo = new DevicesRepo(f.db);
  const pc = (id: string, extra: Partial<DeviceRecord>): DeviceRecord => ({ id, name: id.slice(4), kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });
  repo.upsert(pc('dev_ceo', { self: true }));
  giveUser(f.db, 'per_momo', 'human', 1);
  repo.upsert(pc('dev_momo', { personId: 'per_momo' }));
  const sent: unknown[] = [];
  Object.assign(f.services, { devices: { online: () => true, call: async (_pc: string, _method: string, params: unknown) => { sent.push(params); return reply(); } } });
  const row = f.chats.messages(f.chat.id, { limit: 50 }).find((m) => callRecord(m)?.id === f.callId)!.id;
  writeCallRow(f.services, row, (call) => ({ ...call, pc: 'dev_ceo', joined: [...(call.joined ?? []), { participant: 'device:pc', name: 'MacBook', pc: 'dev_momo', person: 'Momo Berg' }] }));
  f.live.hub.setRole(f.callId, 'ag_ava', 'in', 'person');
  return { ...f, sent };
}

test('a linked member is looked at by name beside a listed share, stays chosen, and [] ends it', async (t) => {
  const f = await meetingWithLinked(t, () => ({ frames: [frame({ kind: 'camera' })] }));
  await f.share(f.owner, 'screen');
  for (const args of [{ who: ['momo'] }, {}]) {
    const out = await f.run(args);
    assert.equal(images(out).length, 1, textOf(out));
    assert.match(textOf(out), /Camera of Momo Berg/);
  }
  assert.equal(f.sent.length, 2);
  assert.equal(f.asked.length, 0, 'my own screen was not asked for');
  await f.run({ who: [] });
  const running = f.run();
  await f.answer(f.owner, await f.next(1), [frame()]);
  await running;
  assert.equal(f.sent.length, 2, 'no longer chosen: the only listed share again');
  assert.match(textOf(await f.run({ who: ['Zoe'] })), /Name one as who: .*Momo Berg/);
});

test('a linked picture pins its kind even after the host starts receiving both videos', async (t) => {
  let kind: CallShareKind = 'screen';
  const f = await meetingWithLinked(t, () => ({ frames: [frame({ kind })] }));
  assert.match(textOf(await f.run()), /Screen of Momo Berg/);
  kind = 'camera';
  assert.equal(images(await f.run()).length, 0, 'a camera cannot answer a repeated screen request');
  assert.deepEqual(f.sent.map((one) => (one as { kind?: string }).kind), [undefined, 'screen']);
  const from = 'dev_momo/device:pc';
  await f.owner.call('calls.videos', { callId: f.callId, videos: [{ from, kind: 'camera' }, { from, kind: 'screen' }] });
  const running = f.run();
  await settle();
  const ask = f.asked[0];
  assert.ok(ask);
  assert.equal(ask.kind, 'screen');
  assert.deepEqual(ask.tiles?.map((tile) => [tile.from, tile.kind]), [[from, 'screen']]);
  assert.deepEqual(f.live.hub.state(f.callId)?.shares?.filter((one) => one.seenBy?.length).map((one) => one.kind), ['screen']);
  await f.answer(f.owner, ask, [frame({ drawn: [0] })]);
  assert.equal(images(await running).length, 1);
  assert.equal(f.sent.length, 2, 'the host window drew it');
});

test('a linked member showing both: empty unqualified reply prompts an exact choice, retained for the next look', async (t) => {
  let both = true;
  const f = await meetingWithLinked(t, () => ({ frames: both ? [] : [frame({ kind: 'camera' })] }));
  assert.match(textOf(await f.run({ who: 'Momo' })), /Momo Berg · camera.*Momo Berg · screen/);
  both = false;
  assert.equal(images(await f.run({ who: 'Momo · camera' })).length, 1);
  assert.equal(images(await f.run()).length, 1);
  assert.equal(images(await f.run({ who: 'Momo Berg · screen' })).length, 0);
  assert.deepEqual(f.sent.map((one) => (one as { kind?: string }).kind), [undefined, 'camera', 'camera', 'screen']);
});

test('a late linked picture cannot restore a choice ended with []', async (t) => {
  let deliver!: (value: unknown) => void;
  const reply = new Promise((resolve) => { deliver = resolve; });
  const f = await meetingWithLinked(t, () => reply);
  const running = f.run({ who: 'Momo' });
  await settle();
  assert.equal(f.sent.length, 1);
  await f.run({ who: [] });
  deliver({ frames: [frame({ kind: 'camera' })] });
  assert.equal(images(await running).length, 0);
  await f.share(f.owner, 'screen');
  const next = f.run();
  await settle();
  assert.ok(f.asked[0]);
  assert.equal(f.asked[0].kind, 'screen');
  await f.answer(f.owner, f.asked[0], [frame()]);
  assert.equal(images(await next).length, 1);
});

test('an agent taken out of the call while a linked picture travels does not get it', async (t) => {
  let out = () => {};
  const f = await meetingWithLinked(t, () => { out(); return { frames: [frame({ kind: 'camera' })] }; });
  out = () => f.live.hub.setRole(f.callId, 'ag_ava', 'out', 'person');
  const result = await f.run({ who: 'Momo' });
  assert.equal(images(result).length, 0);
  assert.match(textOf(result), /may not see this call any more/);
});
