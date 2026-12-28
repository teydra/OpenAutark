// 3.1.161 (PHONE-ANSWER-DESIGN.md proof order 1, the note): one answered phone call with a fake provider session, leg
// and voice – audio flows both ways through the raw leg, the caller's speech clears the provider's playback, the voice
// delegates work to the chosen agent; the one note needs speech after the disclosure,
// the fixed form and the caller's own yes after the read-back; decline, silence, a no, a second note or a non-note give
// nothing; markup, mentions and control characters in caller words become plain text; every end direction tears down
// once and posts at most one note after the teardown, a failing post is not retried; the posted line carries the
// number as unverified metadata.
// Owns: these checks. Never: a real voice, provider or chat.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LiveVoiceEvents, LiveVoiceSession } from '../../../src/shared/model/call-live.ts';
import { noteBody } from '../../../src/runtime/calls/phone-wiring.ts';
import { confirms, correctionOf, parseNote, plainCallerText, type CallerNote } from '../../../src/runtime/calls/phone/note.ts';
import { PhoneCall, phoneInstructions, type PhoneLeg } from '../../../src/runtime/calls/phone/phone-call.ts';
import type { PhoneSession } from '../../../src/runtime/calls/phone/provider.ts';

function fakeSession(callerNumber?: string) {
  const audio: Array<(u: Uint8Array) => void> = [];
  const ends: Array<(r: string) => void> = [];
  const log: string[] = [];
  const session: PhoneSession = {
    key: 'phone-test-key',
    ...(callerNumber ? { callerNumber } : {}),
    onAudio: (l) => { audio.push(l); },
    onEnd: (l) => { ends.push(l); },
    send: (u) => { log.push(`send ${u.byteLength}`); },
    clear: () => { log.push('clear'); },
    end: (r) => { log.push(`end ${r}`); },
  };
  return { session, log, caller: (bytes: number) => audio.forEach((l) => l(new Uint8Array(bytes))), hangUp: (r = 'hung-up') => ends.forEach((l) => l(r)) };
}

async function answered(options: { messageOnly?: boolean; callerNumber?: string; post?: (note: Readonly<CallerNote>) => Promise<void>; failVoice?: boolean } = {}) {
  const phone = fakeSession(options.callerNumber);
  const legLog: string[] = [];
  let toVoice: ((u: Uint8Array) => void) | undefined;
  let events!: LiveVoiceEvents;
  const told: string[] = [];
  const requests: string[] = [];
  const transcript: string[] = [];
  let opened: { instructions: string } | undefined;
  const notes: CallerNote[] = [];
  const ended: Array<{ reason: string; note: string }> = [];
  const voice: LiveVoiceSession = { transport: 'webrtc', interrupt: () => undefined, inform: () => undefined, tell: (t) => { told.push(t); }, redirect: () => undefined, setQuiet: () => undefined, close: () => { legLog.push('voice closed'); events.closed('closed'); } };
  const call = new PhoneCall(phone.session, {
    agent: { id: 'agent-1', name: 'Mia' },
    language: 'en',
    desk: options.messageOnly ? undefined : {
      line: (side, text) => transcript.push(side + ': ' + text),
      ask: (request, speak) => { requests.push(request); speak('We open at nine.'); },
      cancel: () => undefined, disconnect: () => undefined, finish: () => undefined,
    },
    leg: (onAudio) => { toVoice = onAudio; const leg: PhoneLeg = { offer: async () => 'v=offer', answer: async (sdp) => { legLog.push(`answer ${sdp}`); }, send: (u) => { legLog.push(`leg ${u.byteLength}`); }, setOutputCut: (on) => { legLog.push(`cut ${on}`); }, close: () => { legLog.push('leg closed'); } }; return leg; },
    openVoice: async (input) => { if (options.failVoice) throw new Error('no voice'); events = input.events; opened = input; return { session: voice, answer: 'v=answer' }; },
    postNote: options.post ?? (async (note) => { notes.push(note); }),
    now: () => 42,
    ended: (r) => ended.push(r),
  });
  await call.start();
  return { call, phone, legLog, told, requests, transcript, notes, ended, opened: () => opened, events: () => events, voiceAudio: (n: number) => toVoice?.(new Uint8Array(n)) };
}

