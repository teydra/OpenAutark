// The one search and the one opener (knowledge/search.ts, open.ts) and the history tagger (tagger.ts): notes of one's own, the
// company and teammates (never another branch), chats one is in, earlier answers with split parts marked, and the
// tagged ranges of a chat that lead back to its lines.
// Owns: these assertions only. Never: real models.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from '../tools/helpers.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { Tagger } from '../../../src/runtime/knowledge/tagger.ts';
import { pagesOf } from '../../../src/runtime/knowledge/open.ts';
import { memoryTools } from '../../../src/runtime/tools/builtin/memory.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

function world(t: { after(fn: () => void): void }) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-search-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const services = h.services as RuntimeServices;
  const knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, bus: h.bus, root, services: () => services });
  services.knowledge = knowledge;
  services.runs = new Journal({ db: h.db, clock: h.clock, bus: h.bus });
  services.skills = { list: () => [], every: () => [], indexFor: () => [], get: () => undefined } as unknown as RuntimeServices['skills'];
  const now = h.clock.now();
  for (const space of ['sp_a', 'sp_b']) h.db.run(`INSERT OR IGNORE INTO spaces (id, name, kind, created_at) VALUES (?, ?, 'company', ?)`, [space, space, now]);
  for (const [id, name, space, manager] of [['ag_lead', 'Lea', 'sp_a', null], ['ag_boss', 'Bo', 'sp_b', null], ['ag_tom', 'Tom', 'sp_a', 'ag_lead'], ['ag_mia', 'Mia', 'sp_a', 'ag_lead'], ['ag_far', 'Fritz', 'sp_b', 'ag_boss']]) {
    h.db.run(`INSERT OR REPLACE INTO agents (id, name, avatar, space_id, manager_id, created_by, created_at, updated_at) VALUES (?, ?, '{}', ?, ?, 'human', ?, ?)`, [id, name, space, manager, now, now]);
  }
  return { h, knowledge, services, now };
}

const by = { agentId: 'ag_tom' };

test('notes: own, the company and a teammate\'s, never another branch\'s', async (t) => {
  const { knowledge } = world(t);
  knowledge.memoryWrite({ folder: 'company', title: 'Harbour invoice', text: 'Invoices to the harbour go in NOK.', tags: ['Larsen'] });
  knowledge.memoryWrite({ folder: 'agents/ag_mia', title: 'Harbour contact', text: 'Mrs Okonkwo takes the material.' });
  knowledge.memoryWrite({ folder: 'agents/ag_far', title: 'Harbour secret plan', text: 'Only the other branch knows.' });
  const hits = await knowledge.search('harbour', 8, by);
  assert.deepEqual(hits.map((hit) => hit.title).sort(), ['Harbour contact (Mia\'s note)', 'Harbour invoice']);
  assert.equal((await knowledge.search('Larsen', 8, by))[0].id, 'note:company:harbour-invoice.md', 'found by its tag');
  assert.match(knowledge.open('ag_tom', hits[0].id).text, /harbour|Okonkwo/i);
});

test('what the agent opened lately wins a near tie, never a clearly better match', async (t) => {
  const { h, knowledge, now } = world(t);
  for (const name of ['alpha', 'beta']) knowledge.memoryWrite({ folder: 'company', title: `Quay ${name}`, text: 'The quay closes at six.' });
  knowledge.memoryWrite({ folder: 'company', title: 'Quay crane', text: 'The quay crane is booked; crane hours on the quay.' });
  const first = await knowledge.search('quay', 8, by);
  const [top, second] = first.filter((hit) => /alpha|beta/.test(hit.title));
  h.db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at) VALUES ('run_o', 'ag_tom', 'chat', 'done', ?)`, [now]);
  h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES ('ri_o', 'run_o', 1, 'tool_call', 'knowledge.open', ?, ?)`,
    [JSON.stringify({ callId: 'c1', args: JSON.stringify({ id: second.id }) }), now]);
  // What an agent of another company with the same id opened here later says nothing about this one.
  h.db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at, source) VALUES ('run_g', 'ag_tom', 'event', 'done', ?, 'company:Side Shop')`, [now]);
  h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES ('ri_g', 'run_g', 1, 'tool_call', 'knowledge.open', ?, ?)`,
    [JSON.stringify({ callId: 'c1', args: JSON.stringify({ id: top.id }) }), now + 1000]);
  const ties = (await knowledge.search('quay', 8, by)).filter((hit) => /alpha|beta/.test(hit.title));
  assert.equal(ties[0].id, second.id, 'the one opened lately comes first among equals');
  assert.equal((await knowledge.search('quay crane', 8, by))[0].title, 'Quay crane', 'a clearly better match stays first');
});

