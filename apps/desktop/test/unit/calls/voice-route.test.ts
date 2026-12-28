// The plan to talk, the API to look (runtime/calls/voice/voice-route.ts): a video the voice looks at moves the call to the public
// API and its end brings it back; an API that refuses, takes no video, dies, has no credits or may not bill any more leaves the call
// on the plan, which says that it cannot see; without the person's choice for paid video nothing ever changes.
// Owns: these assertions only. Never: a real provider, or whether a voice really sees.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VOICE_RENEW } from '../../../src/shared/model/call-live.ts';
import { PAID_MAX_MS } from '../../../src/runtime/calls/voice/call-limits.ts';
import { offersVideo, takesVideo } from '../../../src/runtime/calls/voice/video-line.ts';
import { ASKS, ASK_MS, CANT_SEE, CALM_MS, HOME_TRIES, SIGHT_MS } from '../../../src/runtime/calls/voice/voice-route.ts';
import { DEVICE, KEY, plan, voices, type Looks } from './voices-fixture.ts';

type Voices = ReturnType<typeof voices>;
const OFFER = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=sendonly\r\n';
const CHOSEN = { engine: 'gpt-live', apiVideo: true };

/** A call with both logins; `more`: what the API does. */
const both = (voice: Record<string, unknown> = CHOSEN, more: Partial<Looks> = {}) => {
  const looks: Looks = { voice: { ...voice }, ...more };
  return { looks, v: voices([plan, KEY], [], undefined, looks) };
};
const asked = (v: Voices) => v.control.filter((event) => event.type === VOICE_RENEW).length;
const offer = (v: Voices, callId: string) => v.voice.connect(callId, DEVICE.key, OFFER, { renew: true });
const look = (v: Voices, callId: string, revision = 'look_1') => v.put(callId, { voiceFocus: { tile: 'screen_1', revision } } as never);
const away = (v: Voices, callId: string, revision = 'none_1') => v.put(callId, { voiceFocus: { revision }, voiceVideo: undefined } as never);
const tells = (v: Voices, at: number) => v.opened[at].session.said.filter((line) => line.startsWith('tell: '));
const alive = (v: Voices, at: number) => assert.ok(!v.opened[at].session.said.includes('close'), 'this voice speaks on');
const engines = (v: Voices) => v.opened.map((one) => one.engine);

/** A call that looks over the API already. */
async function looking(more: Partial<Looks> = {}) {
  const { v, looks } = both(CHOSEN, more);
  const callId = await v.start();
  look(v, callId);
  await offer(v, callId);
  v.put(callId, { voiceVideo: 'sent' } as never);
  assert.deepEqual(engines(v), ['codex-live', 'gpt-live']);
  return { v, looks, callId };
}

test('the call talks on the plan; a video the voice looks at moves it to the API, and the end of the look brings it back', async () => {
  const { v } = both();
  const callId = await v.start();
  assert.deepEqual(engines(v), ['codex-live'], 'no video: the plan');
  assert.equal(asked(v), 0);

  look(v, callId);
  assert.equal(asked(v), 1, 'the leg is asked for its offer');
  alive(v, 0);
  const answer = await offer(v, callId);
  assert.equal(answer.engine, 'gpt-live');
  assert.deepEqual(engines(v), ['codex-live', 'gpt-live']);
  assert.equal(v.opened[1].model, 'gpt-live-1.2');
  assert.ok(v.opened[0].session.said.includes('close'));
  assert.equal(v.routes.at(-1)?.engine, 'gpt-live', 'the screens name the voice that runs');
  assert.equal(v.routes.at(-1)?.paid, 'api');

  v.timers.advance(CALM_MS);
  away(v, callId);
  assert.equal(asked(v), 2, 'nobody speaks: at once');
  assert.equal((await offer(v, callId)).engine, 'codex-live');
  assert.deepEqual(engines(v), ['codex-live', 'gpt-live', 'codex-live']);
  assert.equal(v.routes.at(-1)?.engine, 'codex-live');
  assert.ok(v.opened[1].session.said.includes('close'), 'the paid session is closed');
  assert.deepEqual(tells(v, 2), [], 'nothing went wrong, nothing is said');
  assert.deepEqual(v.attached[0].closed, [], 'for the call it is one voice');

  for (let ms = 0; ms < PAID_MAX_MS * 2; ms += 60_000) { v.opened[2].events.heard('Go on.', 'person-mic'); v.opened[2].events.answerStarted(); v.opened[2].events.answerDone(); v.timers.advance(60_000); }
  alive(v, 2); // no paid end stands over the plan's voice
  v.voice.stop();
});

