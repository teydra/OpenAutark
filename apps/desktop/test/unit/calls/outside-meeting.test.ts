// An agent's seat in a Google Meet, Teams or Zoom meeting (CEO 19.12.2026): which links it opens, how an area becomes a
// part of a screen, the seat from the door to the goodbye (its own call, its voice as `app:`, never the person's), and the
// tool's refusals.
// Owns: these checks. Never: a real meeting, a window or an engine.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { LiveVoiceEngine, LiveVoiceEvents, LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { guestName, meetingLink, onMeetingSite, type MeetingAsk, type MeetingTell } from '../../../src/shared/model/outside-meeting.ts';
import { cropOf } from '../../../src/main/capture-source.ts';
import { MEETING_WORDS, ROBOT, lookAtMeeting } from '../../../src/main/meeting-steps.ts';
import { meetingPage, type Seat } from '../../../src/preload/meeting-page.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { callPeople, ownLeg } from '../../../src/runtime/calls/live/call-people.ts';
import type { CallRecord } from '../../../src/shared/model/call.ts';
import { OutsideSeats, type JoinAsk } from '../../../src/runtime/calls/outside/seats.ts';
import { CallLimits, IDLE_GRACE_MS, IDLE_MS, PAID_MAX_MS, PAID_SOON_MS } from '../../../src/runtime/calls/voice/call-limits.ts';
import { LAST_TURN_ASK } from '../../../src/runtime/calls/voice/last-turn.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { NO_CALLS_HERE, REMOVED_REASON } from '../../../src/runtime/devices/removed-here.ts';
import { callOutsideTools } from '../../../src/runtime/tools/builtin/call-outside.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent, harness } from '../chat/harness.ts';
import { fakeConnect } from './fake-socket.ts';
import { ClockTimers } from './live-fixture.ts';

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

test('Teams: both launcher pages lead into the browser, never into the app', () => {
  const enter = new RegExp(MEETING_WORDS.teams.enter, 'i');
  for (const label of ['Continue on this browser', 'Join meeting from this browser', 'Join now']) assert.match(label, enter, label);
  assert.doesNotMatch('Open Teams app to join a meeting', enter);
  assert.equal(guestName('teams', 'Ava (AI)'), 'Ava - AI'); // Teams refuses brackets in a guest's name
  assert.equal(guestName('teams', "Jörg O'Neil/2 (AI)"), "Jörg O'Neil 2 - AI");
  assert.equal(guestName('zoom', 'Ava (AI)'), 'Ava (AI)');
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
  page.body = 'Automated bots aren’t allowed.'; // what Zoom shows an automated browser at the door
  assert.deepEqual(look(false), { phase: 'refused', words: "Automated bots aren't allowed" });
});

