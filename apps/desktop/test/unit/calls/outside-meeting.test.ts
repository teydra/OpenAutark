// An agent's seat in a Google Meet, Teams or Zoom meeting (CEO 19.12.2026): which links it opens, how an area becomes a
// part of a screen, the seat from the door to the goodbye (its own call, its voice as `app:`, never the person's), and the
// tool's refusals.
// Owns: these checks. Never: a real meeting, a window or an engine.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { LiveVoiceEngine, LiveVoiceEvents, LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { meetingLink, onMeetingSite, type MeetingAsk, type MeetingTell } from '../../../src/shared/model/outside-meeting.ts';
import { cropOf } from '../../../src/main/meeting-window.ts';
import { MEETING_WORDS, ROBOT, lookAtMeeting } from '../../../src/main/meeting-steps.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { OutsideSeats, type JoinAsk } from '../../../src/runtime/calls/outside/seats.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { callOutsideTools } from '../../../src/runtime/tools/builtin/call-outside.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent, harness } from '../chat/harness.ts';
import { fakeConnect } from './fake-socket.ts';

const MEET = 'https://meet.google.com/abc-defg-hij';

test('only https links to a meeting of the three services open, and the window stays on their sites', () => {
  assert.deepEqual(meetingLink(` ${MEET}?authuser=1 `), { service: 'meet', url: `${MEET}?hl=en` });
  assert.equal(meetingLink('https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=%7b%7d')?.service, 'teams');
  assert.equal(meetingLink('https://teams.live.com/meet/9312345678901?p=abc')?.service, 'teams');
  assert.deepEqual(meetingLink('https://us02web.zoom.us/j/81234567890?pwd=a.1'), { service: 'zoom', url: 'https://app.zoom.us/wc/81234567890/join?from=pwa&pwd=a.1' });
  for (const no of ['', 'abc-defg-hij', MEET.replace('https', 'http'), 'https://meet.google.com/', 'https://meet.google.com.evil.example/abc-defg-hij', 'https://evil.example/j/81234567890',
    'https://user@meet.google.com/abc-defg-hij', 'https://meet.google.com:8443/abc-defg-hij', 'https://notzoom.us/j/81234567890', 'https://zoom.us/my/anton', 'https://teams.microsoft.com/', 'file:///C:/x']) assert.equal(meetingLink(no), null, no);
  assert.ok(onMeetingSite('teams', 'https://login.microsoftonline.com/common'));
  assert.ok(!onMeetingSite('zoom', 'https://zoom.us.evil.example/') && !onMeetingSite('meet', 'http://meet.google.com/') && !onMeetingSite('meet', 'https://zoom.us/'));
});

test('an area is a part of the screen it lies on, cut at its edge; off every screen it is refused', () => {
  const screens = [{ x: 0, y: 0, width: 1920, height: 1080 }, { x: 1920, y: 0, width: 1000, height: 500 }];
  assert.deepEqual(cropOf({ x: 960, y: 540, width: 960, height: 540 }, screens), { screen: 0, crop: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } });
  assert.deepEqual(cropOf({ x: 2420, y: 250, width: 900, height: 900 }, screens), { screen: 1, crop: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } });
  assert.equal(cropOf({ x: 1900, y: 0, width: 200, height: 100 }, screens).screen, 1, 'the screen that holds most of it');
  for (const area of [{ x: 5000, y: 0, width: 100, height: 100 }, { x: 0, y: 0, width: 5, height: 100 }]) assert.throws(() => cropOf(area, screens), /on no screen or smaller .*0: 1920×1080 at 0,0; 1: 1000×500 at 1920,0/);
});

test('a meeting that says it is full after its bar appeared is no meeting; what people write there ends nothing', (t) => {
  const page = { body: '', dialog: '', leave: true };
  const element = (text: string) => ({ innerText: text, getAttribute: () => null });
  const globals = globalThis as unknown as { document?: unknown; location?: unknown };
  const before = { document: globals.document, location: globals.location };
  t.after(() => Object.assign(globals, before));
  Object.assign(globals, { location: { hostname: 'app.zoom.us' }, document: {
    get body() { return element(page.body); },
    querySelectorAll: (selector: string) => (selector.startsWith('button') ? (page.leave ? [element('Leave')] : []) : selector.includes('dialog') ? [element(page.dialog)] : []),
  } });
  const look = (entered: boolean) => lookAtMeeting(MEETING_WORDS.zoom, ROBOT, 'Ava (AI)', entered);
  assert.deepEqual(look(false), { phase: 'in' });
  page.body = 'Ben: the meeting has ended, are you a robot?';
  assert.deepEqual(look(true), { phase: 'in' });
  page.dialog = 'This meeting has reached the maximum number of attendees allowed.';
  assert.deepEqual(look(true), { phase: 'refused', words: 'maximum number of attendees' });
  Object.assign(page, { dialog: '', leave: false });
  assert.equal(look(true).phase, 'ended');
});