test('without the choice for paid video, or without the key, nothing changes', async () => {
  for (const [voice, accounts] of [
    [{ engine: 'codex-live' }, [plan, KEY]], [{ engine: 'codex-live', apiVideo: true }, [plan, KEY]], [{}, [plan, KEY]], [CHOSEN, [plan]],
  ] as const) {
    const v = voices([...accounts], [], undefined, { voice: { ...voice } });
    const callId = await v.start();
    const before = engines(v);
    look(v, callId);
    v.timers.advance(ASK_MS * ASKS * 2);
    away(v, callId);
    v.timers.advance(CALM_MS * 2);
    assert.equal(asked(v), 0, JSON.stringify(voice));
    assert.deepEqual(engines(v), before);
    v.voice.stop();
  }
});

test('the API voice picked without video stays on the API for the whole call, as before', async () => {
  const { v } = both({ engine: 'gpt-live' });
  const callId = await v.start();
  look(v, callId);
  away(v, callId);
  v.timers.advance(CALM_MS * 2);
  assert.deepEqual(engines(v), ['gpt-live']);
  assert.equal(asked(v), 0);
  v.voice.stop();
});

test('the API refuses or takes no video: the plan speaks on and says it cannot see; the same look is not tried again, the next one is', async () => {
  for (const more of [{ refuses: 'insufficient_quota' }, { blind: true }]) {
    const { v, looks } = both(CHOSEN, more);
    const callId = await v.start();
    look(v, callId);
    await assert.rejects(offer(v, callId));
    alive(v, 0);
    assert.deepEqual(tells(v, 0), [`tell: ${CANT_SEE}`]);
    if (more.blind) assert.ok(v.opened[1].session.said.includes('close'), 'a session that sees nothing is not paid for');
    assert.deepEqual(v.routes, [], 'the screens never named the API');
    v.opened[0].events.answerStarted();
    look(v, callId);
    v.timers.advance(ASK_MS * ASKS * 2);
    assert.equal(asked(v), 1);

    Object.assign(looks, { refuses: undefined, blind: undefined });
    look(v, callId, 'look_2');
    assert.equal(asked(v), 2);
    assert.equal((await offer(v, callId)).engine, 'gpt-live');
    v.voice.stop();
  }
});

test('the API session dies, or says that the credits are gone, in the middle of a look: the plan takes over and says it cannot see', async () => {
  for (const how of ['closed', 'quota'] as const) {
    const { v, callId } = await looking();
    if (how === 'closed') v.opened[1].events.closed('the connection was lost'); else v.opened[1].events.error('You exceeded your current quota (insufficient_quota)');
    assert.deepEqual(v.attached[0].closed, [], 'the call keeps its voice');
    assert.equal(asked(v), 2, 'at once, without a wait for a pause');
    assert.equal((await offer(v, callId)).engine, 'codex-live', how);
    assert.deepEqual(tells(v, 2), [`tell: ${CANT_SEE}`]);
    v.opened[2].events.answerStarted(); // it says so
    v.timers.advance(ASK_MS * ASKS);
    assert.equal(asked(v), 2, 'this look is not tried again');
    alive(v, 2);
    v.voice.stop();
  }
});

test('paid video is switched off during a look: back to the plan', async () => {
  const { v, looks, callId } = await looking();
  (v.h.services as unknown as { settings: { get: () => unknown } }).settings.get = () => ({ profile: { name: 'Stan' }, voice: { realtime: 'auto', ...looks.voice, apiVideo: false }, routing: { allowPaidFallback: true } });
  v.h.bus.emit('settings.updated' as never, {} as never);
  assert.equal(asked(v), 2);
  assert.equal((await offer(v, callId)).engine, 'codex-live');
  assert.deepEqual(tells(v, 2), [`tell: ${CANT_SEE}`]);
  assert.deepEqual(v.attached[0].closed, []);
  v.voice.stop();
});

