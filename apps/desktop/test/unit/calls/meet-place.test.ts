// F4 (meetings, PR 2): the Meet place – the seat as ONE leg of a call through the Audio Port. A fake seat page steps through Meet's page
// states (a snapshot each, meet-dom.ts), in front of the REAL Audio Port, call log, call hub and voice calls (a fake engine and a fake leg):
// admitted → one call in the chat, the leg named "Google Meet", PCM both ways, the voice quiet, the meeting's words stored as caller lines,
// and a "Stopp" from the meeting stops nothing; denied → no call, one line, one knock; 10 minutes in the lobby (fake time) → leave and
// one line; the call ends, the agent steps out or the page shows the end → the seat leaves and its profile folder is gone; a second seat or
// a running call in the chat → refused; no live voice → no browser, no knock, the port's line in the chat.
// Owns: these checks. Never: a real browser, Meet, a network or a real voice engine.

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { AUDIO_PORT_FRAME_BYTES, type LiveVoiceEngine, type LiveVoiceEvents } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { AudioPortServer, type PortLeg } from '../../../src/runtime/calls/audio-port/server.ts';
import { callHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { createLive, setLive } from '../../../src/runtime/calls/live/live-wiring.ts';
import { joinMeet, LOBBY_MAX_MS, MEET_PLACE, MEET_SOURCE, SEAT_NAME_SUFFIX, type MeetPlaceDeps, type SeatHandle } from '../../../src/runtime/calls/meet/meet-place.ts';
import { meetSnapshotScript, type MeetControl, type MeetSnapshot } from '../../../src/runtime/calls/meet/meet-dom.ts';
import type { RealtimeCalls } from '../../../src/runtime/calls/realtime/session.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import type { ChatOpener } from '../../../src/runtime/decision/engine-runner.ts';
import { agent, harness } from '../chat/harness.ts';
import { fakeConnect, pcm } from './fake-socket.ts';
import { fakeSession } from './live-fixture.ts';

const URL = 'https://meet.google.com/abc-defg-hij';
const ctl = (label: string, x: number, y: number): MeetControl => ({ label, x, y, disabled: false });
const ASK = { x: 410, y: 396 };
const LEAVE = { x: 640, y: 620 };
const shot = (text: string, controls: MeetControl[], field: MeetSnapshot['field'] = null, url = URL): MeetSnapshot => ({ url, text, controls, field });
const BAR = [ctl('Mikrofon ausschalten', 330, 620), ctl('Anruf verlassen', LEAVE.x, LEAVE.y)];
const PREJOIN = shot('Meet Ihr Name 0/60 Teilnahme erbitten', [ctl('Teilnahme erbitten', ASK.x, ASK.y)], { x: 400, y: 318 });
const LOBBY = shot('Bitte warten Sie, bis Sie vom Organisator der Besprechung in den Anruf eingelassen werden', BAR);
const IN_CALL = shot('17:34 | abc-defg-hij 2', [...BAR, ctl('Hand heben', 500, 620), ctl('Jetzt präsentieren', 450, 620)]);
const DENIED = shot('Du kannst nicht an diesem Anruf teilnehmen Deine Anfrage wurde abgelehnt', [ctl('Zurück zum Startbildschirm', 400, 500)]);
const ENDED = shot('Du hast den Anruf verlassen', [ctl('Wieder teilnehmen', 400, 500)]);

/** The seat's page: shows one snapshot at a time, counts the knocks, hands out the "meeting's" PCM and takes the voice's. */
class FakePage {
  current: MeetSnapshot = PREJOIN;
  /** What "Ask to join" shows next. */
  afterKnock: MeetSnapshot = LOBBY;
  readonly profile = mkdtempSync(path.join(os.tmpdir(), 'meet-place-'));
  readonly methods: string[] = [];
  readonly clicks: Array<{ x: number; y: number }> = [];
  typed: string[] = [];
  knocks = 0;
  left = 0;
  closed = false;
  /** PCM the "meeting" says, handed out by the next pulls. */
  hear: Uint8Array[] = [];
  pushed = 0;
  opened = 0;

  handle(): SeatHandle {
    return {
      profile: this.profile,
      eval: async (expression) => {
        if (expression === meetSnapshotScript()) return this.current;
        if (expression.startsWith('__autarkSeat.pull')) return { b64: Buffer.from(this.hear.shift() ?? new Uint8Array(0)).toString('base64'), under: 0, maxGap: 0, stalls: 0, maxStall: 0, dropped: 0, tracks: 1 };
        const push = /^__autarkSeat\.push\("([^"]*)"\)$/.exec(expression);
        if (push) this.pushed += Buffer.from(push[1]!, 'base64').byteLength;
        return undefined;
      },
      send: async (method, params = {}) => {
        this.methods.push(method);
        if (method === 'Input.insertText') this.typed.push(String(params.text));
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') {
          const at = { x: Number(params.x), y: Number(params.y) };
          this.clicks.push(at);
          if (at.x === ASK.x && at.y === ASK.y && this.current.controls.some((one) => one.x === ASK.x)) { this.knocks += 1; this.current = this.afterKnock; }
          if (at.x === LEAVE.x && at.y === LEAVE.y) { this.left += 1; this.current = ENDED; }
        }
        return {};
      },
      close: async () => { this.closed = true; rmSync(this.profile, { recursive: true, force: true }); },
    };
  }
}

