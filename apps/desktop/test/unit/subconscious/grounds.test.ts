// The rule of what the subconscious may claim about a go-ahead (subconscious/grounds.ts, 08.12.2026, feedback 23.1.6), and the
// app's notice on a task in the mind's line (mind.ts): marked as no one's words and never a note's source.
// Owns: these assertions only. Never: real models, engines or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { fixture } from '../context/fixture.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { grantsPermission, grounded } from '../../../src/runtime/subconscious/grounds.ts';
import { Minds } from '../../../src/runtime/subconscious/mind.ts';
import { NOTICE_LABEL } from '../../../src/runtime/subconscious/route-turn.ts';
import { SUBCONSCIOUS_ID } from '../../../src/runtime/subconscious/tools.ts';
import type { ChatOpener } from '../../../src/runtime/decision/engine-runner.ts';
import type { MemoryWriteInput } from '../../../src/shared/model/memory.ts';

test('grantsPermission: a go-ahead given, in its usual forms – and nothing that only waits for one, needs one or names one to come', () => {
  for (const given of [
    "The lead passed on the owner's OK – the post may go out now.",
    "The lead ended the wait after the owner's OK.",
    'The owner approved the first public post.',
    'The owner gave the go-ahead for the launch.',
    'Go ahead and publish.',
    'I have seen the draft. Post it.',
    'You can now send the invoice.',
    'Der Beitrag ist freigegeben.',
  ]) assert.equal(grantsPermission(given), true, given);
  for (const pending of [
    "The first public post goes to the owner as a finished piece before it goes out.",
    "The post waits for the owner's OK.",
    'The draft goes to the owner later.',
    "It may go out only after the owner's OK.",
    'The post is not approved yet.',
    'The lead ended my wait on them – it is mine to move again.',
    'Open again: first public post.',
    'Needs the owner\'s approval.',
    'Der Beitrag darf erst nach der Freigabe raus.',
    '',
  ]) assert.equal(grantsPermission(pending), false, pending);
});

test('grounded: a text without a go-ahead always stands; one with a go-ahead only on a ground that states one', () => {
  assert.equal(grounded('The post goes to the owner first.', ''), true);
  assert.equal(grounded("The lead passed on the owner's OK.", "The post waits for the owner's OK."), false);
  assert.equal(grounded("The lead passed on the owner's OK.", ''), false);
  assert.equal(grounded('The owner approved the post.', 'Post it.'), true);
});

test("the app's notice on a task stands marked in the mind's line, and a note drawn from its words alone is not kept", async () => {
  const f = fixture({});
  const knowledge = new KnowledgeStore({ db: f.db, clock: f.clock, bus: f.bus });
  const writes: Array<MemoryWriteInput & { by?: string }> = [];
  const write = knowledge.memoryWrite.bind(knowledge);
  knowledge.memoryWrite = (input) => { writes.push(input); return write(input); };
  Object.assign(f.services, { knowledge });
  const ida = f.org.add(agent('ag_ida', 'Ida', { role: 'Bookkeeper' }));
  const says: string[] = [];
  const keep = { n: 0, folder: 'company', kind: 'fact', title: 'Fjordblick verlangt Vorkasse', text: 'Fjordblick verlangt ab Januar Vorkasse wegen Zahlungsverzug.' };
  const opener: ChatOpener = () => ({
    open() {},
    async say(line) { says.push(line.input); const reply = { hardest: '', fixed: true, shows: true, together: false, effort: 'same', why: '', hints: [], keep: [keep], thought: '' }; return { text: JSON.stringify(reply), structured: reply, by: 'codex:gpt-6-luna', kept: true }; },
    close() {},
  });
  const notice = 'Bo waits on me for "Rechnungen Oktober" (task_1): Fjordblick verlangt ab Januar Vorkasse wegen Zahlungsverzug.';
  const look = await new Minds({ services: () => f.services, opener: () => opener }).look({ agent: ida, thread: 'main', said: 'Rechnungen Oktober', from: 'task', event: notice });
  assert.ok(says[0].includes(`${NOTICE_LABEL} ${notice}`), `the notice is marked: ${says[0]}`);
  assert.equal(look?.kept, 0);
  assert.equal(writes.filter((item) => item.by === SUBCONSCIOUS_ID).length, 0, 'a status line is no note\'s source');
});