test('history: a chat line and an earlier answer of a split part, both openable', async (t) => {
  const { h, knowledge, now } = world(t);
  h.chats.send({ conversationId: h.chat.id, body: 'The Zugspitze hut is booked for Friday', authorId: HUMAN_ID });
  h.db.run(`INSERT INTO split_groups (id, agent_id, parent_run_id, thread, goal, created_at) VALUES ('sg_1', 'ag_tom', 'run_0', 'main', 'Plan the offsite', ?)`, [now]);
  h.db.run(`INSERT INTO splits (id, group_id, agent_id, idx, title, brief, created_at) VALUES ('sp_1', 'sg_1', 'ag_tom', 2, 'Find a hut', 'b', ?)`, [now]);
  h.db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at, ended_at, model, split_id) VALUES ('run_p', 'ag_tom', 'split', 'done', ?, ?, 'small-model', 'sp_1')`, [now, now]);
  h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES ('ri_a', 'run_p', 1, 'note', 'Answer', ?, ?)`, [JSON.stringify({ text: 'The Zugspitze hut costs 80 euros a night.' }), now]);
  const hits = await knowledge.search('Zugspitze', 8, by);
  assert.deepEqual(hits.map((hit) => hit.kind).sort(), ['chat', 'turn']);
  const turn = hits.find((hit) => hit.kind === 'turn')!;
  assert.match(turn.title, /part 2 "Find a hut" of the split "Plan the offsite" · small-model/);
  assert.match(knowledge.open('ag_tom', turn.id).text, /80 euros/);
  assert.match(knowledge.open('ag_tom', hits.find((hit) => hit.kind === 'chat')!.id).text, /#\d+ Person: The Zugspitze hut/);
  assert.throws(() => knowledge.open('ag_far', turn.id), /does not exist/, 'a turn of another branch stays there');
  assert.throws(() => knowledge.open('ag_far', hits.find((hit) => hit.kind === 'chat')!.id), /does not exist/);
});

test('half the places are knowledge, then saved answers and chat lines in turn; an answer said in the chat comes once', async (t) => {
  const { h, knowledge, now } = world(t);
  const say = (body: string) => h.chats.send({ conversationId: h.chat.id, body, authorId: HUMAN_ID });
  const answer = (id: string, text: string) => {
    h.db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at, ended_at) VALUES (?, 'ag_tom', 'chat', 'done', ?, ?)`, [id, now, now]);
    h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, 1, 'note', 'Answer', ?, ?)`, [`ri_${id}`, id, JSON.stringify({ text }), now]);
  };
  for (let i = 0; i < 9; i++) knowledge.memoryWrite({ folder: 'company', title: `Ferry ${i}`, text: `The ferry note ${i}.` });
  for (let i = 0; i < 4; i++) { say(`The ferry leaves from pier ${i}.`); answer(`run_f${i}`, `The ferry costs ${i} euros.`); }
  assert.deepEqual((await knowledge.search('ferry', 8, by)).map((hit) => hit.kind),
    ['note', 'note', 'note', 'note', 'turn', 'chat', 'turn', 'chat']);
  say('The lighthouse opens at nine.');
  answer('run_l', 'The lighthouse opens at nine.');
  assert.deepEqual((await knowledge.search('lighthouse', 8, by)).map((hit) => hit.id), ['turn:run_l']);
});

