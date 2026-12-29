// The live voice's guards (package V): a test script is no call reason (voice-text.ts isVoiceScript, 5A12), the same voice
// line stands once per chat while recent (voice-failures.ts repeatsRecent, 5A13), the voice knows the date, time and zone
// (realtime/setup.ts voiceNowLine, 8-1.16) and keeps the call's purpose and answers every question (voice-context.ts VOICE_RULES, 7-1.1/7-3.4/7-1.6).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isVoiceScript } from '../../../src/runtime/calls/voice-text.ts';
import { REPEAT_MS, repeatsRecent } from '../../../src/runtime/calls/voice/voice-failures.ts';
import { HEARD_RULE, PRODUCT_WORDS, realtimeInstructions, realtimeVocabulary, voiceNowLine } from '../../../src/runtime/calls/realtime/setup.ts';
import { VOICE_RULES } from '../../../src/runtime/calls/live/voice-context.ts';
import { callsChat, personMayJoin } from '../../../src/runtime/calls/live/calls-chat.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent, harness } from '../chat/harness.ts';

test('7-6.10: a Company-ID person comes into a room call and becomes a member; a group they are not in, the Calls chat and a 1:1 do not let them in', () => {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES ('per_anton0001', 'Anton', 'active', 0, 0)`);
  const isIn = (id: string) => h.chats.members(id).some((m) => m.memberId === 'per_anton0001' && m.leftAt === undefined);
  const room = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo', settings: { room: true } });
  assert.equal(personMayJoin(h.services, room.id, 'per_anton0001'), undefined);
  assert.equal(isIn(room.id), true, 'the room adds him');
  assert.equal(personMayJoin(h.services, room.id, 'per_anton0001'), undefined, 'once a member, again yes');
  const group = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo' });
  assert.match(personMayJoin(h.services, group.id, 'per_anton0001') ?? '', /not a member of this group/);
  assert.equal(isIn(group.id), false);
  const calls = callsChat(h.services, 'ag_cleo');
  assert.ok(personMayJoin(h.services, calls, 'per_anton0001'), 'the standing Calls chat stays the owner\u2019s');
  assert.equal(personMayJoin(h.services, calls), undefined, 'the owner is in');
});

test('3.1.63: the voice understands every language, whatever it answers in, and asks again only once, in its own words', () => {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo' });
  const said = realtimeInstructions(h.services, 'ag_cleo', chat.id);
  assert.equal(said.split(HEARD_RULE).length, 2, 'the rule stands there once');
  assert.match(said, /in the language the person speaks, unless the notes about them ask for another/);
  assert.match(HEARD_RULE, /two mixed in one sentence/);
  assert.match(HEARD_RULE, /a sentence in any of them gets an answer to what it says/);
  assert.match(HEARD_RULE, /Noise, silence,.*talk between people in the room get no answer/);
  assert.match(HEARD_RULE, /never twice in a row, never a guess/, '7-8.1: words that make no sense are still not guessed at');
  // A sentence written out here is spoken word for word, in English, to a person who speaks German.
  const rules = [said, ...VOICE_RULES].join('\n');
  assert.doesNotMatch(rules, /didn.t understand/i);
  assert.ok(!VOICE_RULES.some((rule) => /garbled/.test(rule)), 'said in one place only');
});

test('7-1.5: the transcription hint names the learned words first, then the team\u2019s agents and the product\u2019s words', () => {
  const s = {
    settings: { get: () => ({ voice: { vocabulary: ['Teydra', 'FastConformer'] } }) },
    org: { list: () => [{ name: 'Hanna' }, { name: 'Cleo' }] },
  } as unknown as Parameters<typeof realtimeVocabulary>[0];
  const hint = realtimeVocabulary(s) ?? '';
  assert.equal(hint, ['FastConformer', 'Teydra', 'Cleo', 'Hanna', ...[...PRODUCT_WORDS].reverse()].join(', '));
  assert.match(hint, /Hashtags/, 'batch 7: "Heshtarks"');
  const none = realtimeVocabulary({ settings: { get: () => ({}) } } as unknown as Parameters<typeof realtimeVocabulary>[0]) ?? '';
  assert.match(none, /^Company Room, Quest, Hashtags, Autark$/, 'no agents, no learned words: the product words still hint');
});

test('5A12: scripts and ignore-me lines count as a script; a real reason, also a test the person asked for, does not', () => {
  for (const line of ['Say exactly these three sentences: I made the demo account.', 'Repeat after me: hello', 'read it word for word', 'Sag genau diese drei Sätze', 'Lies wörtlich vor: …', 'Wort für Wort bitte', 'Test – please ignore', 'Bitte ignorieren.'])
    assert.equal(isVoiceScript(line), true, line);
  for (const line of ['Logo decision', 'Test the lock-screen call', 'Kurzer Test vom Sperrbildschirm', 'Say hello to Gerd about the review', 'Die Rechnung ist genau richtig'])
    assert.equal(isVoiceScript(line), false, line);
});

test('5A13: the same voice line stands once while recent; an older or another line does not block it', () => {
  const now = 10 * REPEAT_MS;
  const line = 'ChatGPT Live didn\'t connect – no voice available; try again in a moment.';
  const status = (body: string, ago: number) => ({ kind: 'status', body, createdAt: now - ago });
  assert.equal(repeatsRecent([status(line, 60_000)], line, now), true);
  assert.equal(repeatsRecent([status(` ${line} `, 60_000)], line, now), true, 'trimmed');
  assert.equal(repeatsRecent([status(line, REPEAT_MS + 1)], line, now), false, 'older than 30 minutes');
  assert.equal(repeatsRecent([status('Gemini Live didn\'t connect.', 60_000)], line, now), false);
  assert.equal(repeatsRecent([{ kind: 'text', body: line, createdAt: now }], line, now), false, 'a chat line is no status line');
});

test('8-1.16: the voice is told the date, time and zone in the person\'s zone', () => {
  const at = Date.UTC(2026, 11, 20, 13, 5); // Sun 20 Dec 2026, 14:05 in Berlin
  const line = voiceNowLine({ settings: { get: () => ({ profile: { timezone: 'Europe/Berlin' } }) } as never, clock: { now: () => at } as never });
  assert.match(line, /^It is Sun 20 Dec 2026, 14:05 \(Europe\/Berlin\)/);
  const bad = voiceNowLine({ settings: { get: () => ({ profile: { timezone: 'Mars/Base' } }) } as never, clock: { now: () => at } as never });
  assert.match(bad, /^It is Sun 20 Dec 2026, \d\d:\d\d \(/, 'an unknown zone falls back to the PC\'s');
});

test('7-1.1/7-3.4/7-1.6: the rules keep the purpose, answer a test line in one sentence without tools and every question asked', () => {
  const rules = VOICE_RULES.join('\n');
  assert.match(rules, /what this call is for/);
  assert.match(rules, /kein Auftrag[\s\S]*one short sentence back – no tool, no hand_over/);
  assert.match(rules, /I answer every question they asked/);
});

test('2.1.197: a goodbye alone is no work for an agent, a request said with it is', () => {
  assert.ok(VOICE_RULES.some((rule) => /after a short goodbye/.test(rule) && /no tool and no hand_over/.test(rule)));
  assert.ok(VOICE_RULES.some((rule) => /clearly say goodbye to me/.test(rule) && /also ask for something, I hand that over first/.test(rule)));
});