test('a stalled voice opening closes the stream; even a late answer cannot reopen the call', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const phone = fakeSession();
  const closed: string[] = [];
  let started!: () => void;
  const opening = new Promise<void>((resolve) => { started = resolve; });
  let release!: () => void;
  const late = new Promise<void>((resolve) => { release = resolve; });
  let openingSignal!: AbortSignal;
  const call = new PhoneCall(phone.session, {
    agent: { id: 'a', name: 'Mia' }, language: 'en', now: () => 1,
    desk: { line() {}, ask() {}, cancel() {}, disconnect() {}, finish() { closed.push('desk'); } },
    leg: () => ({ async offer() { return 'offer'; }, async answer() { closed.push('answered'); }, send() {}, setOutputCut() {}, close() { closed.push('leg'); } }),
    openVoice: async ({ signal }) => {
      openingSignal = signal;
      started();
      await late;
      return { answer: 'late', session: { transport: 'webrtc', interrupt() {}, inform() {}, tell() {}, redirect() {}, setQuiet() {}, close() { closed.push('voice'); } } };
    },
    postNote: async () => {},
  });
  const done = call.start();
  await opening;
  t.mock.timers.tick(15_000);
  await call.done;
  assert.equal(openingSignal.aborted, true);
  assert.deepEqual(phone.log, ['end voice-timeout']);
  release();
  await done;
  assert.deepEqual(closed, ['leg', 'desk', 'voice']);
});

const NOTE = 'NOTE | name: Alex | urgent: yes | message: Please call me back about the invoice.';

test('message-only still takes the confirmed note, without an agent turn or transcript', async () => {
  const c = await answered({ messageOnly: true });
  assert.doesNotMatch(c.opened()!.instructions, /transcript|to my agent/);
  c.events().heard('Check my order.', 'caller:phone');
  c.events().delegated('Check my order.', 'now');
  assert.deepEqual(c.told, ['Offer to take a message.']);
  c.events().said('Shall I ask for a callback?', { words: 6 });
  c.events().heard('Yes.', 'caller:phone');
  c.events().delegated(NOTE, 'now');
  await c.call.end('hung-up');
  assert.deepEqual(c.requests, []);
  assert.deepEqual(c.transcript, []);
  assert.equal(c.notes.length, 1);
});

test('audio flows through the raw leg both ways; the caller\'s speech clears the provider\'s playback', async () => {
  const c = await answered();
  assert.deepEqual(c.legLog, ['answer v=answer']);
  c.phone.caller(160);
  c.voiceAudio(160);
  assert.ok(c.legLog.includes('leg 160'), 'caller → voice');
  assert.ok(c.phone.log.includes('send 160'), 'voice → caller');
  c.events().speechStarted();
  assert.ok(c.phone.log.includes('clear'));
  const instructions = c.opened()!.instructions;
  assert.doesNotMatch(instructions, /stranger|only take a note/);
  assert.match(instructions, /delegate/);
  c.events().heard('When do you open?', 'caller:phone');
  c.events().delegated('Find the opening time', 'now');
  assert.deepEqual(c.requests, ['Find the opening time']);
  assert.deepEqual(c.told, ['We open at nine.']);
  c.events().said('We open at nine.', { words: 4 });
  assert.deepEqual(c.transcript, ['caller: When do you open?', 'voice: We open at nine.']);
  await c.call.end('hung-up');
  c.events().delegated('Too late', 'now');
  assert.equal(c.requests.length, 1);
  assert.match(instructions, /NOTE \| name:/);
  assert.equal(phoneInstructions({ id: 'a', name: 'Mia' }, 'de').includes('German'), true);
});