test('in Zoom and Meet the seat hears what the page sends to the speaker, until the page takes it off; elsewhere it taps nothing', (t) => {
  class Track extends EventTarget { kind = 'audio'; label: string; constructor(label: string) { super(); this.label = label; } }
  class Stream {
    all: Track[];
    constructor(all: Track[]) { this.all = all; }
    getAudioTracks() { return this.all; }
  }
  const heard: string[] = [];
  const open = (hostname: string) => {
    class Node {
      context: unknown; label: string; stream: Stream; to = new Set<Node>(); gain = { value: 1 }; fftSize = 2;
      constructor(context: unknown, label = '') { this.context = context; this.label = label; this.stream = new Stream([new Track(label)]); }
      connect(to: Node) { this.to.add(to); return to; }
      disconnect(from?: Node) { if (!from) this.to.clear(); else if (!this.to.delete(from)) throw new Error('not connected'); }
    }
    class Context {
      destination = new Node(this, 'speaker');
      createMediaStreamDestination() { return new Node(this, 'tap'); }
      createGain() { return new Node(this); }
      createAnalyser() { return new Node(this); }
      createMediaStreamSource(stream: Stream) { heard.push(stream.getAudioTracks()[0].label); return new Node(this); }
    }
    const page: { location: unknown; top?: unknown; autarkSeat?: Seat } = { location: { href: `https://${hostname}/`, hostname } };
    page.top = page;
    const fakes = { window: page, navigator: { mediaDevices: { getUserMedia: async () => undefined, getDisplayMedia: async () => undefined } }, RTCPeerConnection: class {}, MediaStream: Stream,
      AudioNode: Node, AudioContext: Context, Audio: class { play = async () => undefined; } };
    for (const [name, value] of Object.entries(fakes)) {
      const before = Object.getOwnPropertyDescriptor(globalThis, name);
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
      t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else Reflect.deleteProperty(globalThis, name); });
    }
    meetingPage();
    const context = new Context();
    return { context, player: new Node(context), other: new Node(context) };
  };
  const teams = open('teams.microsoft.com');
  teams.player.connect(teams.context.destination);
  assert.deepEqual([heard, [...teams.player.to].map((one) => one.label)], [[], ['speaker']]);
  // In a group call Meet decodes the others itself and its tracks stay silent (seen 2 Jan 2027).
  const meet = open('meet.google.com');
  meet.player.connect(meet.context.destination);
  assert.deepEqual([heard.splice(0), [...meet.player.to].map((one) => one.label)], [['tap'], ['speaker', 'tap']]);
  const zoom = open('app.zoom.us');
  zoom.player.connect(zoom.other);
  assert.deepEqual(heard, [], 'only what goes to the speaker');
  zoom.player.connect(zoom.context.destination);
  zoom.other.connect(zoom.context.destination);
  assert.deepEqual(heard, ['tap'], 'one voice for all the page plays');
  assert.deepEqual([...zoom.player.to].map((one) => one.label), ['', 'speaker', 'tap']);
  zoom.player.disconnect(zoom.context.destination);
  assert.deepEqual([...zoom.player.to].map((one) => one.label), ['']);
  zoom.other.disconnect();
  assert.equal(zoom.other.to.size, 0);
});

test('the sound of a share goes out only once the service took the picture', async (t) => {
  const out = new Set<string>();
  const node = (name = '') => ({ gain: { value: 1 }, fftSize: 2, stream: {}, connect(to: unknown) { if (name) out.add(name); return to; }, disconnect() { out.delete(name); } });
  class Track extends EventTarget {
    kind: string; label: string;
    constructor(kind: string, label: string) { super(); this.kind = kind; this.label = label; }
    stop() {}
    getSettings() { return { width: 640, height: 400 }; }
  }
  class Stream {
    all: Track[];
    constructor(all: Track[]) { this.all = all; }
    getTracks() { return this.all; }
    getAudioTracks() { return this.all.filter((one) => one.kind === 'audio'); }
    getVideoTracks() { return this.all.filter((one) => one.kind === 'video'); }
  }
  const mediaDevices = { getUserMedia: async () => new Stream([new Track('audio', 'mic')]), getDisplayMedia: async () => new Stream([new Track('video', 'screen'), new Track('audio', 'pc')]) };
  const page: { location: unknown; top?: unknown; autarkSeat?: Seat } = { location: { href: MEET } };
  page.top = page;
  const fakes = { window: page, navigator: { mediaDevices }, RTCPeerConnection: class {}, MediaStream: Stream, AudioContext: class {
    createMediaStreamDestination = () => node(); createGain = () => node(); createAnalyser = () => node();
    createMediaStreamSource = (stream: Stream) => node(stream.getAudioTracks()[0].label);
  } };
  for (const [name, value] of Object.entries(fakes)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else Reflect.deleteProperty(globalThis, name); });
  }
  meetingPage();
  const seat = page.autarkSeat!;
  assert.deepEqual(await seat.share(null, { pc: true, mic: true }), { width: 640, height: 400 });
  assert.deepEqual([[...out], seat.screen() !== null, [...out]], [[], true, ['pc', 'mic']]);
  seat.unshare();
  assert.deepEqual([[...out], seat.screen()], [[], null]);
});