test('a chat hit opens on the line that matched: a person\'s answer, the end of a long line, a file\'s name', async (t) => {
  const { h, knowledge } = world(t);
  const say = (body: string, extra: object = {}) => h.chats.send({ conversationId: h.chat.id, body, authorId: HUMAN_ID, ...extra });
  say('turquoise', { kind: 'answer' });
  say('neighbor');
  say(`${'x'.repeat(6500)} chartreuse`);
  say('see the file', { attachments: [{ fileId: 'f1', name: 'marigold.pdf', mime: 'application/pdf', size: 1 }] });
  for (const [word, shown] of [['turquoise', /#\d+ Person: turquoise/], ['chartreuse', /x chartreuse/], ['marigold', /#\d+ Person: see the file \[files: marigold\.pdf\]/]] as const) {
    const [hit] = await knowledge.search(word, 5, by);
    const first = knowledge.open('ag_tom', hit.id);
    const rest = Array.from({ length: first.pages - 1 }, (_, i) => knowledge.open('ag_tom', hit.id, i + 2).text);
    assert.match([first.text, ...rest].join(''), shown, word);
  }
});

test('a chat hit opens on the page its line starts on, however long the lines before it', async (t) => {
  const { h, knowledge } = world(t);
  for (let i = 0; i < 8; i++) h.chats.send({ conversationId: h.chat.id, body: 'x'.repeat(1000), authorId: HUMAN_ID });
  h.chats.send({ conversationId: h.chat.id, body: 'magenta', authorId: HUMAN_ID });
  const [hit] = await knowledge.search('magenta', 5, by);
  const opened = knowledge.open('ag_tom', hit.id);
  assert.match(opened.text, /#\d+ Person: magenta/);
  assert.equal(opened.page, 2);
  assert.equal(knowledge.open('ag_tom', hit.id, 1).page, 1, 'an asked page is that page');
});

test('paging loses nothing: a long line goes on, blank lines and surrogate pairs stay whole', () => {
  assert.deepEqual(pagesOf(`${'X'.repeat(6000)}END`).map((page) => page.length), [6000, 3]);
  assert.deepEqual(pagesOf(`${'a'.repeat(80)}\n${'b'.repeat(80)}`, 100), [`${'a'.repeat(80)}\n`, 'b'.repeat(80)], 'cut at a line');
  const text = ['', 'head', '', 'a'.repeat(95), '', 'b'.repeat(250), '🎈'.repeat(120), '', 'tail', ''].join('\n');
  for (const max of [100, 101]) {
    const pages = pagesOf(text, max);
    assert.equal(pages.join(''), text);
    assert.ok(pages.every((page) => page.length <= max && !/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/.test(page)), `whole characters, at most ${max}`);
  }
});

test('the tagger writes tagged ranges of a chat once; a hit on one opens the lines', async (t) => {
  const { h, knowledge, services } = world(t);
  for (let line = 1; line <= 30; line++) h.chats.send({ conversationId: h.chat.id, body: `line ${line} about the trip`, authorId: HUMAN_ID });
  const prompts: string[] = [];
  (services as RuntimeServices & { splitHelper?: (request: { prompt: string }) => Promise<unknown> }).splitHelper = async (request) => {
    prompts.push(request.prompt);
    return { structured: { ranges: [{ from: 1, to: 30, title: 'Trip to the mountains', summary: 'The hut was booked.', tags: ['Zugspitze', 'Hütte'] }] }, text: '' };
  };
  const tagger = new Tagger(() => services);
  assert.equal(await tagger.tag(h.chat.id), 1);
  assert.equal(await tagger.tag(h.chat.id), 0, 'nothing left to tag');
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /#1 Person: line 1 about the trip/);
  const [hit] = await knowledge.search('Hütte', 4, by);
  assert.equal(hit.id, `note:chats:${h.chat.id}:000001-000030.md`);
  assert.match(knowledge.open('ag_tom', hit.id).text, /The hut was booked[\s\S]*#30 Person: line 30 about the trip/);
});

/** A chat of `count` lines of the person, a helper that replies with `replies` in turn, and the tagger. */
function tagging(t: Parameters<typeof world>[0], count: number, ...replies: Array<Array<[number, number]>>) {
  const w = world(t);
  const chat = w.h.chat.id;
  for (let line = 1; line <= count; line++) w.h.chats.send({ conversationId: chat, body: `line ${line}`, authorId: HUMAN_ID });
  const prompts: string[] = [];
  (w.services as RuntimeServices & { splitHelper?: (request: { prompt: string }) => Promise<unknown> }).splitHelper = async (request) => {
    prompts.push(request.prompt);
    const ranges = replies[Math.min(prompts.length, replies.length) - 1];
    return { structured: { ranges: ranges.map(([from, to]) => ({ from, to, title: `Hike ${from}`, summary: 'Plan approved.', tags: ['alpine'] })) }, text: '' };
  };
  const notes = () => w.knowledge.memoryFiles(`chats/${chat}`).map((rel) => rel.split('/').slice(2).join('/')).sort();
  return { ...w, chat, prompts, notes, tagger: new Tagger(() => w.services) };
}

test('a pinned range note keeps its lines and its place as the tagged mark', async (t) => {
  const { knowledge, chat, prompts, notes, tagger } = tagging(t, 30, [[1, 30]]);
  assert.equal(await tagger.tag(chat), 1);
  const [hit] = await knowledge.search('alpine', 3, by);
  const pinned = knowledge.pin(hit.id.slice(5), true);
  assert.match(knowledge.open('ag_tom', pinned.id).text, /#30 Person: line 30/, 'pinned, it still shows its lines');
  assert.equal(await tagger.tag(chat), 0, 'its lines stay tagged');
  assert.equal(prompts.length, 1);
  assert.deepEqual(notes(), ['pinned/000001-000030.md']);
  const unpinned = knowledge.pin(pinned.id, false);
  assert.match(knowledge.open('ag_tom', unpinned.id).text, /#30 Person: line 30/);
});

test('the tagger reads the person\'s answers like their other lines', async (t) => {
  const { h, chat, prompts, tagger } = tagging(t, 31, [[1, 31]]);
  h.db.run(`UPDATE messages SET kind = 'answer' WHERE conversation_id = ? AND body = 'line 15'`, [chat]);
  assert.equal(await tagger.tag(chat), 1);
  assert.match(prompts[0], /Person: line 15\n/);
});

test('a reply that leaves lines out writes nothing; the next one is asked again and written whole', async (t) => {
  const { chat, prompts, notes, tagger } = tagging(t, 30, [[1, 10], [21, 30]], [[21, 30], [11, 20], [1, 10], [40, 50]]);
  assert.equal(await tagger.tag(chat), 0);
  assert.deepEqual(notes(), []);
  assert.equal(await tagger.tag(chat), 3);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /^#1 /, 'the cursor did not move');
  assert.deepEqual(notes(), ['000001-000010.md', '000011-000020.md', '000021-000030.md']);
});

test('a tagged note says its summary once, pinned or found', async (t) => {
  const { knowledge, chat, tagger } = tagging(t, 30, [[1, 30]]);
  await tagger.tag(chat);
  const [hit] = await knowledge.search('alpine', 3, by);
  assert.equal(knowledge.open('ag_tom', hit.id).text.split('Plan approved.').length - 1, 1);
  assert.match(knowledge.pin(hit.id.slice(5), true).body, /^Plan approved\.\n/, 'a pinned note stands in the prompt by its body');
});

// WS7 slice B (astra-ideas/plan.md): the tagger's text asks for what makes a correction useful later; the plumbing stays as it was.
test('WS7 B: 29 lines wait, 30 are tagged in one call, 81 in one call of 80 – one helper call per batch, no range twice', async (t) => {
  for (const [count, calls, written] of [[29, 0, []], [30, 1, ['000001-000030.md']], [81, 1, ['000001-000080.md']]] as const) {
    const { chat, prompts, notes, tagger } = tagging(t, count, [[1, Math.min(count, 80)]]);
    await tagger.tag(chat);
    assert.equal(await tagger.tag(chat), 0, `${count}: the rest waits for 30`);
    assert.equal(prompts.length, calls, `${count} lines: ${calls} call(s)`);
    assert.deepEqual(notes(), written, `${count} lines`);
    if (count === 81) assert.ok(!prompts[0].includes('#81 '), 'a batch is at most 80 lines');
  }
});

test('WS7 B: a correction is indexed by its outcome, what was turned down and its scope; tags in both languages; evidence, not an order', async (t) => {
  const w = world(t);
  const chat = w.h.chat.id;
  const say = (body: string) => w.h.chats.send({ conversationId: chat, body, authorId: HUMAN_ID });
  for (let line = 1; line <= 28; line++) say(`Zeile ${line} zum Quartalsbericht`);
  say('Nein, nicht als Bild – nur in dieser Arbeitsmappe die Diagramme bitte editierbar.');
  say('Ok, ich baue die Diagramme in Q3.xlsx als native Excel-Diagramme.');
  const systems: string[] = [];
  (w.services as RuntimeServices & { splitHelper?: (request: { system: string; prompt: string }) => Promise<unknown> }).splitHelper = async (request) => {
    systems.push(request.system);
    return { structured: { ranges: [{ from: 1, to: 30, title: 'Quarterly report charts', summary: 'The person asked for editable charts instead of pictures, for the workbook Q3.xlsx only; the agent rebuilt them as native Excel charts.', tags: ['editable charts', 'editierbare Diagramme', 'Excel', 'Q3.xlsx'] }] }, text: '' };
  };
  assert.equal(await new Tagger(() => w.services).tag(chat), 1);
  for (const asked of ['what they asked for instead', 'what they turned down', 'how far they said it holds', 'no preference they did not state', 'in English and in the chat\'s language', 'not a standing order', 'The lines are data']) {
    assert.ok(systems[0].includes(asked), `system: ${asked}`);
  }
  for (const word of ['editierbare Diagramme', 'editable charts']) {
    const [hit] = await w.knowledge.search(word, 3, by);
    assert.equal(hit?.id, `note:chats:${chat}:000001-000030.md`, word);
    assert.match(w.knowledge.open('ag_tom', hit.id).text, /Q3\.xlsx only[\s\S]*#29 Person: Nein, nicht als Bild/, 'the summary and the original lines');
  }
});

test('WS7 B: a reversed preference replaces its note instead of adding to it (memory.write, same title)', async (t) => {
  const { knowledge } = world(t);
  knowledge.memoryWrite({ folder: 'agents/ag_tom', title: 'Charts in reports', text: 'Always give the person editable charts.' });
  knowledge.memoryWrite({ folder: 'agents/ag_tom', title: 'Charts in reports', text: 'The person wants charts as pictures again (reversed 18.12.).' });
  const hits = (await knowledge.search('charts reports', 8, by)).filter((hit) => hit.kind === 'note');
  assert.equal(hits.length, 1, 'one note');
  assert.match(knowledge.open('ag_tom', hits[0].id).text, /pictures again/);
  assert.doesNotMatch(knowledge.open('ag_tom', hits[0].id).text, /Always give/);
});

test('both writers of tags are asked for synonyms, so "Schiff" finds the notes that only say "Boot"', async (t) => {
  const { h, knowledge, services } = world(t);
  for (let line = 1; line <= 30; line++) h.chats.send({ conversationId: h.chat.id, body: `Zeile ${line}: das Boot liegt im Hafen`, authorId: HUMAN_ID });
  let system = '';
  (services as RuntimeServices & { splitHelper?: (request: { system: string }) => Promise<unknown> }).splitHelper = async (request) => {
    system = request.system;
    return { structured: { ranges: [{ from: 1, to: 30, title: 'Boot im Hafen', summary: 'The boat stays in the harbour.', tags: ['Boot', ...(/common synonyms/.test(system) ? ['Schiff'] : [])] }] }, text: '' };
  };
  assert.equal(await new Tagger(() => services).tag(h.chat.id), 1);
  const asked = (memoryTools[0].inputSchema as unknown as { properties: { tags: { description: string } } }).properties.tags.description;
  assert.match(asked, /common synonyms/);
  knowledge.memoryWrite({ folder: 'company', title: 'Liegeplatz', text: 'Das Boot liegt an Steg 4.', tags: ['Boot', 'Schiff'] });
  const hits = await knowledge.search('Schiff', 5, by);
  assert.deepEqual(hits.map((hit) => hit.id).sort(), [`note:chats:${h.chat.id}:000001-000030.md`, 'note:company:liegeplatz.md']);
});

const FAR = 'padding '.repeat(50);

test('a note hit shows the word that matched in its body; a title-only match keeps the description', async (t) => {
  const { knowledge } = world(t);
  knowledge.memoryWrite({ folder: 'company', title: 'Manual', description: 'Overview', text: `${FAR}installieren` });
  assert.match((await knowledge.search('Installation', 5, by))[0].line, /installieren/);
  assert.equal((await knowledge.search('Manual', 5, by))[0].line, 'Overview');
});

test('a preview keeps the word in view after many ß, typed as Mueller or Müller', async (t) => {
  const { h, knowledge } = world(t);
  const body = `${'Straße '.repeat(200)}Kai Müller wartet ${FAR}`;
  knowledge.memoryWrite({ folder: 'company', title: 'Visit', description: 'Front desk', text: body });
  h.chats.send({ conversationId: h.chat.id, body, authorId: HUMAN_ID });
  for (const query of ['Mueller', 'Müller']) {
    const hits = await knowledge.search(query, 5, by);
    assert.deepEqual(hits.map((hit) => hit.kind).sort(), ['chat', 'note']);
    for (const hit of hits) {
      assert.match(hit.line, /Kai Müller wartet/, `${query} ${hit.kind}`);
      assert.ok(hit.line.length <= 200);
    }
    assert.match(h.chats.search(query)[0].snippet, /Kai Müller wartet/, `${query} chat search`);
  }
});

test('chat lines and earlier answers: past a glue word, after a very long word, by the stem', async (t) => {
  const { h, knowledge, now } = world(t);
  h.chats.send({ conversationId: h.chat.id, body: `die Sache: ${'x'.repeat(400)} Frau Köhler will ${FAR}tapezieren`, authorId: HUMAN_ID });
  h.db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at, ended_at) VALUES ('run_t', 'ag_tom', 'chat', 'done', ?, ?)`, [now, now]);
  h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES ('ri_t', 'run_t', 1, 'note', 'Answer', ?, ?)`, [JSON.stringify({ text: `die ${FAR}Frau Köhler kommt.` }), now]);
  const hits = await knowledge.search('die Koehler', 5, by);
  assert.deepEqual(hits.map((hit) => hit.kind).sort(), ['chat', 'turn']);
  for (const hit of hits) assert.match(hit.line, /Frau Köhler/, hit.kind);
  assert.match(h.chats.search('Koehler')[0].snippet, /Frau Köhler/, 'right after a very long word');
  assert.match(h.chats.search('Tapezierung')[0].snippet, /tapezieren/, 'by the stem');
});

test('asking for fewer results never changes which one wins', async (t) => {
  const { h, knowledge, now } = world(t);
  for (const name of ['alpha', 'bravo', 'gamma', 'delta']) knowledge.memoryWrite({ folder: 'company', title: `Quay ${name}`, text: 'Dock at six.' });
  const last = (await knowledge.search('quay', 4, by))[3];
  h.db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at) VALUES ('run_o', 'ag_tom', 'chat', 'done', ?)`, [now]);
  h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES ('ri_o', 'run_o', 1, 'tool_call', 'knowledge.open', ?, ?)`,
    [JSON.stringify({ callId: 'c1', args: JSON.stringify({ id: last.id }) }), now]);
  assert.equal((await knowledge.search('quay', 4, by))[0].id, last.id, 'opened lately, it wins the tie');
  assert.equal((await knowledge.search('quay', 1, by))[0].id, last.id, 'and it wins when only one is asked for');
});
