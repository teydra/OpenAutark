// Owner 19.11.2026 ("wenn ich transkribiere anfange und dann zu einer anderen App switche, dass dann das Transkribieren
// weitergeht"): the page's "voice live" (ui/boot/voice-live.ts) – live while a dictation take, a conversation or a
// realtime call holds the microphone; the bubble's call is the realtime chat, else the listening one; both are reported
// on change only; the Android app hears {t:'voice.live', on, kind, connected, starting, held} on change, when a port arrives and when the page
// shows again; a new call is never connected by the last call's phase. Every Dictation reports its take in `dictationLive` (ui/lib/dictation.ts). A phone page ends its talk when hidden
// only without the Android app's port (pwa-conversation.ts hideEndsTalk). A recording counts itself (recorder.ts
// recordingLive, whatever its live words do) and the app's End stops it like Stop – the take is kept.
// Owns: these assertions only. Never: a real microphone, window or app.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import { callChat, callConnected, follow, isVoiceLive, liveMessage, reportToApp, voiceKind, voiceSignals, type TalkingChat } from '../../../src/ui/boot/voice-live.ts';
import { Dictation, dictationLive, type DictationDeps } from '../../../src/ui/lib/dictation.ts';
import { hideEndsTalk } from '../../../src/ui/chat/composer/pwa-conversation.ts';
import { endUnsaved, recordTake, recordingLive, stopRecordings, type RecorderLike } from '../../../src/ui/blocks/ui/recorder.ts';

test('live: any take, conversation or realtime call; the kind says call before dictation', () => {
  const none = { dictation: false, chats: [], realtime: null };
  assert.equal(isVoiceLive(none), false);
  assert.equal(voiceKind(none), null);
  assert.equal(isVoiceLive({ ...none, dictation: true }), true);
  assert.equal(voiceKind({ ...none, dictation: true }), 'dictation');
  assert.equal(voiceKind({ ...none, chats: [{ conversationId: 'a' }] }), 'call');
  assert.equal(voiceKind({ dictation: true, chats: [], realtime: 'b' }), 'call');
});

test('the bubble\'s call: the realtime chat, else the listening conversation, else the first', () => {
  const chats: TalkingChat[] = [{ conversationId: 'a' }, { conversationId: 'b', listening: true }];
  assert.equal(callChat({ dictation: false, chats, realtime: null }), 'b');
  assert.equal(callChat({ dictation: false, chats: [{ conversationId: 'a' }], realtime: null }), 'a');
  assert.equal(callChat({ dictation: false, chats, realtime: 'r' }), 'r');
  assert.equal(callChat({ dictation: true, chats: [], realtime: null }), null, 'a dictation is no call');
});

test('reports go out on change only: the same call in a new chat list or a title lookup is no new report', () => {
  const dictation = signal(false);
  const chats = signal<readonly TalkingChat[]>([]);
  const realtime = signal<string | null>(null);
  const titles = signal(new Map([['a', 'Konrad']]));
  const voice = voiceSignals({ dictation, chats, realtime, title: (id) => titles.value.get(id) ?? 'Call' });
  const live: boolean[] = [];
  const calls: string[] = [];
  follow(voice.live, (on) => live.push(on));
  follow(voice.call, (call) => calls.push(call));
  chats.value = [{ conversationId: 'a', listening: true }];
  chats.value = [{ conversationId: 'a', listening: true }]; // a new list, the same call
  titles.value = new Map([['a', 'Konrad']]);
  dictation.value = true; // still live
  chats.value = [];
  dictation.value = false;
  assert.deepEqual(live, [false, true, false]);
  assert.deepEqual(calls, ['null', '{"conversationId":"a","title":"Konrad"}', 'null']);
});

