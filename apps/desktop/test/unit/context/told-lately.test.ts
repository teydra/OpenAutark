// "## Told the person lately" (context/told-lately.ts, 06.12.2026, owner: "dass praktisch mir zwei Leute selber in
// verschiedenen Chats schreiben"): what colleagues told a person in the last 30 minutes, across chats – also the ones I am
// not in – one line each, newest last; never a person's words, a quiet line or one of mine.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { MAX_LINES, WINDOW_MS, toldLatelySection } from '../../../src/runtime/context/told-lately.ts';
import { volatileSections } from '../../../src/runtime/context/prompt-volatile.ts';
import { agent, harness } from '../chat/harness.ts';

function office() {
  const h = harness();
  h.services.settings = { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' } }) } as never;
  for (const [id, name] of [['ag_lukas', 'Lukas'], ['ag_konrad', 'Konrad'], ['ag_paula', 'Paula']]) h.org.add(agent(id, name));
  const lukas = h.chats.create({ agentIds: ['ag_lukas'], createdBy: HUMAN_ID });
  const group = h.chats.create({ title: 'Leadership', agentIds: ['ag_lukas', 'ag_konrad', 'ag_paula'], createdBy: HUMAN_ID, lead: 'ag_lukas' });
  const agentsOnly = h.chats.create({ title: 'Ops', agentIds: ['ag_lukas', 'ag_konrad'], humans: false, createdBy: 'ag_lukas' });
  const say = (conversationId: string, authorId: string, body: string, extra: Record<string, unknown> = {}) =>
    h.chats.send({ conversationId, authorId, authorKind: authorId.startsWith('ag_') ? 'agent' : 'human', body, ...extra });
  return { ...h, lukas, group, agentsOnly, say };
}

test('colleagues\' lines to the person in the last 30 minutes, across chats, newest last – none of mine, no person\'s words, no quiet line', () => {
  const o = office();
  o.say(o.lukas.id, HUMAN_ID, 'Who is using my phone? It is private.');
  o.say(o.lukas.id, 'ag_lukas', 'It was Konrad\'s phone helper; it swiped to check the bubble setting.');
  o.clock.advance(60_000);
  o.say(o.group.id, 'ag_paula', 'Not me.');
  o.say(o.group.id, 'ag_paula', 'progress note', { silent: true });
  o.say(o.group.id, 'ag_konrad', 'My own line.');
  o.say(o.agentsOnly.id, 'ag_lukas', 'Between us agents only.');
  const section = toldLatelySection(o.services, 'ag_konrad');
  const lines = section.split('\n');
  assert.equal(lines[0], '## Told the person lately');
  assert.match(lines[1], /before I write about the same thing, I add only what is new/);
  assert.equal(lines.length, 4, section);
  assert.match(lines[2], /^- \d\d:\d\d Lukas in a 1:1 with Alex: "It was Konrad's phone helper; it swiped to check the bubble setting\."$/, 'a chat I am not in counts too');
  assert.match(lines[3], new RegExp(`^- \\d\\d:\\d\\d Paula in ${o.group.id} "Leadership": "Not me\\."$`));
  assert.doesNotMatch(section, /private|My own line|progress note|Between us/, 'no person\'s words, none of mine, no quiet line, no agents-only room');
});

test('older than 30 minutes drops out; at most the newest lines; nothing to say → no section', () => {
  const o = office();
  assert.equal(toldLatelySection(o.services, 'ag_konrad'), '');
  o.say(o.group.id, 'ag_lukas', 'old news');
  o.clock.advance(WINDOW_MS + 1);
  assert.equal(toldLatelySection(o.services, 'ag_konrad'), '', 'the window passed');
  for (let i = 0; i < MAX_LINES + 3; i++) { o.clock.advance(1_000); o.say(o.group.id, 'ag_paula', `update ${i}`); }
  const lines = toldLatelySection(o.services, 'ag_konrad').split('\n').slice(2);
  assert.equal(lines.length, MAX_LINES);
  assert.match(lines.at(-1)!, /"update 10"$/, 'newest last');
  assert.match(lines[0], /"update 3"$/);
});

test('the live part carries it as its own section after "## My chats"', () => {
  const o = office();
  o.say(o.group.id, 'ag_lukas', 'It was Konrad\'s helper.');
  const names = volatileSections({ ...o.services, modes: { get: () => undefined } } as never, { agent: o.org.get('ag_konrad')!, route: { modelId: 'fake:m', engine: 'fake', accountId: 'a', effort: 'medium', category: 'chat', reason: 't', by: 'rules', alternatives: [] } as never })
    .filter((section) => !section.failed).map((section) => section.name);
  assert.ok(names.includes('told'), names.join(','));
  if (names.includes('chats')) assert.equal(names.indexOf('told'), names.indexOf('chats') + 1);
});

test('one post to several chats is one line naming them all; the newest MAX_LINES are messages, not rows', () => {
  const o = office();
  const second = o.chats.create({ title: 'Release', agentIds: ['ag_lukas', 'ag_konrad'], createdBy: HUMAN_ID });
  for (let i = 0; i < MAX_LINES; i++) { o.clock.advance(1_000); o.say(o.group.id, 'ag_paula', `update ${i}`); }
  o.clock.advance(1_000);
  for (const chat of [o.lukas.id, o.group.id, second.id]) o.say(chat, 'ag_lukas', 'The release is out.');
  const lines = toldLatelySection(o.services, 'ag_konrad').split('\n').slice(2);
  assert.equal(lines.length, MAX_LINES);
  assert.match(lines.at(-1)!, new RegExp(`^- \\d\\d:\\d\\d Lukas in a 1:1 with Alex, ${o.group.id} "Leadership", ${second.id} "Release": "The release is out\\."$`));
  assert.equal(lines.filter((line) => line.includes('The release is out.')).length, 1);
  assert.match(lines[0], /"update 1"$/, 'three rows of one message took one place');
});
