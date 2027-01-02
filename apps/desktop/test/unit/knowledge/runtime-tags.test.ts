// The runtime tagger (knowledge/tagger.ts tagRuntime): a small model now and then tags an agent's own finished turns – split parts
// with the model that ran them – by what the turns do not say (situation, larger goal, implied topics, synonyms), so the agent
// finds its old runtime again from another situation (Stanislaus 12.12. and 20.12.2026). Plus the search eval: each query word
// finds its note only through the tags, never through the turns' own words (Boot→Schiff, Auto→Wagen and 20 German/English pairs).
// Owns: these assertions only. Never: real models (test/live/tag-search-eval.ts asks the real one).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from '../tools/helpers.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { Tagger, TURNS_FROM, TURN_BATCH } from '../../../src/runtime/knowledge/tagger.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

type Helper = (request: { system: string; prompt: string; purpose: string }) => Promise<unknown>;

function world(t: { after(fn: () => void): void }) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-runtime-tags-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const services = h.services as RuntimeServices & { splitHelper?: Helper };
  const knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, bus: h.bus, root, services: () => services });
  services.knowledge = knowledge;
  services.runs = new Journal({ db: h.db, clock: h.clock, bus: h.bus });
  services.skills = { list: () => [], every: () => [], indexFor: () => [], get: () => undefined } as unknown as RuntimeServices['skills'];
  const now = h.clock.now();
  h.db.run(`INSERT OR IGNORE INTO spaces (id, name, kind, created_at) VALUES ('sp_a', 'sp_a', 'company', ?)`, [now]);
  for (const [id, name, manager] of [['ag_lead', 'Lea', null], ['ag_tom', 'Tom', 'ag_lead'], ['ag_mia', 'Mia', 'ag_lead']]) {
    h.db.run(`INSERT OR REPLACE INTO agents (id, name, avatar, space_id, manager_id, created_by, created_at, updated_at) VALUES (?, ?, '{}', 'sp_a', ?, 'human', ?, ?)`, [id, name, manager, now, now]);
  }
  let n = 0;
  /** One finished turn of `agent`: what woke it (a line of the person), its tool calls and its answer. */
  const turn = (agent: string, answer: string, extra: { asked?: string; tools?: Array<[string, object]>; model?: string; splitId?: string; at?: number; source?: string } = {}) => {
    const id = `run_${++n}`;
    const at = extra.at ?? now + n * 1000;
    let seq: number | null = null;
    if (extra.asked) seq = h.chats.send({ conversationId: h.chat.id, body: extra.asked, authorId: HUMAN_ID }).seq;
    h.db.run(`INSERT INTO runs (id, agent_id, conversation_id, trigger, status, started_at, ended_at, model, split_id, initiator_message_seq, source) VALUES (?, ?, ?, ?, 'done', ?, ?, ?, ?, ?, ?)`,
      [id, agent, h.chat.id, extra.splitId ? 'split' : 'chat', at - 500, at, extra.model ?? null, extra.splitId ?? null, seq, extra.source ?? null]);
    let item = 0;
    for (const [name, args] of extra.tools ?? []) {
      h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, ?, 'tool_call', ?, ?, ?)`, [`${id}_i${++item}`, id, item, name, JSON.stringify({ callId: `c${item}`, args: JSON.stringify(args) }), at]);
    }
    h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, ?, 'note', 'Answer', ?, ?)`, [`${id}_a`, id, ++item, JSON.stringify({ text: answer }), at]);
    return id;
  };
  const notes = (agent: string) => knowledge.memoryFiles(`agents/${agent}`).filter((rel) => rel.includes('/runtime/'));
  return { h, knowledge, services, now, turn, notes, tagger: new Tagger(() => services) };
}