/** Looks answer `looks` in turn, the last one for good; time passes only as fast as the seat looks. */
function setup(t: { after(fn: () => void): void }, looks: MeetingTell[]) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const plan = { id: 'acc_plan', provider: 'codex', label: 'Codex', auth: 'cli', home: 'h', planVoice: true, state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as unknown as Account;
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ben' }, voice: { realtime: 'off', vocabulary: [] }, calls: {} }) },
    accounts: { list: () => [plan], get: () => plan, apiKey: async () => undefined },
    catalog: { list: () => [] },
  });
  const services = h.services as unknown as RuntimeServices;
  const log = new CallLog(() => services);
  let events: LiveVoiceEvents | undefined;
  const session = { transport: 'webrtc', interrupt() {}, inform() {}, tell() {}, redirect() {}, setQuiet() {}, close() {} } as LiveVoiceSession;
  const engine = (): LiveVoiceEngine => ({ id: 'codex-live', open: async (_config, sink) => { events = sink; return { session, answer: 'v=0 answer' }; } });
  const voice = new VoiceCalls({ services: () => services, log, fetch: async () => { throw new Error('no network'); }, connect: fakeConnect().connect, engine });
  const sources: unknown[] = [];
  const connect = voice.connect.bind(voice);
  voice.connect = (callId, leg, offer, options) => { sources.push(options?.source); return connect(callId, leg, offer, options); };
  const asked: MeetingAsk[] = [];
  const meeting = async (ask: MeetingAsk): Promise<MeetingTell> => {
    asked.push(ask);
    if (ask.do === 'look') return looks.length > 1 ? looks.shift()! : looks[0];
    return ask.do === 'offer' ? { sdp: 'v=0 offer' } : ask.do === 'share' ? { shown: 'screen 0 (640×400)' } : {};
  };
  const seats = new OutsideSeats({ log, voice: () => voice, meeting, warn: () => undefined, wait: () => new Promise((done) => { setImmediate(done); }) });
  t.after(() => { seats.stop(); voice.stop(); });
  const later: string[] = [];
  const chats: string[] = [];
  const ask = (over: Partial<JoinAsk> = {}): JoinAsk => ({
    agentId: 'ag_ava', name: 'Ava (AI)', meeting: meetingLink(MEET)!, later: (text) => later.push(text),
    chat: () => { const { id } = h.chats.create({ title: 'Google Meet meeting', agentIds: ['ag_ava'], humans: true, createdBy: 'ag_ava', lead: 'ag_ava' }); chats.push(id); return id; }, ...over,
  });
  const done = () => asked.map((one) => one.do).filter((one) => one !== 'look');
  const until = async (check: () => boolean, what: string) => { for (let i = 0; i < 3_000 && !check(); i++) await new Promise((r) => { setImmediate(r); }); assert.ok(check(), what); };
  return { h, log, seats, ask, asked, done, later, chats, sources, until, events: () => events! };
}

test('a seat waits at the door, then gets its own call with the meeting as `app:` sound; it shares, stops and leaves', async (t) => {
  const f = setup(t, [{ phase: 'joining' }, { phase: 'waiting', words: 'Asking to be let in' }, { phase: 'in' }]);
  const state = await f.seats.join(f.ask());
  assert.equal(state.phase, 'in');
  assert.deepEqual(f.asked[0], { seat: f.asked[0].seat, do: 'open', link: `${MEET}?hl=en`, name: 'Ava (AI)' });
  assert.deepEqual(f.log.running(), [{ callId: state.callId, conversationId: f.chats[0] }]);
  await f.until(() => f.done().includes('voice'), 'the voice speaks');
  assert.deepEqual(f.done(), ['open', 'offer', 'answer', 'voice']);
  assert.deepEqual(f.sources, ['app:Google Meet meeting'], "never the person's voice");
  assert.equal((await f.seats.join(f.ask())).callId, state.callId, 'joining again tells the state');
  await assert.rejects(f.seats.join(f.ask({ meeting: meetingLink('https://zoom.us/j/81234567890')! })), /already in another meeting \(Google Meet\): leave it first/);
  assert.equal((await f.seats.share('ag_ava', { screen: 0 }, { pc: true, mic: false })).sharing, 'screen 0 (640×400)');
  assert.deepEqual(f.asked.find((one) => one.do === 'share'), { seat: f.asked[0].seat, do: 'share', picture: { screen: 0 }, sound: { pc: true, mic: false } });
  assert.equal((await f.seats.unshare('ag_ava')).sharing, undefined);
  assert.equal(await f.seats.leave('ag_ava'), true);
  assert.deepEqual(f.done().slice(-3), ['voice', 'unshare', 'close'], 'silent first, then the window goes');
  assert.deepEqual([f.log.running(), f.seats.state('ag_ava'), f.later], [[], undefined, []]);
  await assert.rejects(f.seats.share('ag_ava', {}, { pc: false, mic: false }), /in no outside meeting/);
});