/** Looks answer `looks` in turn, the last one for good; time passes only as fast as the seat looks, the voice's own by `timers`. `paid`: its voice runs on a key. */
function setup(t: { after(fn: () => void): void }, looks: MeetingTell[], paid = false) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const plan = { id: 'acc_plan', provider: 'codex', label: 'Codex', auth: 'cli', home: 'h', planVoice: true, state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as unknown as Account;
  const key = { id: 'acc_key', provider: 'openai', label: 'Key', auth: 'api_key', state: 'ok', priority: 2, enabled: true, detected: false, createdAt: 0 } as unknown as Account;
  const account = paid ? key : plan;
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ben' }, voice: { realtime: paid ? 'auto' : 'off', vocabulary: [] }, calls: {}, ...(paid ? { routing: { allowPaidFallback: true } } : {}) }) },
    accounts: { list: () => [account], get: () => account, apiKey: async () => (paid ? 'sk-test' : undefined) },
    catalog: { list: () => [] },
  });
  const services = h.services as unknown as RuntimeServices;
  const log = new CallLog(() => services);
  let events: LiveVoiceEvents | undefined;
  const told: string[] = [];
  const timers = new ClockTimers(h.clock);
  const session = { transport: 'webrtc', interrupt() {}, inform() {}, tell(text: string) { told.push(text); }, redirect() {}, setQuiet() {}, close() {} } as LiveVoiceSession;
  const engine = (): LiveVoiceEngine => ({ id: paid ? 'gpt-live' : 'codex-live', open: async (_config, sink) => { events = sink; return { session, answer: 'v=0 answer' }; } });
  const voice = new VoiceCalls({ services: () => services, log, fetch: async () => { throw new Error('no network'); }, connect: fakeConnect().connect, engine, timers });
  const sources: unknown[] = [];
  const connect = voice.connect.bind(voice);
  voice.connect = (callId, leg, offer, options) => { sources.push(options?.source); return connect(callId, leg, offer, options); };
  const asked: MeetingAsk[] = [];
  const meeting = async (ask: MeetingAsk): Promise<MeetingTell> => {
    asked.push(ask);
    if (ask.do === 'look') return looks.length > 1 ? looks.shift()! : looks[0];
    return ask.do === 'offer' ? { sdp: 'v=0 offer' } : ask.do === 'share' ? { shown: 'screen 0 (640×400)' } : {};
  };
  const stay = new AbortController(); // this PC in its company; aborted: it was removed
  const seats = new OutsideSeats({ log, voice: () => voice, meeting, warn: () => undefined, stay: () => stay.signal, wait: () => new Promise((done) => { setImmediate(done); }) });
  t.after(() => { seats.stop(); voice.stop(); });
  const later: string[] = [];
  const chats: string[] = [];
  const ask = (over: Partial<JoinAsk> = {}): JoinAsk => ({
    agentId: 'ag_ava', name: 'Ava (AI)', meeting: meetingLink(MEET)!, later: (text) => later.push(text),
    chat: () => { const { id } = h.chats.create({ title: 'Google Meet meeting', agentIds: ['ag_ava'], humans: true, createdBy: 'ag_ava', lead: 'ag_ava' }); chats.push(id); return id; }, ...over,
  });
  const done = () => asked.map((one) => one.do).filter((one) => one !== 'look');
  const until = async (check: () => boolean, what: string) => { for (let i = 0; i < 3_000 && !check(); i++) await new Promise((r) => { setImmediate(r); }); assert.ok(check(), what); };
  return { h, log, seats, stay, ask, asked, done, later, chats, sources, until, timers, told, session, voice, events: () => events! };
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

test('2.1.197: the voice gets its silent last turn only when the meeting itself is over; the window waits for it, and an agent that leaves takes its voice along', async (t) => {
  for (const how of ['over', 'left'] as const) {
    const looks: MeetingTell[] = [{ phase: 'in' }];
    const f = setup(t, looks);
    let ask: (() => string | undefined) | undefined;
    let release = () => {};
    Object.assign(f.session, { drain: (_ms: number, wanted?: () => string | undefined) => { ask = wanted; return new Promise<void>((resolve) => { release = resolve; }); } });
    await f.seats.join(f.ask());
    await f.until(() => f.done().includes('voice'), 'the voice speaks');
    f.events().heard('Ava, please send the notes', 'app:Google Meet meeting');
    const left = how === 'left' ? f.seats.leave('ag_ava') : undefined;
    if (how === 'over') looks[0] = { phase: 'ended' };
    await f.until(() => f.log.running().length === 0, 'the call ended');
    assert.equal(ask?.(), how === 'over' ? LAST_TURN_ASK : undefined, how);
    for (let i = 0; i < 20; i++) await new Promise((r) => { setImmediate(r); });
    assert.ok(!f.done().includes('close'), 'the window holds the connection until its voice is gone');
    release();
    await f.until(() => f.done().includes('close'), 'then it goes');
    await left;
  }
});