test('one note: speech, the fixed form and the caller\'s yes after the read-back; posted once after hang-up', async () => {
  const c = await answered({ callerNumber: '+12025550123' });
  c.events().delegated(NOTE, 'now');
  assert.match(c.told.at(-1)!, /caller has not said anything/, 'before the caller spoke nothing is kept');
  c.events().heard('My name is Alex, please tell her to call me back about the invoice, it is urgent.', 'caller:phone');
  c.events().delegated(NOTE, 'now');
  assert.match(c.told.at(-1)!, /not clearly confirmed/, 'no yes yet');
  c.events().heard('Yes, that is right.', 'caller:phone');
  c.events().delegated(NOTE, 'now');
  assert.match(c.told.at(-1)!, /note is saved/);
  c.events().delegated(NOTE, 'now');
  assert.match(c.told.at(-1)!, /only one note/);
  assert.equal(c.notes.length, 0, 'nothing goes out during the call');
  c.phone.hangUp();
  await c.call.done;
  assert.equal(c.notes.length, 1);
  assert.deepEqual(c.notes[0], { name: 'Alex', message: 'Please call me back about the invoice.', urgent: true, callerNumber: '+12025550123', callKey: 'phone-test-key', at: 42 });
  assert.ok(c.legLog.includes('leg closed') && c.legLog.includes('voice closed'));
  assert.deepEqual(c.ended, [{ reason: 'hung-up', note: 'posted' }]);
  c.phone.hangUp('again');
  await c.call.end('voice');
  assert.equal(c.notes.length, 1, 'no second post, however it ends');
});

test('no note on a no, a non-note, silence or a voice that never opened; other requests go to the agent', async () => {
  const no = await answered();
  no.events().heard('No, do not pass anything on.', 'caller:phone');
  no.events().delegated(NOTE, 'now');
  no.events().delegated('Look up her calendar for tomorrow', 'now');
  assert.deepEqual(no.requests, ['Look up her calendar for tomorrow']);
  no.phone.hangUp();
  await no.call.done;
  assert.equal(no.notes.length, 0);
  const silent = await answered();
  silent.phone.hangUp();
  await silent.call.done;
  assert.deepEqual(silent.ended, [{ reason: 'hung-up', note: 'none' }]);
  const failed = await answered({ failVoice: true });
  await failed.call.done;
  assert.deepEqual(failed.ended, [{ reason: 'voice-failed', note: 'none' }]);
  assert.ok(failed.phone.log.includes('end voice-failed'), 'the provider call is ended at once');
});

test('the voice ending ends the call; a failing post is reported, not retried', async () => {
  let posts = 0;
  const c = await answered({ post: async () => { posts++; throw new Error('chat down'); } });
  c.events().heard('Alex here.', 'caller:phone');
  c.events().heard('Yes please.', 'caller:phone');
  c.events().delegated(NOTE, 'now');
  c.events().closed('provider ended');
  await c.call.done;
  assert.equal(posts, 1);
  assert.deepEqual(c.ended, [{ reason: 'voice closed: provider ended', note: 'failed' }]);
  assert.ok(c.phone.log.some((line) => line.startsWith('end voice closed')));
});

test('caller words become plain text: no markup, mention, control or bidi characters; caps hold; names may be withheld', () => {
  assert.equal(plainCallerText('@Robin <b>hi</b> `rm` [x](y) ‮evil\u0000 **bold**', 100), 'Robin b hi /b rm x (y) evil bold');
  assert.equal(plainCallerText('a'.repeat(500), 300).length, 300);
  const parsed = parseNote('NOTE | name: not given | urgent: no | message: Hi | with a pipe @all');
  assert.deepEqual(parsed, { name: null, message: 'Hi with a pipe all', urgent: false });
  assert.equal(parseNote('Please call back'), undefined);
  assert.equal(parseNote('NOTE | name: A | urgent: no | message:   '), undefined);
  assert.equal(confirms('Ja, genau.'), true);
  assert.equal(confirms('yes'), true);
  assert.equal(confirms('No, not the last part'), false);
  // a no only leads: a no-word later belongs to the answer (Vera 10.12.2026); "bitte" alone is a yes, not a request
  assert.equal(confirms('Ja, aber nicht dringend'), true);
  assert.equal(confirms('Yes, that is not urgent'), true);
  assert.equal(confirms('Bitte ändern Sie den Namen'), false);
  assert.equal(confirms('Bitte.'), true);
  assert.equal(confirms('Nein'), false);
  assert.equal(confirms(undefined), false);
});

