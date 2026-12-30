// The live voice and the chosen videos (runtime/calls/live/voice-sight.ts, voice/video-line.ts): it counts as seeing only once it
// said the words in the picture, the log says who took each question, and API video needs an explicit choice.
// Owns: these assertions only. Never: a real voice, picture or connection.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CallLive, LiveEntry } from '../../../src/runtime/calls/live/hub.ts';
import { sightHeard, sightPassed, sightSaid, voiceVideo } from '../../../src/runtime/calls/live/voice-sight.ts';
import type { LiveVoiceEvents } from '../../../src/shared/model/call-live.ts';
import { createLiveCall, LiveSideband, type LiveFetch, type LiveRoute } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { withoutVideo } from '../../../src/runtime/calls/voice/video-line.ts';
import { fakeConnect } from './fake-socket.ts';

function call() {
  const lines: string[] = [];
  const entry = { state: { callId: 'c1', voice: { engine: 'codex-live', model: 'gpt-live-1.2' } } } as unknown as LiveEntry;
  const hub = { nowMs: () => 0, touch: () => undefined, services: () => ({ log: { info: (text: string) => { lines.push(text.replace('call video: ', '')); } } }) } as unknown as CallLive;
  return { entry, hub, lines, sees: () => entry.state.voiceVideo, ask: () => sightHeard(entry), says: (text: string, filler = false) => sightSaid(hub, entry, text, filler) };
}

test('the voice counts as seeing once it said the words in the picture, and until the videos end', () => {
  const c = call();
  voiceVideo(c.hub, c.entry, { videos: 1, check: 'copper zebra', width: 640, height: 400 });
  assert.equal(c.sees(), 'sent');
  c.ask();
  c.says('I see a zebra.');
  assert.equal(c.sees(), 'sent');
  c.ask();
  c.says('Copper, zebra. Your screen shows a table.');
  assert.equal(c.sees(), 'seen');
  voiceVideo(c.hub, c.entry, { videos: 2, check: 'velvet bridge' });
  assert.equal(c.sees(), 'sent');
  c.says('Copper zebra.');
  voiceVideo(c.hub, c.entry, { videos: 0, check: 'copper zebra' });
  assert.equal(c.sees(), 'sent');
  voiceVideo(c.hub, c.entry, { videos: 0, sent: { frames: 9, keyframes: 2, kB: 20, codec: 'video/H264' } });
  assert.equal(c.sees(), undefined);
  assert.deepEqual(c.lines, ['sent to the live voice', 'the live voice answered by itself', 'the live voice saw it itself', 'sent to the live voice', 'no longer sent to the live voice']);
});

test('each question gets one line: who took it; fillers and calls without video get none', () => {
  const c = call();
  c.ask();
  sightPassed(c.hub, c.entry);
  c.says('Hello.');
  assert.deepEqual(c.lines, []);
  voiceVideo(c.hub, c.entry, { videos: 1, check: 'copper zebra' });
  c.lines.length = 0;
  c.ask();
  c.says('One moment.', true);
  sightPassed(c.hub, c.entry);
  c.says('Your screen shows a table.');
  assert.deepEqual(c.lines, ['the live voice passed the question to the agent']);
});

test('another picture is passed on to the voice only for the videos it has now, and is no new proof', () => {
  const c = call();
  let words = 0;
  Object.assign(c.entry, { session: { inform: () => undefined, otherPicture: () => { words++; } } });
  voiceVideo(c.hub, c.entry, { videos: 1, check: 'copper zebra', changed: true });
  assert.equal(words, 0);
  voiceVideo(c.hub, c.entry, { videos: 1, check: 'copper zebra' });
  c.says('Copper zebra.');
  voiceVideo(c.hub, c.entry, { videos: 1, check: 'copper zebra', changed: true });
  assert.deepEqual([words, c.sees()], [1, 'seen']);
  voiceVideo(c.hub, c.entry, { videos: 1, check: 'velvet bridge', changed: true });
  assert.deepEqual([words, c.sees()], [1, 'seen']);
});

