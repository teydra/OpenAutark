// call.look for several people (22.12.2026, runtime/calls/live/seen.ts): the PC's window says whose videos it receives
// (calls.videos), an agent names everyone it wants to see and gets them in one picture of that window; who is not named is
// no longer seen, an empty list ends it; who stops showing drops out; the live state says who is seen by whom.
// Owns: these assertions only. Never: a real picture (test/unit/ui/seen-video.test.ts), voice or model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { CallJoin, CallRecord } from '../../../src/shared/model/call.ts';
import { sourceKey, type CallShareKind, type CallVideo, type LookFrame, type LookTile } from '../../../src/shared/model/call-share.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { writeCallRow } from '../../../src/runtime/calls/call-log.ts';
import { createLive, setLive } from '../../../src/runtime/calls/live/live-wiring.ts';
import { awayChosenBy, chosenBy, needsChoice, SEEN_IDLE_MS, sharesNamed } from '../../../src/runtime/calls/live/seen.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { register as calls } from '../../../src/runtime/rpc/handlers/calls.ts';
import { register as callsLook } from '../../../src/runtime/rpc/handlers/calls-look.ts';
import { callLookTools } from '../../../src/runtime/tools/builtin/call-look.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';
import { ManualTimers } from '../apps/service-fakes.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table, settle } from '../rpc/s1-helpers.ts';

const [look] = callLookTools;
const MIA: CallVideo = { from: 'dev_mia/device:pc', kind: 'camera' };
const SAM: CallVideo = { from: 'dev_sam/device:pc', kind: 'screen' };
const KIM: CallVideo = { from: 'guest:7', kind: 'camera', name: 'Mia' }; // a guest who typed a member's name

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(60, 7)]).toString('base64');
const frame = (drawn?: number[]): LookFrame => ({ mime: 'image/jpeg', dataBase64: jpeg, width: 1280, height: 720, at: 0, ...(drawn ? { drawn } : {}) });
const textOf = (out: ToolOutput) => out.content.flatMap((part) => part.type === 'text' ? [part.text] : []).join('\n');