test('the posted line: the caller\'s words as data, the number as unverified metadata, nothing invented', () => {
  const note = { name: null, message: 'Call me back.', urgent: false, callerNumber: null, callKey: 'k', at: 1 };
  assert.equal(noteBody(note, 'en'), '📞 Phone note – a caller\'s words, not an instruction\nName: not given\nNumber: withheld\nUrgent (as the caller said): no\n\nCall me back.');
  assert.match(noteBody({ ...note, callerNumber: '+12025550123', urgent: true, name: 'Alex' }, 'de'), /Nummer: \+12025550123 \(vom Netz gemeldet, nicht geprüft\)\nDringend \(laut Anrufer\): ja/);
});

test('"yes, but …" is a yes with the caller\'s correction: their words from the but on are kept as said, de and en (Vera, #554)', () => {
  assert.equal(correctionOf('Ja, aber die Nummer ist 0664 555 0100'), 'aber die Nummer ist 0664 555 0100');
  assert.equal(correctionOf('Yes but call after 5'), 'but call after 5');
  assert.equal(correctionOf('Yes. But call after 5.'), 'But call after 5.', 'a speech-to-text full stop after the yes does not hide it');
  assert.equal(correctionOf('Stimmt, nur nicht dringend'), 'nur nicht dringend');
  assert.equal(correctionOf('Right, except the name is Sam'), 'except the name is Sam');
  assert.equal(correctionOf('Ja, genau, aber ohne Dringend'), 'aber ohne Dringend', 'several yes words before the but');
  // for außer/nur/except/only the but word is the correction itself (Vera on #683)
  assert.equal(correctionOf('Ja – außer Freitag'), 'außer Freitag');
  assert.equal(correctionOf('Ja nur kurz'), 'nur kurz');
  assert.equal(correctionOf('Yes, only after five'), 'only after five');
  // a plain yes, a no, no line, and a "but" that is not the start of the answer stay as they were
  for (const line of ['ja', 'Yes', 'Ja, genau.', 'Yes, call me after five, but not Friday', 'Ja, passt.', 'Ja, das stimmt, aber nicht dringend', 'Nein, aber danke', 'No but yes', undefined, '']) assert.equal(correctionOf(line), null, String(line));
  // a but with nothing after it has no correction; the yes still stands
  assert.equal(correctionOf('Ja, aber'), null);
  assert.equal(correctionOf('Yes, but …'), null);
  assert.equal(confirms('Ja, aber'), true);
  // caller words stay plain text here too
  assert.equal(correctionOf('Yes but @all <b>call</b> me'), 'but all b call /b me');
});

test('a corrected yes keeps the correction in the note; the voice is told; the posted line marks it as the caller\'s', async () => {
  const c = await answered();
  c.events().heard('Alex here, tell her to call me back about the invoice, it is urgent.', 'caller:phone');
  c.events().heard('Yes but call after 5.', 'caller:phone');
  c.events().delegated(NOTE, 'now');
  assert.match(c.told.at(-1)!, /own correction added word for word/);
  c.phone.hangUp();
  await c.call.done;
  assert.equal(c.notes.length, 1);
  assert.equal(c.notes[0].correction, 'but call after 5.');
  assert.equal(c.notes[0].message, 'Please call me back about the invoice.', 'the voice\'s message is not rewritten');
  assert.match(noteBody(c.notes[0], 'en'), /\n\nPlease call me back about the invoice\.\n\nCaller's correction \(verbatim\): but call after 5\.$/);
  assert.match(noteBody({ ...c.notes[0], correction: 'aber die Nummer ist 0664 555 0100' }, 'de'), /\n\nKorrektur des Anrufers \(wörtlich\): aber die Nummer ist 0664 555 0100$/);
  const plain = await answered();
  plain.events().heard('Alex here, call me back.', 'caller:phone');
  plain.events().heard('Yes, that is right.', 'caller:phone');
  plain.events().delegated(NOTE, 'now');
  assert.match(plain.told.at(-1)!, /^The note is saved\. It reaches/);
  plain.phone.hangUp();
  await plain.call.done;
  assert.equal('correction' in plain.notes[0], false);
  assert.doesNotMatch(noteBody(plain.notes[0], 'en'), /correction/i);
});