test('who turns the page while asking gets an answer about the new one: the voice is told at once, and only then', () => {
  const told = (dialect: LiveRoute['dialect']) => {
    const { connect, last } = fakeConnect();
    const events = new Proxy({}, { get: () => () => undefined }) as LiveVoiceEvents;
    const session = new LiveSideband({ route: { engine: dialect === 'codex' ? 'codex-live' : 'gpt-live', dialect, model: 'gpt-live-1.2', headers: {}, secrets: [] }, callId: 'rtc_1', events, connect, instructions: 'You are Ava.', later: () => ({ stop: () => undefined }) });
    const socket = last();
    socket.emit('open');
    const notes = () => socket.of('session.instructions.append').filter((one) => /picture has just changed/.test(String(one['content'])));
    const count = () => notes().length;
    const counts: number[] = [];
    session.otherPicture(); // nobody asks
    counts.push(count());
    socket.message({ type: 'session.input_transcript.delta', delta: 'Which word is on my' });
    session.otherPicture();
    counts.push(count());
    socket.message({ type: 'session.output_transcript.delta', delta: 'It says' });
    session.otherPicture(); // it answers already
    counts.push(count());
    session.close();
    return { counts, sent: notes()[0] };
  };
  const paid = told('public');
  assert.deepEqual(paid.counts, [0, 1, 1]);
  assert.equal(paid.sent?.['delegation_id'], null);
  assert.deepEqual(told('codex').counts, [0, 0, 0]);
});

const OFFER = ['v=0', 's=-', 'a=group:BUNDLE 0 1 2', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=mid:0', 'm=video 9 UDP/TLS/RTP/SAVPF 102', 'a=mid:1', 'a=sendonly', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'a=mid:2', ''].join('\r\n');
const PLAIN = ['v=0', 's=-', 'a=group:BUNDLE 0 2', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=mid:0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'a=mid:2', ''].join('\r\n');

test('an offer without its video line is the one from before there was one; its answer refuses that line in its place', () => {
  const plain = withoutVideo(OFFER)!;
  assert.equal(plain.offer, PLAIN);
  assert.equal(plain.answer(PLAIN), PLAIN.replace('m=application', 'm=video 0 UDP/TLS/RTP/SAVPF 0\r\nc=IN IP4 0.0.0.0\r\na=inactive\r\na=mid:1\r\nm=application'));
  assert.equal(withoutVideo(PLAIN), undefined);
});

/** Creates a call on a route that answers with these statuses in turn; what each request offered. */
async function create(dialect: LiveRoute['dialect'], ...statuses: (number | 'video')[]) {
  const offers: string[] = [];
  const fetch: LiveFetch = async (_, init) => {
    const body = JSON.parse(init.body!) as { sdp?: string; transport?: { sdp: string } };
    offers.push(body.sdp ?? body.transport!.sdp);
    const status = statuses.filter((one): one is number => typeof one === 'number')[offers.length - 1] ?? 201;
    return { status, headers: { get: () => null }, text: async () => JSON.stringify(status < 300 ? { id: 'rtc_1', sdp: PLAIN, session: { id: 's1' } } : { error: { message: 'no' } }) };
  };
  const route: LiveRoute = { engine: dialect === 'codex' ? 'codex-live' : 'gpt-live', dialect, model: 'gpt-live-1.2', headers: {}, secrets: [], apiVideo: statuses.includes('video') };
  const made = await createLiveCall(route, OFFER, {}, fetch).catch((error: Error) => error);
  return { offers, answer: 'answer' in made ? made.answer : undefined };
}

test('the paid route gets video only on request; ChatGPT\'s does, and opens without it when it refuses', async () => {
  assert.deepEqual((await create('public', 'video')).offers, [OFFER]);
  assert.deepEqual((await create('public', 'video', 415)).offers, [OFFER, PLAIN]);
  const paid = await create('public');
  assert.deepEqual(paid.offers, [PLAIN]);
  assert.match(paid.answer!, /m=video 0 /);
  assert.deepEqual((await create('codex')).offers, [OFFER]);
  const refused = await create('codex', 400);
  assert.deepEqual(refused.offers, [OFFER, PLAIN]);
  assert.match(refused.answer!, /m=video 0 /);
  assert.deepEqual((await create('codex', 401)).offers, [OFFER]); // the login, not the video
});