class FakeLeg implements PortLeg {
  sent: number[] = [];
  closed = false;
  readonly audio: (pcm: Uint8Array) => void;
  constructor(audio: (pcm: Uint8Array) => void) { this.audio = audio; }
  async offer(): Promise<string> { return 'v=0 offer'; }
  async answer(): Promise<void> { /* */ }
  send(data: Uint8Array): void { this.sent.push(data.byteLength); }
  setMuted(): void { /* */ }
  setOutputCut(): void { /* */ }
  close(): void { this.closed = true; }
}

const plan = { id: 'acc_plan', provider: 'codex', label: 'Codex', auth: 'cli', home: 'h', planVoice: true, state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as unknown as Account;

function place(options: { voiceFree?: boolean } = {}) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ben', language: 'en' }, voice: { realtime: 'off', vocabulary: [] }, calls: { audioPort: false } }) },
    accounts: { list: () => (options.voiceFree === false ? [] : [plan]), get: () => plan, apiKey: async () => undefined },
    catalog: { list: () => [] },
  });
  const services = h.services as unknown as RuntimeServices;
  const log = new CallLog(() => services);
  const opener: ChatOpener = () => ({ open: () => {}, say: async () => ({ text: '' }), close: () => {} }) as unknown as ReturnType<ChatOpener>;
  const live = createLive(services, log, undefined, () => false, opener);
  setLive(services, live);
  let events: LiveVoiceEvents | undefined;
  const session = fakeSession();
  const engine = (): LiveVoiceEngine => ({ id: 'codex-live', open: async (_config, sink) => { events = sink; return { session, answer: 'v=0 answer' }; } });
  const voice = new VoiceCalls({ services: () => services, log, fetch: async () => { throw new Error('no network'); }, connect: fakeConnect().connect, engine, hub: () => live.hub });
  const legs: FakeLeg[] = [];
  const server = new AudioPortServer({ services: () => services, log, realtime: {} as RealtimeCalls, voice: () => voice, token: async () => 'token-not-needed-123', leg: (onAudio) => { const leg = new FakeLeg(onAudio); legs.push(leg); return leg; } });
  // fake time: a sleep moves the clock at once; `onSleep` can change what the page shows
  let now = 1_800_000_000_000;
  const sleeps = { count: 0, on: undefined as undefined | ((count: number) => void) };
  const clock: NonNullable<MeetPlaceDeps['clock']> = { now: () => now, sleep: async (ms) => { now += ms; sleeps.count += 1; sleeps.on?.(sleeps.count); await new Promise((resolve) => setImmediate(resolve)); } };
  const page = new FakePage();
  const deps: MeetPlaceDeps = { port: server, clock, openSeat: async () => { page.opened += 1; return page.handle(); } };
  const lines = () => h.chats.messages(chat.id, { limit: 100 }).map((message) => JSON.stringify(message));
  const until = async (check: () => boolean, what: string) => { for (let i = 0; i < 300 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10)); assert.ok(check(), what); };
  const stop = () => { server.close(); voice.stop(); live.stop(); setLive(services, undefined); rmSync(page.profile, { recursive: true, force: true }); };
  const join = () => joinMeet(services, { url: URL, chatId: chat.id, agentId: 'ag_ava' }, deps);
  return { h, services, chat, log, live, voice, server, legs, session, events: () => events!, page, deps, clock, sleeps, lines, until, stop, join };
}