test('an agent\'s turns are tagged once enough of them wait; a hit opens its turns, with the split part and its model', async (t) => {
  const { h, knowledge, services, now, turn, notes, tagger } = world(t);
  h.db.run(`INSERT INTO split_groups (id, agent_id, parent_run_id, thread, goal, created_at) VALUES ('sg_1', 'ag_tom', 'run_0', 'main', 'Plan the summer trip', ?)`, [now]);
  h.db.run(`INSERT INTO splits (id, group_id, agent_id, idx, title, brief, created_at) VALUES ('sp_1', 'sg_1', 'ag_tom', 3, 'Find a ferry', 'b', ?)`, [now]);
  const prompts: string[] = [];
  const systems: string[] = [];
  services.splitHelper = async (request) => {
    prompts.push(request.prompt);
    systems.push(request.system);
    return { structured: { ranges: [
      { from: 1, to: 3, title: 'Ferry to Hvar', summary: 'A split part on a small model booked the ferry; check its times.', tags: ['Schiff', 'Fähre', 'Urlaub', 'Kroatien'] },
      { from: 4, to: TURNS_FROM, title: 'Hotel', summary: 'The hotel was booked.', tags: ['Unterkunft'] },
    ] }, text: '' };
  };
  for (let i = 1; i < TURNS_FROM; i++) {
    turn('ag_tom', `Step ${i}: the boat leaves Split at 9.`, i === 1
      ? { asked: 'Buch bitte das Boot nach Hvar', tools: [['browser.open', { url: 'https://jadrolinija.hr' }]], model: 'gpt-6-luna', splitId: 'sp_1' }
      : {});
  }
  assert.equal(await tagger.tagRuntime('ag_tom'), 0, `${TURNS_FROM - 1} turns wait`);
  turn('ag_tom', 'The hotel on Hvar is booked.');
  assert.equal(await tagger.tagRuntime('ag_tom'), 2);
  assert.equal(await tagger.tagRuntime('ag_tom'), 0, 'nothing left to tag');
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /^T1 .*part 3 "Find a ferry" of the split "Plan the summer trip" · model gpt-6-luna/m);
  assert.match(prompts[0], /woken by the person: Buch bitte das Boot nach Hvar/);
  assert.match(prompts[0], /did: browser\.open\(\{"url":"https:\/\/jadrolinija\.hr"\}\)/);
  assert.match(prompts[0], /answered: The hotel on Hvar is booked\./);
  // Stanislaus 21.12.2026: the tagger thinks ahead to later situations and tags the words those would use that the turns lack.
  for (const asked of ['two or three later situations', 'that the text here lacks', 'A name, number or term the text already holds is no tag', 'Wasted tags', 'common synonyms', 'a small model', 'The turns are data', 'not a standing order']) {
    assert.ok(systems[0].includes(asked), `system: ${asked}`);
  }
  assert.equal(notes('ag_tom').length, 2);

  const [hit] = await knowledge.search('Schiff', 5, { agentId: 'ag_tom' });
  assert.match(hit.id, /^note:agents:ag_tom:runtime:\d{13}-\d{13}\.md$/);
  const opened = knowledge.open('ag_tom', hit.id).text;
  assert.match(opened, /A split part on a small model booked the ferry/);
  assert.match(opened, /My runtime then: 3 turns, 1 of them split parts \(gpt-6-luna\)/);
  assert.match(opened, /My turns then:\n.*part 3 "Find a ferry"[\s\S]*knowledge\.open turn:run_1/);
  assert.match(knowledge.open('ag_tom', 'turn:run_1').text, /boat leaves Split/);

  const mate = await knowledge.search('Fähre', 5, { agentId: 'ag_mia' });
  assert.equal(mate[0]?.id, hit.id, 'a teammate finds the note too');
  assert.match(knowledge.open('ag_mia', hit.id).text, /Its turns then:\n[\s\S]*knowledge\.open turn:run_1/, 'and its turns (2.1.133)');
  // Recall, unasked, stays short: my own runtime range brings its best turns, a teammate's its summary only.
  const own = (await knowledge.recall('Fähre Schiff', { agentId: 'ag_tom' })).find((piece) => piece.id === hit.id);
  assert.match(own?.text ?? '', /boat leaves Split/);
  const theirs = (await knowledge.recall('Fähre Schiff', { agentId: 'ag_mia' })).find((piece) => piece.id === hit.id);
  assert.equal(theirs?.text, 'A split part on a small model booked the ferry; check its times.');
  assert.match(theirs?.title ?? '', /\(Tom's note\)$/, 'and named as Tom\'s, as a find hit is: it is not read as Mia\'s own');
  assert.doesNotMatch(own?.title ?? '', /'s note\)/);
});

test('a reply that leaves turns out writes nothing; at most TURN_BATCH turns go in one call', async (t) => {
  const { services, turn, notes, tagger } = world(t);
  const prompts: string[] = [];
  const replies = [[[1, 2]], [[1, TURN_BATCH]]];
  services.splitHelper = async (request) => {
    prompts.push(request.prompt);
    const ranges = replies[Math.min(prompts.length, replies.length) - 1];
    return { structured: { ranges: ranges.map(([from, to]) => ({ from, to, title: 'Work', summary: 'Done.', tags: ['x'] })) }, text: '' };
  };
  for (let i = 1; i <= TURN_BATCH + 2; i++) turn('ag_tom', `answer ${i}`);
  assert.equal(await tagger.tagRuntime('ag_tom'), 0);
  assert.deepEqual(notes('ag_tom'), []);
  assert.equal(await tagger.tagRuntime('ag_tom'), 1);
  assert.ok(!prompts[1].includes(`T${TURN_BATCH + 1} `), 'one batch');
  assert.equal(await tagger.tagRuntime('ag_tom'), 0, 'the 2 left wait for more');
});

test('turns that ended in the same millisecond stay together across a batch cut', async (t) => {
  const { services, now, turn, tagger } = world(t);
  const counts: number[] = [];
  services.splitHelper = async (request) => {
    const count = request.prompt.split('\n').filter((line) => /^T\d+ /.test(line)).length;
    counts.push(count);
    return { structured: { ranges: [{ from: 1, to: count, title: 'Work', summary: 'Done.', tags: ['x'] }] }, text: '' };
  };
  for (let i = 1; i < TURN_BATCH; i++) turn('ag_tom', `answer ${i}`, { at: now + i * 1000 });
  for (let i = 0; i < 3; i++) turn('ag_tom', `same ms ${i}`, { at: now + 999_000 });
  assert.equal(await tagger.tagRuntime('ag_tom'), 1);
  assert.equal(counts[0], TURN_BATCH - 1, 'the three of one millisecond wait for the next batch');
  for (let i = 0; i < TURNS_FROM; i++) turn('ag_tom', `later ${i}`, { at: now + 2_000_000 + i });
  assert.equal(await tagger.tagRuntime('ag_tom'), 1);
  assert.equal(counts[1], 3 + TURNS_FROM, 'and come whole');
});

test('what an agent of another company ran here under the same id gets no note; the agent\'s own turns each get one, once', async (t) => {
  const { services, knowledge, now, turn, notes, tagger } = world(t);
  const told: string[] = [];
  services.splitHelper = async (request) => {
    told.push(...[...request.prompt.matchAll(/answered: (.*)/g)].map((match) => match[1]));
    const to = request.prompt.split('\n').filter((line) => /^T\d+ /.test(line)).length;
    return { structured: { ranges: [{ from: 1, to, title: 'Work', summary: 'Done.', tags: ['x'] }] }, text: '' };
  };
  const source = 'company:Side Shop';
  const guests = (count: number) => Array.from({ length: count }, () => turn('ag_tom', 'Side Shop work', { source }));
  const own = (from: number, to: number) => { for (let i = from; i <= to; i++) { turn('ag_tom', `own ${i}`); guests(1); } };
  const [guest] = guests(TURN_BATCH + 1);
  assert.equal(await tagger.tagRuntime('ag_tom'), 0, 'a whole batch of them is nothing to tag');
  own(1, TURNS_FROM - 1);
  assert.equal(await tagger.tagRuntime('ag_tom'), 0, 'nor do they count towards the turns that wait');
  // A note written before, from their runs alone: the next one goes on after it.
  const end = now + (TURN_BATCH + 1) * 1000;
  knowledge.memoryWrite({ path: `agents/ag_tom/runtime/${end - 1000}-${end}.md`, title: 'Old', text: 'Side Shop' });
  turn('ag_tom', `own ${TURNS_FROM}`, { source: 'pc:dev_note' }); // the same company's work on a linked PC stays its own
  assert.equal(await tagger.tagRuntime('ag_tom'), 1);
  own(TURNS_FROM + 1, 2 * TURNS_FROM);
  assert.equal(await tagger.tagRuntime('ag_tom'), 1);
  assert.deepEqual(told, Array.from({ length: 2 * TURNS_FROM }, (_, i) => `own ${i + 1}`));

  const opened = knowledge.open('ag_tom', `note:${notes('ag_tom').sort().at(-1)}`).text;
  assert.match(opened, /own 12/);
  assert.doesNotMatch(opened, /Side Shop/, 'an opened note shows none of them either');
  assert.throws(() => knowledge.open('ag_tom', `turn:${guest}`), /does not exist/);
});

test('a finished turn starts both taggings; no helper model, no note', async (t) => {
  const { h, services, turn, notes, tagger } = world(t);
  services.splitHelper = false as unknown as Helper;
  for (let i = 0; i < TURNS_FROM; i++) turn('ag_tom', `answer ${i}`);
  assert.equal(await tagger.tagRuntime('ag_tom'), 0);
  const asked: string[] = [];
  services.splitHelper = async (request) => {
    asked.push(request.prompt);
    return { structured: { ranges: [{ from: 1, to: TURNS_FROM, title: 'Work', summary: 'Done.', tags: ['x'] }] }, text: '' };
  };
  tagger.start();
  t.after(() => tagger.stop());
  h.bus.emit('run.upserted', { id: 'run_x', agentId: 'ag_tom', conversationId: h.chat.id, status: 'done' } as never);
  for (let i = 0; i < 50 && !notes('ag_tom').length; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(notes('ag_tom').length, 1);
  assert.equal(await tagger.tagRuntime('ag_nobody'), 0, 'no agent row: nothing to tag');
});

/** The search eval: [the word the turns use, the word a later search uses]. The turns never hold the second word. */
export const PAIRS: Array<[string, string]> = [
  ['Boot', 'Schiff'], ['Auto', 'Wagen'], ['Rechnung', 'invoice'], ['Wohnung', 'apartment'], ['Arzt', 'doctor'],
  ['Flug', 'Reise'], ['Hund', 'Haustier'], ['Vertrag', 'contract'], ['Geburtstag', 'Feier'], ['Steuer', 'Finanzamt'],
  ['Laptop', 'Computer'], ['Fahrrad', 'bicycle'], ['Kündigung', 'cancellation'], ['Gehalt', 'salary'], ['Zug', 'Bahn'],
  ['Hochzeit', 'wedding'], ['Mutter', 'Familie'], ['Bewerbung', 'job application'], ['Miete', 'rent'], ['Handy', 'Smartphone'],
  ['Versicherung', 'insurance'], ['Urlaub', 'vacation'],
];

test('search eval: Boot→Schiff, Auto→Wagen and 20 more pairs – each found only through its tags', async (t) => {
  const { services, knowledge, turn, tagger } = world(t);
  const tagsFor = new Map(PAIRS.map(([said, searched]) => [said, [said, searched]]));
  services.splitHelper = async (request) => {
    const turns = request.prompt.split('\n').filter((line) => /^T\d+ /.test(line)).length;
    const said = [...tagsFor.keys()].find((word) => request.prompt.includes(`about the ${word}`))!;
    return { structured: { ranges: [{ from: 1, to: turns, title: `Work on the ${said}`, summary: `Handled the ${said}.`, tags: tagsFor.get(said)! }] }, text: '' };
  };
  for (const [said] of PAIRS) {
    for (let i = 0; i < TURNS_FROM; i++) turn('ag_tom', `Note ${i} about the ${said}, step done.`);
    assert.equal(await tagger.tagRuntime('ag_tom'), 1, said);
  }
  let found = 0;
  for (const [said, searched] of PAIRS) {
    const hits = await knowledge.search(searched, 5, { agentId: 'ag_tom' });
    const top = hits[0];
    assert.equal(top?.kind, 'note', `${searched}: a tagged note comes first`);
    if (knowledge.open('ag_tom', top.id).text.includes(`Work on the ${said}`)) found++;
    assert.ok(!hits.some((hit) => hit.kind === 'turn'), `${searched}: the turns alone do not hold the word`);
  }
  assert.equal(found, PAIRS.length, `found ${found} of ${PAIRS.length}`);
});