test('the Android app hears voice.live with its kind on change, at a new port and when the page shows again', () => {
  const kind = signal<'call' | 'dictation' | null>(null);
  const sent: unknown[] = [];
  const ports: Array<() => void> = [];
  const shows: Array<() => void> = [];
  let port = false;
  const stop = reportToApp(kind, {
    send: (msg) => { if (!port) return false; sent.push(msg); return true; },
    onPort: (fn) => { ports.push(fn); return () => undefined; },
    onVisible: (fn) => { shows.push(fn); return () => undefined; },
  });
  kind.value = 'dictation'; // no port yet: nothing reaches the app
  assert.deepEqual(sent, []);
  port = true;
  ports[0]!();
  kind.value = 'call';
  kind.value = null;
  shows[0]!();
  assert.deepEqual(sent, [liveMessage('dictation'), liveMessage('call'), liveMessage(null), liveMessage(null)]);
  assert.deepEqual(liveMessage('call'), { t: 'voice.live', on: true, kind: 'call' });
  assert.deepEqual(liveMessage(null), { t: 'voice.live', on: false });
  stop();
  kind.value = 'call';
  assert.equal(sent.length, 4, 'stopped');
});

test('a call is connected once its voice is up: the app hears that too, a dictation never', () => {
  assert.equal(callConnected({ dictation: false, chats: [], realtime: 'a' }, 'connecting'), false);
  assert.equal(callConnected({ dictation: false, chats: [], realtime: 'a' }), true);
  assert.equal(callConnected({ dictation: false, chats: [{ conversationId: 'a' }], realtime: null }), true);
  assert.equal(callConnected({ dictation: true, chats: [], realtime: null }), false);
  const talks = (...phases: string[]) => callConnected({ dictation: false, chats: phases.map((phase, i) => ({ conversationId: `c${i}`, phase })), realtime: null });
  assert.equal(talks('starting'), false, '7.1.13: the PC has not answered the start yet, the app stays in front');
  assert.equal(talks('listening'), true);
  assert.equal(talks('starting', 'speaking'), true, 'a second chat starts beside the one that runs');
  const chats = signal<readonly TalkingChat[]>([]);
  const realtime = signal<string | null>(null);
  const phase = signal<'connecting' | 'listening' | 'speaking'>('listening'); // left by the call before
  const voice = voiceSignals({ dictation: signal(false), chats, realtime, phase, title: () => 'Call' });
  const sent: unknown[] = [];
  const stop = reportToApp(voice.kind, { send: (msg) => { sent.push(msg); return true; }, onPort: () => () => undefined }, voice.connected);
  phase.value = 'connecting';
  realtime.value = 'a';
  phase.value = 'listening';
  phase.value = 'speaking'; // still connected: no new message
  realtime.value = null;
  assert.deepEqual(sent, [
    { t: 'voice.live', on: true, kind: 'call' },
    { t: 'voice.live', on: true, kind: 'call', connected: true },
    { t: 'voice.live', on: false },
  ]);
  stop();
});

test('7.1.13: a call that starts is a call for the app before any voice, not connected; the desktop window and the bubble wait for the voice', () => {
  const starting = signal<string | null>(null);
  const dictation = signal(false);
  const voice = voiceSignals({ dictation, chats: signal<readonly TalkingChat[]>([]), realtime: signal<string | null>(null), phase: signal('listening' as const), starting, title: () => 'Call' });
  const now = () => [voice.kind.value, voice.connected.value, voice.held.value, voice.live.value, voice.call.value];
  assert.deepEqual(now(), [null, false, null, false, 'null']);
  starting.value = 'a';
  assert.deepEqual(now(), ['call', false, null, false, 'null']);
  dictation.value = true;
  assert.equal(voice.kind.value, 'call', 'before a dictation');
  starting.value = null;
  assert.equal(voice.kind.value, 'dictation');
});