test('sharing that the service ended is no longer told as shared', async (t) => {
  const looks: MeetingTell[] = [{ phase: 'in' }];
  const f = setup(t, looks);
  await f.seats.join(f.ask());
  assert.ok((await f.seats.share('ag_ava', { screen: 0 }, { pc: true, mic: false })).sharing);
  looks[0] = { phase: 'in', stopped: true };
  await f.until(() => f.seats.state('ag_ava')?.sharing === undefined, 'cleared');
});

test('a meeting that looks over for a moment is not left; one that stays over is, and a share that ended meanwhile is told', async (t) => {
  const over: MeetingTell = { phase: 'ended' };
  const looks: MeetingTell[] = [{ phase: 'in' }];
  const f = setup(t, looks);
  const { callId } = await f.seats.join(f.ask());
  await f.until(() => f.done().includes('voice'), 'in');
  await f.seats.share('ag_ava', { screen: 0 }, { pc: true, mic: false });
  looks.push({ ...over, stopped: true }, over, over, over, { phase: 'in' }, over, over, over, over, { phase: 'in' }, { phase: 'in' });
  await f.until(() => looks.length === 1, 'looked');
  await f.until(() => f.seats.state('ag_ava')?.sharing === undefined, 'cleared');
  assert.deepEqual([f.seats.state('ag_ava')?.phase, f.seats.state('ag_ava')?.callId, f.later], ['in', callId, []], 'four looks without its bar are no end');
  const before = f.asked.filter((one) => one.do === 'look').length;
  looks[0] = over;
  await f.until(() => f.later.length > 0, 'told');
  assert.deepEqual(f.later, ['The Google Meet meeting is over for me.']);
  assert.equal(f.asked.filter((one) => one.do === 'look').length - before, 5, 'five in a row are');
});