test('sharing that the service ended is no longer told as shared', async (t) => {
  const looks: MeetingTell[] = [{ phase: 'in' }];
  const f = setup(t, looks);
  await f.seats.join(f.ask());
  assert.ok((await f.seats.share('ag_ava', { screen: 0 }, { pc: true, mic: false })).sharing);
  looks[0] = { phase: 'in', stopped: true };
  await f.until(() => f.seats.state('ag_ava')?.sharing === undefined, 'cleared');
});

test('a service that wants an account, a passcode or a human says so plainly: no call starts and the window closes', async (t) => {
  for (const [phase, says] of [['signin', /only signed-in accounts/], ['passcode', /full link with the passcode/], ['robot', /I do not answer such a check/], ['refused', /did not let me in/]] as const) {
    const f = setup(t, [{ phase, words: 'x' }]);
    const state = await f.seats.join(f.ask());
    assert.equal(state.phase, phase);
    assert.match(state.text, says);
    await f.until(() => f.done().includes('close'), 'closed');
    assert.deepEqual([f.chats, f.log.running(), f.seats.state('ag_ava'), f.later], [[], [], undefined, []]);
  }
});

test('nobody opens: join answers while it waits, the seat tells the agent when it gives up', async (t) => {
  const f = setup(t, [{ phase: 'waiting' }]);
  assert.match((await f.seats.join(f.ask())).text, /the host has to let me in/);
  assert.equal(f.seats.state('ag_ava')?.phase, 'waiting');
  await f.until(() => f.later.length > 0, 'told');
  assert.deepEqual(f.later, ['Nobody let me into the Google Meet meeting for 10 minutes, so I left its door.']);
  assert.ok(f.done().includes('close') && !f.seats.state('ag_ava'));
});

test('the seat goes when its Autark call, its own call, the meeting or the voice ends', async (t) => {
  for (const how of ['the call', 'its own call', 'the meeting', 'the voice'] as const) {
    const looks: MeetingTell[] = [{ phase: 'in' }];
    const f = setup(t, looks);
    const chat = f.h.chats.create({ agentIds: ['ag_ava'], humans: true, createdBy: HUMAN_ID, lead: 'ag_ava' });
    const within = f.log.start(chat.id, { key: 'desk', name: 'PC' });
    const { callId } = await f.seats.join(f.ask({ within }));
    await f.until(() => f.done().includes('voice'), 'in');
    await new Promise((r) => { setTimeout(r, 5); });
    if (how === 'the call') f.log.end(within, 'desk');
    else if (how === 'its own call') f.log.end(callId!);
    else if (how === 'the meeting') looks[0] = { phase: 'ended', words: 'the meeting has ended' };
    else f.events().closed('the line dropped');
    await f.until(() => f.done().includes('close') && !f.seats.state('ag_ava'), how);
    assert.ok(!f.log.running().some((call) => call.callId === callId), `${how}: its call ended`);
  }
});

test('the tool names what is missing or not allowed', async (t) => {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], humans: true, createdBy: HUMAN_ID, lead: 'ag_ava' });
  const run = async (args: Record<string, unknown>) => {
    const ctx = { agent: h.org.get('ag_ava')!, runId: 'run_1', mode: 'general', services: h.services, signal: new AbortController().signal, status: () => undefined, conversationId: chat.id } as unknown as ToolContext;
    const out = await callOutsideTools[0].run(args, ctx);
    return out.isError ? (out.content[0] as { text: string }).text : out.structured as Record<string, unknown>;
  };
  assert.match(String(await run({ action: 'join', link: MEET })), /runs without a screen/);
  Object.assign(h.services, { host: { meeting: async () => ({}) } });
  createCalls(h.services as unknown as RuntimeServices);
  t.after(() => stopCalls(h.services));
  assert.match(String(await run({ action: 'join' })), /No meeting link/);
  assert.match(String(await run({ action: 'join', link: MEET, callId: 'call_other' })), /No running call call_other that I am part of/);
  assert.match(String(await run({ action: 'join', link: 'https://example.com/x' })), /no meeting link I can open/);
  assert.match(String(await run({ action: 'share', screen: 0, window: 'Word' })), /one of screen, window or area/);
  assert.deepEqual(await run({ action: 'leave' }), { ok: true, left: false });
  await assert.rejects(run({ action: 'stop_sharing' }), /in no outside meeting/);
  await assert.rejects(run({ action: 'join', link: MEET }), /needs a live voice/);
});