test('7.1.13: a call without a voice yet is told as starting, until its voice opens or the start failed: the phone keeps its sound that long', () => {
  const starting = signal<string | null>(null);
  const dictation = signal(false);
  const chats = signal<readonly TalkingChat[]>([]);
  const realtime = signal<string | null>(null);
  const phase = signal<'connecting' | 'listening' | 'speaking'>('connecting');
  const voice = voiceSignals({ dictation, chats, realtime, phase, starting, title: () => 'Call' });
  let sent: unknown[] = [];
  const told = () => { const now = sent; sent = []; return now; };
  const again: Array<() => void> = [];
  const stop = reportToApp(voice.kind, { send: (msg) => { sent.push(msg); return true; }, onPort: (fn) => { again.push(fn); return () => undefined; } }, voice.connected, voice.held, voice.starting);
  const call = { t: 'voice.live', on: true, kind: 'call' };
  starting.value = 'a';
  again[0]!(); // a new port during the start hears the same
  assert.deepEqual(told(), [{ ...call, starting: true }, { ...call, starting: true }]);
  realtime.value = 'a'; // its voice opens, the start is not over yet
  assert.deepEqual(told(), [{ ...call, held: 'a' }], 'one message, without the word');
  phase.value = 'listening';
  starting.value = null;
  assert.deepEqual(told(), [{ ...call, connected: true, held: 'a' }], 'the end of the start is no news');
  starting.value = 'b'; // another chat's call, asked for while this voice still runs
  assert.deepEqual(told(), []);
  realtime.value = null;
  assert.deepEqual(told(), [{ ...call, starting: true }], 'this voice went, the other one is not there yet');
  starting.value = null;
  assert.deepEqual(told(), [liveMessage(null)], 'a start that failed: off');
  dictation.value = true;
  starting.value = 'c';
  chats.value = [{ conversationId: 'c' }]; // a voice conversation is a voice too
  assert.deepEqual(told(), [liveMessage('dictation'), { ...call, starting: true }, { ...call, connected: true }]);
  chats.value = [];
  starting.value = 'd';
  assert.deepEqual(told(), [call, { ...call, starting: true }], 'another chat starts: another call, its voice is still to come');
  chats.value = [{ conversationId: 'd', phase: 'starting' }]; // it holds the microphone, the PC has not answered yet
  assert.deepEqual(told(), [call], 'only the word goes: told all the same');
  assert.deepEqual(liveMessage('dictation', false, null, true), liveMessage('dictation'), 'only a call starts');
  stop();
});

test('7.1.19: the live voice fails in its own start and the voice conversation takes over: one call for the phone, it keeps its sound and the earpiece', () => {
  const starting = signal<string | null>(null);
  const chats = signal<readonly TalkingChat[]>([]);
  const realtime = signal<string | null>(null);
  const phase = signal<'connecting' | 'listening' | 'speaking'>('connecting');
  const voice = voiceSignals({ dictation: signal(false), chats, realtime, phase, starting, title: () => 'Call' });
  let sent: unknown[] = [];
  const told = () => { const now = sent; sent = []; return now; };
  const stop = reportToApp(voice.kind, { send: (msg) => { sent.push(msg); return true; }, onPort: () => () => undefined }, voice.connected, voice.held, voice.starting);
  const call = { t: 'voice.live', on: true, kind: 'call' };
  starting.value = 'a';
  realtime.value = 'a';
  assert.deepEqual(told(), [{ ...call, starting: true }, { ...call, held: 'a' }]);
  realtime.value = null; // it failed, the start goes on
  assert.deepEqual(told(), [call], 'never "starting" again: at that word the phone gives its sound back');
  chats.value = [{ conversationId: 'a', phase: 'starting' }];
  chats.value = [{ conversationId: 'a', phase: 'listening' }];
  starting.value = null;
  assert.deepEqual(told(), [{ ...call, connected: true }]);
  chats.value = [];
  assert.deepEqual(told(), [liveMessage(null)]);
  starting.value = 'a'; // the same chat is called again: a new call
  assert.deepEqual(told(), [{ ...call, starting: true }]);
  realtime.value = 'a';
  realtime.value = null;
  starting.value = 'b'; // gives way to another chat's call before that one has a voice
  assert.deepEqual(told().at(-1), { ...call, starting: true });
  stop();
});