test('a service that wants an account, a passcode or a human says so plainly: no call starts and the window closes', async (t) => {
  for (const [phase, says] of [['signin', /lets only people with an account into this meeting\. A person can sign in once for this PC/], ['passcode', /full link with the passcode/], ['robot', /the meeting seat cannot pass such a check, so I cannot join/], ['refused', /did not let me in/]] as const) {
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
  assert.deepEqual(f.later, ['I left Google Meet: nobody there opened the door for 10 minutes.']);
  assert.ok(f.done().includes('close') && !f.seats.state('ag_ava'));
});

test('the seat goes when its Autark call, its own call, the meeting or the voice ends, or the whole call comes – and the agent hears why', async (t) => {
  const ends = {
    'the call': 'the Autark call I joined it from ended', 'its own call': 'my call there ended', 'the meeting': null, 'the voice': 'my voice there ended: the line dropped',
    'the whole call': 'the whole call I joined it from is in this meeting now and speaks for me there',
  };
  for (const [how, why] of Object.entries(ends)) {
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
    else if (how === 'the voice') f.events().closed('the line dropped');
    else f.seats.giveWay(within, meetingLink(MEET)!.url);
    await f.until(() => f.done().includes('close') && !f.seats.state('ag_ava') && f.later.length > 0, how);
    assert.ok(!f.log.running().some((call) => call.callId === callId), `${how}: its call ended`);
    assert.deepEqual(f.later, [why ? `I left Google Meet: ${why}.` : 'The Google Meet meeting is over for me. Google Meet says: "the meeting has ended".'], how);
  }
});

test('in a meeting the voice asks nobody whether they are still there: it goes without a word after an hour in which nobody spoke', async (t) => {
  const f = setup(t, [{ phase: 'in' }]);
  const { callId } = await f.seats.join(f.ask());
  await f.until(() => f.done().includes('voice'), 'in');
  const running = () => f.log.running().some((call) => call.callId === callId);
  f.timers.advance(IDLE_MS + IDLE_GRACE_MS);
  assert.deepEqual([running(), f.told], [true, []], 'a quiet stretch is part of a meeting');
  f.timers.advance(50 * 60_000);
  f.events().heard('next point', 'person-mic');
  f.timers.advance(50 * 60_000);
  f.events().said('My part: the numbers', { words: 4 });
  f.timers.advance(60 * 60_000 - 1);
  assert.equal(running(), true, 'what others say and what it says itself start the hour over');
  f.timers.advance(1);
  assert.equal(running(), false);
  await f.until(() => f.later.length > 0, 'told');
  assert.deepEqual([f.later, f.told], [['I left Google Meet: nobody spoke there for 60 minutes.'], []]);
});

test('a paid voice stays an hour at most: the agent hears it five minutes before, the meeting hears nothing', async (t) => {
  const f = setup(t, [{ phase: 'in' }], true);
  const { callId } = await f.seats.join(f.ask());
  await f.until(() => f.done().includes('voice'), 'in');
  const running = () => f.log.running().some((call) => call.callId === callId);
  const talk = (minutes: number) => { for (let i = 0; i < minutes; i++) { f.timers.advance(60_000); f.events().heard('go on', 'person-mic'); } };
  talk(54);
  assert.deepEqual(f.later, []);
  talk(1);
  assert.deepEqual([running(), f.later], [true, ['In 5 minutes I leave Google Meet: a call on a paid voice ends after 60 minutes. Then I can join again.']]);
  talk(5);
  assert.equal(running(), false);
  await f.until(() => f.later.length > 1, 'told');
  assert.deepEqual([f.later[1], f.told], ['I left Google Meet: a call on a paid voice ends after 60 minutes. I can join again.', []]);
});

test("the seat in an outside meeting is never the owner's own leg, whatever its row says", () => {
  const seat = { participant: 'device:outside', name: 'Google Meet', pc: 'pc_1' };
  for (const [leg, me] of [[seat, { pc: 'pc_1' }], [seat, {}], [{ ...seat, person: 'Google Meet' }, { name: 'Google Meet' }], [{ ...seat, personId: 'per_1' }, { personId: 'per_1' }]] as const) {
    assert.equal(ownLeg(leg, me), false, JSON.stringify([leg, me]));
  }
  assert.equal(ownLeg({ participant: 'device:pc', name: 'Desk', pc: 'pc_1' }, { pc: 'pc_1' }), true, "the owner's own PC still is");
  const people = callPeople({ participant: 'device:pc', name: 'Desk', pc: 'pc_1', joined: [seat] } as unknown as CallRecord, 'Ben', { pc: 'pc_1' });
  assert.deepEqual(people.map((one) => [one.id === HUMAN_ID, one.name, one.devices]), [[true, 'Ben', ['Desk']], [false, 'Google Meet', ['Google Meet']]]);
});

test('a paid voice renewed in its last five minutes does not tell the seat a second time', () => {
  let at = 0;
  const clock = { now: () => at, set: (ms: number) => { at = ms; } };
  const timers = new ClockTimers(clock);
  const limits = new CallLimits(timers, clock.now);
  const heard: string[] = [];
  const seat = { soon: () => heard.push('soon'), ended: (limit: string) => heard.push(limit), goodbye: () => heard.push('goodbye') };
  const call = { paid: true, seat, say: () => undefined, end: () => undefined };
  const first = limits.watch('call_1', call);
  timers.advance(PAID_MAX_MS - PAID_SOON_MS);
  assert.deepEqual(heard, ['soon']);
  first.stop();
  const renewed = limits.watch('call_1', call); // a reconnect, or the voice offered again after a mute spell
  timers.advance(PAID_SOON_MS);
  assert.deepEqual(heard, ['soon', 'paid'], 'said once, then the hour ends as before');
  renewed.stop();
  limits.forget('call_1');
  limits.watch('call_1', call);
  timers.advance(PAID_MAX_MS - PAID_SOON_MS);
  assert.deepEqual(heard, ['soon', 'paid', 'soon'], 'a new call hears it again');
});

test('a Zoom link gives the agent a reason, without opening a window or starting a call', async (t) => {
  const f = setup(t, [{ phase: 'in' }]);
  const answer = await f.seats.join(f.ask({ meeting: meetingLink('https://zoom.us/j/81234567890')! }));
  assert.equal(answer.phase, 'refused');
  assert.match(answer.text, /Zoom blocks automated guests/);
  assert.deepEqual([f.done(), f.chats, f.seats.state('ag_ava')], [[], [], undefined]);
});

test('joining while the old seat still leaves gives a new one, also in another meeting', async (t) => {
  for (const link of [MEET, 'https://teams.live.com/meet/123456789']) {
    const f = setup(t, [{ phase: 'in' }]);
    const first = await f.seats.join(f.ask());
    const left = f.seats.leave('ag_ava');
    assert.equal(f.seats.state('ag_ava'), undefined, 'a seat that leaves is none');
    const second = await f.seats.join(f.ask({ meeting: meetingLink(link)! }));
    await left;
    assert.equal(second.phase, 'in');
    assert.notEqual(second.callId, first.callId);
    assert.deepEqual(f.done().filter((one) => one === 'open' || one === 'close'), ['open', 'close', 'open'], 'the old window is gone first');
    assert.equal(f.seats.state('ag_ava')?.callId, second.callId);
  }
});

test('5.1.22: the PC is removed while a new seat waits for the old one to leave: no second meeting opens', async (t) => {
  const f = setup(t, [{ phase: 'in' }]);
  await f.seats.join(f.ask());
  const left = f.seats.leave('ag_ava');
  const second = f.seats.join(f.ask());
  f.stay.abort();
  await assert.rejects(second, new RegExp(NO_CALLS_HERE));
  await left;
  assert.deepEqual(f.done().filter((one) => one === 'open' || one === 'close'), ['open', 'close']);
  assert.deepEqual([f.chats.length, f.seats.state('ag_ava')], [1, undefined], 'no chat for it either');
});

test('5.1.22: a seat that leaves with the removal of its PC tells its agent nothing', async (t) => {
  for (const removed of [false, true]) {
    const f = setup(t, [{ phase: 'in' }]);
    await f.seats.join(f.ask());
    await f.until(() => f.sources.length > 0, 'its voice runs');
    if (removed) f.stay.abort();
    f.seats.leaveAll(REMOVED_REASON);
    await f.until(() => f.done().includes('close'), 'its window closes');
    assert.equal(f.later.length, removed ? 0 : 1, `removed: ${removed}`);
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
  assert.match(String(await run({ action: 'join', link: '81234567890' })), /Zoom blocks automated guests/);
  assert.match(String(await run({ action: 'join', link: MEET, call: 'call_other' })), /No running call call_other that I am part of/);
  for (const link of ['http://example.com/x', 'https://localhost/x', 'https://192.168.0.1/room']) assert.match(String(await run({ action: 'join', link })), /no meeting link I can open/, link);
  assert.match(String(await run({ action: 'share', screen: 0, window: 'Word' })), /one of screen, window or area/);
  assert.deepEqual(await run({ action: 'leave' }), { ok: true, left: false });
  await assert.rejects(run({ action: 'stop_sharing' }), /in no outside meeting/);
  await assert.rejects(run({ action: 'join', link: MEET }), /needs a live voice/);
});

test('Zoom: the bar before the waiting room is not in, and a guest sent back waits', (t) => {
  const page = { body: '', leave: true };
  const element = (text: string) => ({ innerText: text, getAttribute: () => null });
  const globals = globalThis as unknown as { document?: unknown; location?: unknown };
  const before = { document: globals.document, location: globals.location };
  t.after(() => Object.assign(globals, before));
  Object.assign(globals, { location: { hostname: 'app.zoom.us' }, document: {
    get body() { return element(page.body); },
    querySelectorAll: (selector: string) => (selector.startsWith('button') && page.leave ? [element('Leave')] : []),
  } });
  const look = (entered: boolean) => lookAtMeeting(MEETING_WORDS.zoom, ROBOT, 'Ava (AI)', entered);
  page.body = 'Joining Meeting... Zoom Meeting Audio Video Participants Chat Share React More Leave';
  assert.deepEqual(look(false), { phase: 'joining' }, 'the bar shows before the waiting room does');
  page.body = 'Zoom Meeting Audio Video 2 Participants Chat Share React More Leave';
  assert.deepEqual(look(false), { phase: 'in' });
  page.leave = false;
  page.body = 'The host will admit you when they’re ready Exit';
  assert.deepEqual(look(true), { phase: 'waiting', words: 'host will admit you when they\'re ready Exit' });
  page.body = 'Host has joined. We’ve let them know you’re here. Exit';
  assert.equal(look(false).phase, 'waiting');
  assert.deepEqual(look(true), { phase: 'waiting', words: "We've let them know you're here" });
  page.body = 'You have been removed from this meeting by the host. Exit';
  assert.equal(look(true).phase, 'ended');
});