test('the paid hour of a call ends its look, not the call, and a later look in it opens nothing paid', async () => {
  const { v, callId } = await looking();
  for (let spent = 0; spent < PAID_MAX_MS && asked(v) < 2; spent += 60_000) { v.opened[1].events.heard('Go on.', 'person-mic'); v.opened[1].events.answerStarted(); v.opened[1].events.answerDone(); v.timers.advance(60_000); }
  assert.equal(asked(v), 2);
  assert.equal((await offer(v, callId)).engine, 'codex-live');
  assert.ok(v.log.running().some((one) => one.callId === callId), 'the call runs on');
  v.opened[2].events.answerStarted();
  look(v, callId, 'look_2');
  assert.equal(asked(v), 2);
  assert.equal(tells(v, 2).filter((line) => line.includes(CANT_SEE)).length, 2, 'it says so for each look');
  v.voice.stop();
});

test('what the voice is told while it changes reaches the new one once, with its first picture', async () => {
  const { v } = both();
  const callId = await v.start();
  look(v, callId);
  v.attached[0].session.tell('The screen of the PC is shared now.');
  assert.deepEqual(tells(v, 0), [], 'the voice that cannot see is not asked');
  await offer(v, callId);
  v.attached[0].session.tell('What do you see?');
  assert.deepEqual(tells(v, 1), []);
  v.put(callId, { voiceVideo: 'sent' } as never);
  assert.deepEqual(tells(v, 1), ['tell: The screen of the PC is shared now.\nWhat do you see?']);
  v.timers.advance(SIGHT_MS);
  assert.equal(tells(v, 1).length, 1);
  v.voice.stop();
});

test('no picture comes: what waited is told all the same', async () => {
  const { v } = both();
  const callId = await v.start();
  look(v, callId);
  v.attached[0].session.tell('Look at this.');
  await offer(v, callId);
  v.timers.advance(SIGHT_MS);
  assert.deepEqual(tells(v, 1), ['tell: Look at this.']);
  v.voice.stop();
});

test('a look that ends before the offer comes: the plan voice stays, nothing paid opens', async () => {
  const { v } = both();
  const callId = await v.start();
  look(v, callId);
  v.attached[0].session.tell('Look at this.');
  away(v, callId);
  assert.deepEqual(tells(v, 0), ['tell: Look at this.']);
  v.opened[0].events.answerStarted();
  await assert.rejects(offer(v, callId));
  assert.deepEqual(engines(v), ['codex-live']);
  alive(v, 0);
  v.voice.stop();
});

test('a device that never offers: the plan voice says it cannot see', async () => {
  const { v } = both();
  const callId = await v.start();
  look(v, callId);
  v.timers.advance(ASK_MS * (ASKS + 1));
  assert.equal(asked(v), ASKS);
  assert.deepEqual(tells(v, 0), [`tell: ${CANT_SEE}`]);
  v.voice.stop();
});

test('the way back waits while somebody speaks, but not for ever', async () => {
  const { v, callId } = await looking();
  v.timers.advance(CALM_MS);
  v.opened[1].events.speechStarted();
  v.opened[1].events.heardPartial('And then', 'person-mic');
  away(v, callId);
  assert.equal(asked(v), 1, 'not into their sentence');
  v.timers.advance(CALM_MS + 1_000);
  assert.equal(asked(v), 2);
  v.voice.stop();
});

test('the API is gone and the plan does not come back either: after some tries the voice ends as any lost one', async () => {
  const { v } = await looking();
  v.opened[1].events.closed('the connection was lost');
  v.timers.advance((ASK_MS * (ASKS + 1) + 5_000) * HOME_TRIES);
  assert.equal(v.attached[0].closed.length, 1);
  v.voice.stop();
});

test('a call that ends lets go of the hub and of every timer', async () => {
  const { v, callId } = await looking();
  v.log.end(callId);
  v.voice.stop();
  assert.equal(v.listeners.size, 0);
});

test('video lines: what a leg offers and what a provider takes', () => {
  assert.equal(offersVideo(OFFER), true);
  assert.equal(offersVideo(OFFER.replace('a=sendonly', 'a=inactive')), false);
  assert.equal(offersVideo('v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'), false);
  assert.equal(takesVideo('v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=recvonly\r\n'), true);
  assert.equal(takesVideo('v=0\r\nm=video 0 UDP/TLS/RTP/SAVPF 96\r\na=recvonly\r\n'), false);
  assert.equal(takesVideo('v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=inactive\r\n'), false);
});