test('7.1.7: the app hears which chat holds the live voice (one PC has its session); a voice conversation, spoken through the chat, names none', () => {
  const chats = signal<readonly TalkingChat[]>([{ conversationId: 'c' }]);
  const realtime = signal<string | null>(null);
  const voice = voiceSignals({ dictation: signal(false), chats, realtime, phase: signal('listening' as const), title: () => 'Call' });
  const sent: unknown[] = [];
  const again: Array<() => void> = [];
  const stop = reportToApp(voice.kind, { send: (msg) => { sent.push(msg); return true; }, onPort: (fn) => { again.push(fn); return () => undefined; } }, voice.connected, voice.held);
  const talk = { t: 'voice.live', on: true, kind: 'call', connected: true };
  again[0]!();
  realtime.value = 'a'; // the same kind, connected all along: told all the same
  again[0]!();
  realtime.value = 'b'; // a call in another chat right after it
  realtime.value = null;
  chats.value = [];
  assert.deepEqual(sent, [talk, { ...talk, held: 'a' }, { ...talk, held: 'a' }, { ...talk, held: 'b' }, talk, { t: 'voice.live', on: false }]);
  stop();
});

test('every Dictation reports its take in dictationLive: start, finish, cancel, and two at once', async () => {
  const deps: DictationDeps = {
    problem: () => undefined,
    openMicrophone: async () => ({ stream: {} as MediaStream, close: () => undefined }),
    upload: async () => { throw new Error('unused'); },
    transcribe: async () => ({ text: '' }) as never,
    now: () => 0,
  };
  const one = new Dictation(deps);
  const two = new Dictation(deps);
  assert.equal(dictationLive.value, false);
  await one.start();
  assert.equal(dictationLive.value, true);
  await two.start();
  await one.finish();
  assert.equal(dictationLive.value, true, 'the second take still holds the microphone');
  two.cancel();
  assert.equal(dictationLive.value, false);
  const failing = new Dictation({ ...deps, openMicrophone: async () => { throw new Error('denied'); } });
  await assert.rejects(failing.start());
  assert.equal(dictationLive.value, false, 'a start that never got the microphone is not live');
});

test('a hidden phone page ends its talk only without the Android app; the desktop window never', () => {
  assert.equal(hideEndsTalk('pwa', false), true, 'a browser cannot record hidden');
  assert.equal(hideEndsTalk('pwa', true), false, 'the Android app keeps talking');
  assert.equal(hideEndsTalk('desktop', false), false);
});

test('a recording is live while it records; the app\'s End stops it like Stop (its take is kept); a discarded one is not live', () => {
  const fake = (): RecorderLike & { stops: number } => {
    const recorder = { state: 'recording', mimeType: 'audio/webm', ondataavailable: null, onstop: null, onstart: null, stops: 0,
      stop() { recorder.stops += 1; recorder.state = 'inactive'; recorder.onstop?.(new Event('stop')); } } as RecorderLike & { stops: number; state: string };
    return recorder;
  };
  const kept: number[] = [];
  const one = fake();
  void recordTake(one, { type: 'audio/webm', onEnd: (_blob, _mime, seconds) => { kept.push(seconds); } });
  assert.equal(recordingLive.value, true);
  stopRecordings();
  assert.equal(one.stops, 1);
  assert.equal(kept.length, 1, 'the take went the way of Stop');
  assert.equal(recordingLive.value, false);
  const two = fake();
  void recordTake(two, { type: 'audio/webm', onEnd: () => { kept.push(-1); } });
  endUnsaved(two);
  assert.equal(recordingLive.value, false);
  assert.equal(kept.length, 1, 'a discarded take is not kept');
});