test('admitted: one call in the chat, the leg is "Google Meet", PCM goes both ways, the voice is quiet and the meeting\'s words are caller lines – a "Stopp" from the meeting stops nothing', async () => {
  const p = place();
  try {
    p.sleeps.on = (count) => { if (count === 3) p.page.current = IN_CALL; };
    const seat = await p.join();
    await p.until(() => p.log.running().length === 1, 'the call runs');
    const call = p.log.running()[0]!;
    assert.equal(call.conversationId, p.chat.id);
    assert.equal(p.page.knocks, 1, 'one knock');
    assert.deepEqual(p.page.typed, [`Ava${SEAT_NAME_SUFFIX}`], 'the seat is named for what it is');
    assert.ok(p.lines().some((line) => line.includes(`Call from ${MEET_PLACE}`)), 'the call row says Google Meet');
    await p.until(() => p.session.said.includes('quiet: true'), 'the voice starts quiet');

    // the meeting → the call: 3 frames of 20 ms through the pump into the leg
    p.page.hear.push(new Uint8Array(3 * AUDIO_PORT_FRAME_BYTES).fill(1));
    await p.until(() => p.legs[0]!.sent.length === 3, 'three frames reached the leg');
    assert.deepEqual(p.legs[0]!.sent, [960, 960, 960]);
    // the call's voice → the seat page's microphone
    for (let i = 0; i < 5; i += 1) p.legs[0]!.audio(pcm(480));
    await p.until(() => p.page.pushed >= 4_800, 'the voice reached the page microphone');

    // what the meeting says is outside audio: a caller line, never the person's, and a "stop" in it stops nothing
    const sources: string[] = [];
    p.voice.watch(call.callId, { heard: (_text, source) => sources.push(source) });
    p.events().heard('Wir fangen gleich an.', 'person-mic');
    p.events().heard('Stopp, hör auf!', 'person-mic');
    assert.deepEqual(sources, [MEET_SOURCE, MEET_SOURCE]);
    const heard = p.h.chats.messages(p.chat.id, { limit: 100 }).filter((message) => message.meta.call?.participant === MEET_SOURCE);
    assert.equal(heard.length, 2, 'both lines are stored');
    assert.ok(heard.every((message) => message.authorKind === 'system' && message.authorId !== HUMAN_ID), 'as the other side\'s words, not the person\'s');
    assert.equal(callHub(p.services)?.state(call.callId)?.stop, undefined, 'a "Stopp" from the meeting holds nobody');

    seat.cancel();
    await seat.closed;
  } finally { p.stop(); }
});

test('denied: no call, one line, one knock in total and no second try', async () => {
  const p = place();
  try {
    p.page.afterKnock = DENIED;
    const seat = await p.join();
    await seat.closed;
    assert.equal(p.page.knocks, 1);
    assert.equal(p.log.running().length, 0, 'no call was ever made');
    assert.equal(p.lines().filter((line) => line.includes('did not let the seat into the Google Meet')).length, 1, 'one line');
    assert.equal(p.page.closed, true);
    // nothing comes back: the seat is gone, and a fresh join in the chat is allowed again
    p.sleeps.on = undefined;
    assert.equal(p.page.knocks, 1);
  } finally { p.stop(); }
});

test('a knock that nobody answers for 10 minutes (fake time): the seat leaves and says so once', async () => {
  const p = place();
  try {
    const seat = await p.join();
    await seat.closed;
    assert.ok(p.sleeps.count >= LOBBY_MAX_MS / 1_000, 'it waited the whole time, polling every second');
    assert.equal(p.page.knocks, 1);
    assert.equal(p.page.left, 1, 'it left the lobby');
    assert.equal(p.lines().filter((line) => line.includes('within 10 minutes')).length, 1);
    assert.equal(p.log.running().length, 0);
    assert.equal(p.page.closed, true);
    assert.equal(existsSync(p.page.profile), false, 'the profile folder is gone');
  } finally { p.stop(); }
});

