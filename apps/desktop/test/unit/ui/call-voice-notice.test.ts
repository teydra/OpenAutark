// Konrad 27.11.2026 (the call voice is machine-generated and says so):
// "AI voice (machine-generated)" stands for as long as a call shows – on the call card (ui/chat/call/CallCard.tsx, the same
// card in the Android app's page), in every ring notice (the PC's OS notice and the phones' push body: shared/model/call.ts
// ringBody; the window's status line: call-notices.ts) and in the Android app's own notices (CallNotice's header line,
// KeepAlive's "Call running" line – both CallVoiceNote.TEXT, the same words). The card has no DOM test here, so its markup
// and style are read from the sources: the line is rendered unconditionally and has its own row of the fixed-size card.
// Owns: these assertions only. Never: a DOM, a phone or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AI_VOICE_NOTICE, ringBody } from '../../../src/shared/model/call.ts';

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8');
const ANDROID = '../../../../android/app/src/main/java/com/teydralab/autark/android/';

test('the words, and a ring notice\'s body: the notice first (a long why is cut at its end), then why', () => {
  assert.equal(AI_VOICE_NOTICE, 'AI voice (machine-generated)');
  assert.equal(ringBody('Logo decision'), 'AI voice (machine-generated)\nLogo decision');
  assert.equal(ringBody(''), 'AI voice (machine-generated)');
});

test('call card: its foot line shows the notice whatever the call does, in its own row of the card', () => {
  const card = read('../../../src/ui/chat/call/CallCard.tsx');
  assert.match(card, /<p class="call-ai-voice">\{AI_VOICE_NOTICE\}<\/p>/, 'rendered as its own line, not behind a condition');
  const css = read('../../../src/ui/styles/call.css');
  const rule = /\.call-ai-voice \{[^}]*\}/.exec(css)?.[0] ?? '';
  assert.match(rule, /grid-column: 1 \/ -1/);
  assert.doesNotMatch(rule, /display: none|visibility: hidden|opacity: 0/);
  const cardRule = /\.call-card \{[^}]*\}/.exec(css)?.[0] ?? '';
  assert.match(cardRule, /grid-template-rows: 44px 36px 14px/, 'a third row for the line');
  assert.match(cardRule, /height: 132px/, '12 + 44 + 8 + 36 + 8 + 14 + 10: the line fits the fixed card');
});

test('Android: the incoming call notice and the "Call running" notice carry the same words', () => {
  const note = read(`${ANDROID}CallVoiceNote.java`);
  assert.ok(note.includes(`public static final String TEXT = "${AI_VOICE_NOTICE}";`), 'the same words as the page');
  assert.match(read(`${ANDROID}CallNotice.java`), /String voice = with == null \? CallVoiceNote\.TEXT : CallVoiceNote\.TEXT \+ " · " \+ with;[\s\S]*\.setSubText\(label \+ " · " \+ voice\)/, 'the ring notice: its header line ("AI call" first, then the notice, "who rings along" after it)');
  const alive = read(`${ANDROID}KeepAlive.java`);
  assert.match(alive, /if \(call && !people\) builder\.setContentText\(CallVoiceNote\.TEXT\)/, 'the call notice: its line while the call runs');
  // 29.12.2026: a call with a friend by My ID has no AI in it. Any other voice of the page, or a call of the phone's own, brings the line back.
  assert.match(alive, /boolean friendsAlone\(\) \{ return friendTalk && !ownVoice && !nativeCall; \}/, 'only between people it is left out');
  assert.match(alive, /people = friendsAlone\(\);/);
});