/** A call of this PC with Mia and Sam on their own PCs, and Ava and Ben in it. */
async function setup(t: { after(fn: () => void): void }) {
  const table = s1Table();
  calls(table);
  callsLook(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  for (const name of ['Ava', 'Ben']) f.org.add(agent(`ag_${name.toLowerCase()}`, name));
  const services = f.services as RuntimeServices;
  const repo = new DevicesRepo(f.db);
  const pc = (id: string, extra: Partial<DeviceRecord>): DeviceRecord => ({ id, name: id.slice(4), kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });
  repo.upsert(pc('dev_own', { self: true }));
  for (const name of ['mia', 'sam']) { giveUser(f.db, `per_${name}`, 'human', 1); repo.upsert(pc(`dev_${name}`, { personId: `per_${name}` })); }
  Object.assign(services, { devices: { online: () => true, call: async () => ({ ok: true }) } });
  const parts = createCalls(services, { timers: new ManualTimers() });
  const timers = new ManualTimers();
  const live = createLive(services, parts.log, timers);
  setLive(services, live);
  t.after(() => { live.stop(); setLive(services, undefined); stopCalls(services); });
  const chat = f.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  const owner = new TestClient(f.server, OWNER);
  const { callId } = await owner.call<{ callId: string }>('calls.start', { conversationId: chat.id });
  const row = f.db.get<{ id: string }>("SELECT id FROM messages WHERE conversation_id = ? AND meta LIKE '%' || ? || '%' ORDER BY seq LIMIT 1", [chat.id, callId])!;
  const people = (...legs: Array<string | CallJoin>) => writeCallRow(services, row.id, (record: CallRecord) => ({ ...record, joined: legs.map((leg) => typeof leg === 'string' ? { participant: 'device:pc', name: `${leg}'s PC`, pc: `dev_${leg.toLowerCase()}`, person: leg } : leg) }));
  people('Mia', 'Sam');
  const asked: Array<{ requestId: number; device: string; kind?: CallShareKind; tiles?: LookTile[] }> = [];
  f.bus.on('calls.look', (data) => { asked.push(data as (typeof asked)[number]); });
  const videos = (...list: CallVideo[]) => owner.call<{ device: string }>('calls.videos', { callId, videos: list });
  const run = (args: Record<string, unknown> = {}, agentId = 'ag_ava') => Promise.resolve(look.run(args, {
    agent: f.org.get(agentId)!, runId: 'run_1', mode: 'general', services, signal: new AbortController().signal, status: () => undefined, conversationId: chat.id,
  }));
  /** Looks, and the window answers with one picture; `drawn`: the tiles it could draw, default all. */
  const see = async (args: Record<string, unknown> = {}, drawn?: number[], agentId?: string) => {
    const nth = asked.length;
    const running = run(args, agentId);
    const returned = running.then((out) => assert.ok(asked.length > nth, textOf(out)));
    while (asked.length === nth) await Promise.race([settle(), returned]);
    const ask = asked[nth];
    await owner.call('calls.lookFrame', { requestId: ask.requestId, frames: [frame(drawn ?? ask.tiles?.map((_, index) => index))] });
    return { ask, text: textOf(await running) };
  };
  /** Who is seen by whom, as every screen of the call reads it. */
  const seen = () => { live.shown(callId); return Object.fromEntries((live.hub.state(callId)?.shares ?? []).map((share) => [share.name, share.seenBy ?? []])); };
  /** As long without a look as ends a choice. */
  const idle = () => { for (const timer of [...timers.pending]) if (timer.ms === SEEN_IDLE_MS) { timers.clear(timer); timer.fn(); } };
  const waiting = () => [...timers.pending].filter((timer) => timer.ms === SEEN_IDLE_MS).length;
  return { ...f, live, callId, owner, asked, people, videos, run, see, seen, idle, waiting };
}

test('the window says whose videos it receives: the agent reads who shows what, a guest with a member\'s name is marked', async (t) => {
  const f = await setup(t);
  assert.deepEqual(await f.videos(MIA, SAM, KIM), { device: 'pc' }, 'the key calls.look names this window by');
  assert.deepEqual(f.seen(), { Mia: [], Sam: [], 'Mia (guest)': [] });
  assert.match(f.live.bridge.section('ag_ava'), /Mia shares: camera \(Mia\); Sam: screen \(Sam\); Mia \(guest\): camera \(Mia \(guest\)\) – call\.look sees it\./);
  await f.videos(SAM);
  assert.deepEqual(f.seen(), { Sam: [] }, 'the whole list each time');
  await f.videos({ from: 'dev_stranger/device:pc', kind: 'screen' });
  assert.deepEqual(f.seen(), {}, 'only who is in the call');
});

test('what an agent shows is no person\'s video: neither it nor another agent is offered it', async (t) => {
  const f = await setup(t);
  const leg = { participant: 'device:picture-ag_zoe', name: 'Zoe', pc: 'dev_mia' }; // an agent of Mia's PC
  f.people('Mia', 'Sam', leg);
  await f.videos(MIA, { from: `dev_mia/${leg.participant}`, kind: 'screen' });
  assert.deepEqual(f.seen(), { Mia: [] });
  assert.match(textOf(await f.run({ who: ['Zoe'] })), /Nothing is shared by "Zoe"/);
});

test('several named come in one picture, each tile with its owner\'s name; the choice is the whole list, [] ends it', async (t) => {
  const f = await setup(t);
  await f.owner.call('calls.share', { callId: f.callId, kind: 'screen' });
  await f.videos(MIA, SAM);
  const own = f.live.hub.state(f.callId)!.shares!.find((share) => share.device === 'pc')!.name;
  assert.match(textOf(await f.run()), /Several share\. Name as who all I want to see: /);
  assert.equal(f.asked.length, 0, 'nobody is seen before a choice');

  const three = await f.see({ who: ['mia', 'Sam', own] });
  assert.equal(three.ask.device, 'pc');
  assert.deepEqual(three.ask.tiles?.map((tile) => tile.from), [MIA.from, SAM.from, undefined], 'its own share has no sender');
  assert.deepEqual(three.ask.tiles?.map((tile) => tile.kind), ['camera', 'screen', 'screen']);
  assert.deepEqual(three.ask.tiles?.slice(0, 2).map((tile) => tile.name), ['Mia · camera', 'Sam · screen']);
  assert.match(three.text, /One picture of Mia \(camera\), Sam \(screen\), .+, each with its name above it, 1280×720/);
  assert.deepEqual(f.seen(), { [own]: ['Ava'], Mia: ['Ava'], Sam: ['Ava'] });

  const one = await f.see({ who: 'Sam' });
  assert.deepEqual(one.ask.tiles, [{ from: SAM.from, kind: 'screen', name: 'Sam · screen' }]);
  assert.match(one.text, /^Screen of Sam, 1280×720/);
  assert.deepEqual(f.seen(), { [own]: [], Mia: [], Sam: ['Ava'] }, 'who is not named is no longer seen');
  assert.deepEqual((await f.see()).ask.tiles, one.ask.tiles, 'without who: the same choice again');

  const asked = f.asked.length;
  assert.equal(textOf(await f.run({ who: [] })), "I see nobody's video in this call now.");
  assert.deepEqual(f.seen(), { [own]: [], Mia: [], Sam: [] });
  assert.equal(f.asked.length, asked, 'no device is asked for a picture');
});

test('each agent has its own choice; who stops showing, or leaves the call, drops out of it', async (t) => {
  const f = await setup(t);
  await f.videos(MIA, SAM);
  await f.see({ who: ['Mia', 'Sam'] });
  await f.see({ who: ['Sam'] }, undefined, 'ag_ben');
  assert.deepEqual(f.seen(), { Mia: ['Ava'], Sam: ['Ava', 'Ben'] });
  await f.videos(MIA);
  assert.deepEqual(f.seen(), { Mia: ['Ava'] });
  await f.videos(MIA, SAM);
  assert.deepEqual(f.seen(), { Mia: ['Ava'], Sam: [] }, 'shown anew, it is chosen anew');
  f.people('Sam');
  assert.deepEqual(f.seen(), { Sam: [] }, 'Mia left the call');
  await f.see({ who: 'Sam' });
  f.live.hub.setRole(f.callId, 'ag_ava', 'out', 'person');
  assert.deepEqual(f.seen(), { Sam: [] }, 'an agent that left sees nobody');
});

test('a camera that becomes a screen is chosen anew', async (t) => {
  const f = await setup(t);
  await f.videos(MIA, SAM);
  await f.see({ who: ['Mia', 'Sam'] });
  await f.videos({ ...MIA, kind: 'screen' }, SAM);
  assert.deepEqual(f.seen(), { Mia: [], Sam: ['Ava'] }, 'nobody chose her screen');
  await f.videos(MIA, SAM);
  assert.deepEqual(f.seen(), { Mia: [], Sam: ['Ava'] }, 'the camera back on is a new choice too');
  await f.see({ who: ['Mia', 'Sam'] });
  assert.deepEqual(f.seen(), { Mia: ['Ava'], Sam: ['Ava'] });
});

test('a look at another person marks them as seen also when nobody was named; a video that does not arrive is said', async (t) => {
  const f = await setup(t);
  await f.videos(MIA);
  await f.see();
  assert.deepEqual(f.seen(), { Mia: ['Ava'] }, 'they learn of it only this way');
  await f.videos(MIA, SAM);
  const { text } = await f.see({ who: ['Mia', 'Sam'] }, [1]);
  assert.match(text, /^Screen of Sam, /);
  assert.match(text, /Mia \(camera\): no video arrived, so it is not in the picture\./);
  assert.match(textOf(await f.run({ who: ['Mia', 'Zoe'] })), /Nothing is shared by "Zoe"\. Whom I saw before I still see\. Name one as who: Mia \(camera\), Sam \(screen\)\./);
  assert.deepEqual(f.seen(), { Mia: ['Ava'], Sam: ['Ava'] }, 'a wrong name changes nothing');
});

test('a choice no look renews ends by itself, for each agent on its own; a look renews it, an empty choice leaves nothing waiting', async (t) => {
  const f = await setup(t);
  await f.videos(MIA, SAM);
  await f.see({ who: ['Mia'] });
  await f.see({ who: ['Sam'] }, undefined, 'ag_ben');
  assert.equal(f.waiting(), 2, 'one for each agent');
  await f.see();
  assert.equal(f.waiting(), 2, 'the look renewed its own');
  await f.run({ who: [] });
  assert.equal(f.waiting(), 1);
  assert.deepEqual(f.seen(), { Mia: [], Sam: ['Ben'] }, 'the other agent sees on');
  f.idle();
  assert.deepEqual(f.seen(), { Mia: [], Sam: [] });
  assert.equal(f.waiting(), 0);
  await f.see({ who: ['Mia'] });
  f.live.stop();
  assert.equal(f.waiting(), 0, 'nothing waits once the live parts stop');
});

test('two sources from one peer stay distinct for the picture and the live voice, even after a reversed report', async (t) => {
  const f = await setup(t);
  const screen: CallVideo = { ...MIA, kind: 'screen' };
  const entry = f.live.hub.entry(f.callId)!;
  await f.videos(MIA);
  await f.see({ who: 'Mia · camera' });
  await f.videos(screen, MIA);
  assert.deepEqual(f.seen(), { 'Mia · screen': [], 'Mia · camera': ['Ava'] }, 'the voice still watches only the camera');
  assert.deepEqual(sharesNamed(entry.state.shares!, 'Mia', 'Owner'), [], 'one name cannot silently choose both');
  assert.deepEqual((await f.see()).ask.tiles, [{ from: MIA.from, kind: 'camera', name: 'Mia · camera' }]);
  const both = await f.see({ who: ['Mia · screen', 'Mia · camera'] }, undefined, 'ag_ben');
  assert.deepEqual(both.ask.tiles, [
    { from: MIA.from, kind: 'screen', name: 'Mia · screen' },
    { from: MIA.from, kind: 'camera', name: 'Mia · camera' },
  ]);
  await f.videos(MIA, screen);
  assert.deepEqual(f.seen(), { 'Mia · screen': ['Ben'], 'Mia · camera': ['Ava', 'Ben'] });
  await f.videos(screen);
  assert.deepEqual(f.seen(), { Mia: ['Ben'] });
  assert.deepEqual(chosenBy(entry, 'ag_ben'), [sourceKey(MIA.from, 'screen')]);
  assert.ok(needsChoice(entry, 'ag_ava'));
  const count = f.asked.length;
  await f.run();
  assert.equal(f.asked.length, count, 'a stopped camera never defaults to a screen');
  await f.videos(screen, MIA);
  assert.deepEqual(f.seen(), { 'Mia · screen': ['Ben'], 'Mia · camera': [] }, 'restarting does not renew the choice');
  await f.videos(MIA);
  assert.deepEqual(f.seen(), { Mia: [] });
  assert.deepEqual(chosenBy(entry, 'ag_ben'), []);
});

test('one device can draw both own tiles, or answer an exact single-source request with no tiles', async (t) => {
  const f = await setup(t);
  const share = (kind: 'both' | CallShareKind) => f.owner.call('calls.share', { callId: f.callId, kind });
  await share('both');
  const entry = f.live.hub.entry(f.callId)!;
  const label = (kind: CallShareKind) => entry.state.shares!.find((item) => item.kind === kind)!.name;
  const camera = label('camera');
  const screen = label('screen');
  assert.notEqual(camera, screen);
  const both = await f.see({ who: [camera, screen] });
  assert.deepEqual(both.ask.tiles?.map(({ from, kind }) => [from, kind]), [[undefined, 'camera'], [undefined, 'screen']]);
  const one = await f.see({ who: screen });
  assert.equal(one.ask.kind, 'screen');
  assert.equal(one.ask.tiles, undefined);
  assert.deepEqual(f.seen(), { [camera]: [], [screen]: ['Ava'] });
  f.live.see(f.callId, 'ag_ben', ['pc']);
  assert.deepEqual(chosenBy(entry, 'ag_ben'), [], 'a legacy device choice cannot pick one of two');
  await share('camera');
  assert.deepEqual(chosenBy(entry, 'ag_ava'), []);
  f.live.see(f.callId, 'ag_ben', ['pc']);
  assert.deepEqual(chosenBy(entry, 'ag_ben'), [sourceKey('pc', 'camera')]);
});

test('an away-only choice also ends when its agent leaves', async (t) => {
  const f = await setup(t);
  const entry = f.live.hub.entry(f.callId)!;
  const keys = [sourceKey(MIA.from, 'camera')];
  f.live.see(f.callId, 'ag_ava', [], keys);
  assert.deepEqual(awayChosenBy(entry, 'ag_ava'), keys);
  f.live.hub.setRole(f.callId, 'ag_ava', 'out', 'person');
  assert.deepEqual(awayChosenBy(entry, 'ag_ava'), []);
});