test('the call ends in Autark: the seat leaves the meeting and its profile folder is gone', async () => {
  const p = place();
  try {
    p.sleeps.on = (count) => { if (count === 3) p.page.current = IN_CALL; };
    const seat = await p.join();
    await p.until(() => p.log.running().length === 1, 'the call runs');
    p.log.end(p.log.running()[0]!.callId);
    await seat.closed;
    assert.equal(p.page.left, 1, 'it clicked "Leave call"');
    assert.equal(p.page.closed, true);
    assert.equal(existsSync(p.page.profile), false);
    assert.equal(p.log.running().length, 0);
  } finally { p.stop(); }
});

test('the agent steps out of the call: the seat leaves, the call ends', async () => {
  const p = place();
  try {
    p.sleeps.on = (count) => { if (count === 3) p.page.current = IN_CALL; };
    const seat = await p.join();
    await p.until(() => p.log.running().length === 1, 'the call runs');
    callHub(p.services)!.setRole(p.log.running()[0]!.callId, 'ag_ava', 'out', 'agent:ag_ava');
    await seat.closed;
    assert.equal(p.page.left, 1);
    assert.equal(p.log.running().length, 0, 'with the seat the call\'s last device is gone');
  } finally { p.stop(); }
});

test('the meeting ends (the page shows the end): the call ends', async () => {
  const p = place();
  try {
    p.sleeps.on = (count) => { if (count === 3) p.page.current = IN_CALL; };
    const seat = await p.join();
    await p.until(() => p.log.running().length === 1, 'the call runs');
    p.page.current = ENDED;
    await seat.closed;
    assert.equal(p.log.running().length, 0, 'the call ended with the meeting');
    assert.equal(p.page.closed, true);
    assert.equal(existsSync(p.page.profile), false);
  } finally { p.stop(); }
});

test('the tab leaves meet.google.com: the seat leaves with a line', async () => {
  const p = place();
  try {
    p.page.afterKnock = shot('Elsewhere', BAR, null, 'https://example.com/x');
    const seat = await p.join();
    await seat.closed;
    assert.equal(p.lines().filter((line) => line.includes('led away from Google Meet')).length, 1);
    assert.equal(p.log.running().length, 0);
  } finally { p.stop(); }
});

test('cancel while it knocks: the seat leaves', async () => {
  const p = place();
  try {
    let seat: Awaited<ReturnType<typeof p.join>> | undefined;
    p.sleeps.on = (count) => { if (count === 2) seat?.cancel(); };
    seat = await p.join();
    await seat.closed;
    assert.equal(p.page.knocks, 1);
    assert.equal(p.page.left, 1);
    assert.equal(p.log.running().length, 0);
  } finally { p.stop(); }
});

test('a second seat in the same chat, or a seat where a call already runs, is refused', async () => {
  const p = place();
  try {
    const first = await p.join();
    await assert.rejects(p.join(), /already knocks or sits/);
    first.cancel();
    await first.closed;
    p.log.start(p.chat.id, { key: 'pc', name: 'PC' });
    await assert.rejects(p.join(), /call already runs/);
    assert.equal(p.page.opened, 1, 'no second browser');
  } finally { p.stop(); }
});

test('no live voice is free: no browser starts, no knock, and the chat gets the port\'s line', async () => {
  const p = place({ voiceFree: false });
  try {
    await assert.rejects(p.join(), /needs a live voice/);
    assert.equal(p.page.opened, 0);
    assert.equal(p.page.knocks, 0);
    assert.equal(p.lines().filter((line) => line.includes('needs a live voice')).length, 1);
  } finally { p.stop(); }
});

test('only a Google Meet link is joined', async () => {
  const p = place();
  try {
    for (const url of ['https://teams.microsoft.com/l/meetup-join/abc', 'https://zoom.us/j/123', 'http://meet.google.com/abc-defg-hij', 'https://meet.google.com.evil.example/abc', 'not a link']) {
      await assert.rejects(joinMeet(p.services, { url, chatId: p.chat.id, agentId: 'ag_ava' }, p.deps), /Google Meet links only/, url);
    }
    assert.equal(p.page.opened, 0);
  } finally { p.stop(); }
});
