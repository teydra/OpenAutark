// Recall (knowledge/recall.ts, Searcher.recall, MessageRepo.weighted, context/fresh-start.ts): a fresh turn starts with the earlier
// pieces that belong to what it is asked – a tagged range found by its later situations or one of its lines, shown with its key
// lines whole; a skill's page; never a range the tagger marked as nothing for later, a pinned note, an always-on skill, another
// chat's lines, or a line the turn shows already.
// Owns: these assertions only. Never: real models.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from '../tools/helpers.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { chatNote, NOTHING_LATER, schema, SYSTEM, Tagger } from '../../../src/runtime/knowledge/tagger.ts';
import { focusWords, fuse } from '../../../src/runtime/knowledge/recall.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { freshStart, freshText, RECALLED_HEADER } from '../../../src/runtime/context/fresh-start.ts';
import { RECALL_WAIT, recallFor } from '../../../src/runtime/agents/turn-prepare.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { SkillInfo } from '../../../src/shared/model/knowledge.ts';

type Skills = Partial<Record<'list' | 'every' | 'indexFor' | 'get' | 'pages', unknown>>;

function world(t: { after(fn: () => void): void }, skills: Skills = {}) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-recall-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const services = h.services as RuntimeServices;
  const knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, bus: h.bus, root, services: () => services });
  services.knowledge = knowledge;
  services.skills = { list: () => [], every: () => [], indexFor: () => [], get: () => undefined, ...skills } as unknown as RuntimeServices['skills'];
  const say = (body: string, conversationId = h.chat.id) => h.chats.send({ conversationId, body, authorId: HUMAN_ID });
  return { h, root, knowledge, services, say };
}

const by = { agentId: 'ag_tom' };
const LONG = ` The portal's log said the file had no embedded fonts and no XMP metadata, so it was turned down before anyone looked at it.${' Then it was checked again line by line.'.repeat(14)} END-OF-LINE`;

/** 30 lines: an invoice topic whose line #3 carries the substance, and a routine range the tagger marks as nothing for later. */
async function tagged(t: Parameters<typeof world>[0]) {
  const w = world(t);
  for (let line = 1; line <= 30; line++) {
    const body = line === 3 ? `Converted the Larsen invoice to PDF/A-3 with Ghostscript and uploaded it again.${LONG}`
      : line === 20 ? 'thanks, the Larsen invoice reached them' : line <= 15 ? `invoice step ${line}` : `small talk ${line}`;
    w.say(body);
  }
  const systems: string[] = [];
  (w.services as typeof w.services & { splitHelper?: unknown }).splitHelper = async (request: { system: string; schema?: unknown }) => {
    systems.push(request.system);
    return { structured: { ranges: [
      { from: 1, to: 15, title: 'Invoices go out as PDF/A', summary: 'The portal refused a plain PDF; the person made PDF/A the rule.', later: ['A customer upload is refused as an invalid file format'], tags: ['rejected upload', 'Rechnung abgelehnt', 'archival format'], key: [3], recall: true },
      { from: 16, to: 30, title: 'Small talk', summary: 'Greetings and thanks.', later: [], tags: ['hello'], key: [], recall: false },
    ] }, text: '' };
  };
  assert.equal(await new Tagger(() => w.services).tag(w.h.chat.id), 2);
  return { ...w, systems, range: `note:chats:${w.h.chat.id}:000001-000015.md` };
}

test('the tagger writes the later situations as the description, the key lines into the text, and a routine range without tags', async (t) => {
  const { knowledge, h, systems } = await tagged(t);
  assert.ok(systems[0].includes('two or three later situations') && systems[0].includes('Wasted tags'), 'it is asked to think ahead, with a worked example');
  const topic = knowledge.memoryRead(`chats/${h.chat.id}/000001-000015.md`)!;
  assert.match(topic.description ?? '', /^Later: A customer upload is refused/);
  assert.match(topic.text, /Chat lines #1 to #15 \(key line #3\)/);
  const routine = knowledge.memoryRead(`chats/${h.chat.id}/000016-000030.md`)!;
  assert.equal(routine.description, NOTHING_LATER);
  assert.equal(routine.tags?.length ?? 0, 0, 'a routine range gets no tags');
  const form = schema(12, true).properties.ranges.items as { required: string[] };
  assert.deepEqual(form.required, ['from', 'to', 'title', 'summary', 'later', 'tags', 'key', 'recall'], 'later lines come before the tags');
  assert.ok(SYSTEM.split('\n').every((line) => !/ (they|with no|the)$/.test(line)), 'no phrase breaks at a line end');
  assert.equal(chatNote('chats/c', { from: 5, to: 6, title: 'x', summary: 's', tags: ['a'], key: [9] }).text, 's\nChat lines #5 to #6; knowledge.open shows them.', 'a key line outside the range is left out');
});

test('recall finds a range by words only its later situations hold, and shows its key line whole', async (t) => {
  const { knowledge, range } = await tagged(t);
  const [first] = await knowledge.recall('Our upload was refused: invalid file format again', by);
  assert.equal(first?.id, range);
  assert.equal(first.kind, 'range');
  assert.deepEqual(first.lines.map((line) => line.seq), [3]);
  assert.equal(first.lines[0].key, true);
});

test('a line inside a tagged range brings the range; a line in a range marked as nothing for later never comes', async (t) => {
  const { knowledge, range } = await tagged(t);
  const pieces = await knowledge.recall('Ghostscript Larsen', by);
  assert.equal(pieces[0]?.id, range, 'line #3 votes for its range');
  assert.ok(pieces[0].lines.some((line) => line.seq === 3));
  const all = pieces.flatMap((piece) => [piece.id, ...piece.lines.map((line) => `#${line.seq}`)]);
  assert.ok(!all.some((id) => id.includes('000016-000030') || id === '#20'), `nothing of the routine range: ${all.join(', ')}`);
});

test('a matching line that is no chat line to show (a task line, a file name only) still lets its range come', async (t) => {
  const { knowledge, h, range } = await tagged(t);
  h.db.run(`UPDATE messages SET kind = 'task' WHERE conversation_id = ? AND seq = 3`, [h.chat.id]);
  const [first] = await knowledge.recall('Ghostscript Larsen', by);
  assert.equal(first?.id, range, 'line #3 still votes for its range');
  assert.ok(first.lines.length && !first.lines.some((line) => line.seq === 3), 'the range shows its other lines');
});

test('weighted chat search: my own lines only, rare words first', (t) => {
  const { h, say } = world(t);
  for (let i = 0; i < 25; i++) say(`the build is green again ${i}`);
  say('the notary rejected the signing certificate');
  say('build green, certificate fine');
  const other = h.chats.create({ agentIds: [], createdBy: 'human' });
  for (let i = 0; i < 5; i++) say(`notary certificate signing ${i}`, other.id);
  const found = new MessageRepo(h.db).weighted('notary certificate build', { memberId: 'ag_tom', limit: 5 });
  assert.match(found[0].message.body, /notary rejected/);
  assert.ok(found.every((hit) => hit.message.conversationId === h.chat.id), 'never a line of a chat I am not in');
  assert.equal(found[0].words, 2, 'the word in most of my lines does not count');
});

test('focus words: the rare ones, in reading order; fusion adds a second list\'s vote', () => {
  const counts: Record<string, number> = { invoice: 3, portal: 1, the: 0, again: 40 };
  assert.deepEqual(focusWords('the invoice portal again', (word) => counts[word] ?? 0, 100), ['invoice', 'portal']);
  const score = fuse([[{ piece: 'a', rank: 0 }, { piece: 'b', rank: 1 }], [{ piece: 'b', rank: 0 }]]);
  assert.ok(score.get('b')! > score.get('a')!);
});

test('recall leaves out pinned notes and always-on skills, and finds a skill\'s page', async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wf-skill-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(path.join(folder, 'SKILL.md'), '---\nname: autark\ndescription: The Autark app\n---\nHow the app works.');
  writeFileSync(path.join(folder, 'settings.md'), '---\ndescription: Where the colour theme and the window size are changed\n---\n# Settings\nOpen the settings page.');
  const always = mkdtempSync(path.join(os.tmpdir(), 'wf-skill-'));
  t.after(() => rmSync(always, { recursive: true, force: true }));
  writeFileSync(path.join(always, 'SKILL.md'), '---\nname: house\ndescription: The colour theme of the house\n---\nAlways on.');
  const infos = [
    { name: 'autark', path: folder, description: 'The Autark app', rev: '1', updatedAt: 0 },
    { name: 'house', path: always, description: 'The colour theme of the house', rev: '1', updatedAt: 0, always: true },
  ] as unknown as SkillInfo[];
  const pages = () => [{ skill: 'autark', name: 'settings', file: path.join(folder, 'settings.md') }];
  const { knowledge } = world(t, { list: () => infos, every: () => infos, pages });
  const note = knowledge.memoryWrite({ folder: 'agents/ag_tom', title: 'Colour theme', text: 'The colour theme is dark.' });
  knowledge.pin(note.path, true);
  const ids = (await knowledge.recall('change the colour theme', by)).map((piece) => piece.id);
  assert.equal(ids[0], 'skill:autark/settings');
  assert.ok(!ids.includes('skill:house') && !ids.some((id) => /colour-theme/.test(id)), `no always-on skill, no pinned note: ${ids.join(', ')}`);
  // A library that lists no pages has no knowledge.open for one either: the skill comes, never a page that would not open.
  const before = (await world(t, { list: () => infos, every: () => infos }).knowledge.recall('change the colour theme', by)).map((piece) => piece.id);
  assert.equal(before[0], 'skill:autark');
  assert.ok(!before.some((id) => id.includes('/')), `no page without SkillService.pages: ${before.join(', ')}`);
});

// Part #4 of 2.1.89 (skill system): my notepad's pages of a built-in skill live in a folder beside no SKILL.md; SkillService.pages
// lists them, nearest copy first. Without pages() the folder scan stands in and cannot see them.
test('a routed skill\'s pages come from SkillService.pages: a notepad page beside no SKILL.md is found', async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'wf-skill-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(path.join(folder, 'SKILL.md'), '---\nname: autark\ndescription: The Autark app\n---\nHow the app works.');
  const notepad = path.join(folder, '..', `${path.basename(folder)}-notepad`, 'autark');
  mkdirSync(notepad, { recursive: true });
  t.after(() => rmSync(path.dirname(notepad), { recursive: true, force: true }));
  writeFileSync(path.join(notepad, 'installer.md'), '# Installer\nThe Windows installer needs the notarised build first.');
  const infos = [{ name: 'autark', path: folder, description: 'The Autark app', rev: '1', updatedAt: 0 }] as unknown as SkillInfo[];
  const asked: string[] = [];
  const pages = (name: string, viewerId: string) => {
    asked.push(`${name} ${viewerId}`);
    return [{ skill: 'autark', name: 'installer', file: path.join(notepad, 'installer.md'), description: 'My notes on the Windows installer' }];
  };
  const listed = world(t, { list: () => infos, every: () => infos, pages });
  assert.ok((await listed.knowledge.search('Windows installer', 5, by)).some((hit) => hit.id === 'skill:autark/installer'));
  assert.equal((await listed.knowledge.recall('the Windows installer is not notarised', by))[0]?.id, 'skill:autark/installer');
  assert.ok(asked.includes('autark ag_tom'));
  const scanned = world(t, { list: () => infos, every: () => infos });
  assert.ok(!(await scanned.knowledge.search('Windows installer', 5, by)).some((hit) => hit.id === 'skill:autark/installer'), 'the folder scan cannot see it');
});

test('a fresh start shows recalled pieces whole under their header, never a line the turn shows already', async (t) => {
  const { h, services, range } = await tagged(t);
  const lines = services.chats.messages(h.chat.id, { limit: 40 });
  const line = (seq: number) => lines.find((message) => message.seq === seq)!;
  const piece = (seq: number) => ({ messageId: line(seq).id, conversationId: h.chat.id, seq });
  const text = freshText(freshStart(services, {
    agentId: 'ag_tom', thread: MAIN_THREAD, given: [line(5).id],
    recalled: [
      { id: range, kind: 'range', title: 'Invoices go out as PDF/A', text: 'The portal refused a plain PDF.', lines: [{ ...piece(3), key: true }, piece(5)], score: 1 },
      { id: `chat:${h.chat.id}:5`, kind: 'line', title: 'chat line #5', text: '', lines: [piece(5)], score: 0.5 },
    ],
  }));
  assert.ok(text.includes(RECALLED_HEADER));
  assert.match(text, new RegExp(`${range} Invoices go out as PDF/A — The portal refused a plain PDF\\.`));
  assert.ok(text.includes('END-OF-LINE'), 'the key line stands whole, past the old 300 characters');
  assert.ok(!text.includes('invoice step 5'), 'a line the turn shows already is left out, and so is a lone piece of it');
  const plain = freshText(freshStart(services, { agentId: 'ag_tom', thread: MAIN_THREAD, focus: 'Ghostscript' }));
  assert.match(plain, /Older lines that may belong to this/, 'without recall the plain search stands in');
  for (const recalled of [[], [{ id: `chat:${h.chat.id}:5`, kind: 'line' as const, title: 'chat line #5', text: '', lines: [piece(5)], score: 1 }]]) {
    const none = freshText(freshStart(services, { agentId: 'ag_tom', thread: MAIN_THREAD, focus: 'Ghostscript', given: [line(5).id], recalled }));
    assert.match(none, /Older lines that may belong to this/, `recall that brings nothing new (${recalled.length} pieces) leaves it to the plain search`);
  }
  // Recall finds RECALL_FETCH pieces: the person's new line (shown, it matches its own words best) takes no place of the five.
  const many = freshText(freshStart(services, {
    agentId: 'ag_tom', thread: MAIN_THREAD, given: [line(5).id],
    recalled: [5, 6, 7, 8, 9, 10, 11, 12].map((seq) => ({ id: `chat:${h.chat.id}:${seq}`, kind: 'line' as const, title: `chat line #${seq}`, text: '', lines: [piece(seq)], score: 1 / seq })),
  }));
  const steps = [...many.matchAll(/invoice step (\d+)\b/g)].map((m) => Number(m[1])).filter((seq) => seq > 1); // 1: the chat's name in each label
  assert.deepEqual(steps, [6, 7, 8, 9, 10], 'five pieces, the shown line skipped');
});

test('recalled pieces keep to the budget: a line cut short says so, and a piece dropped for room leaves its lines to a later one', (t) => {
  const { h, services, say } = world(t);
  say('Reports of the week');
  const short = say('the short line X-RAY-7');
  const reports = [1, 2, 3, 4, 5, 6].map((n) => say(`long report ${n}: ${'every figure checked twice. '.repeat(50)}`));
  const at = (message: typeof short) => ({ messageId: message.id, conversationId: h.chat.id, seq: message.seq });
  const range = (n: number, lines: Array<ReturnType<typeof at>>) => ({ id: `note:r${n}`, kind: 'range' as const, title: `Reports ${n}`, text: '', lines, score: 1 });
  const text = freshText(freshStart(services, { agentId: 'ag_tom', thread: MAIN_THREAD, recalled: [
    ...[0, 1, 2, 3].map((i) => range(i, [at(reports[i])])),
    range(4, [at(short), at(reports[4]), at(reports[5])]), // a fifth full piece passes RECALL_CHARS
    { id: `chat:${h.chat.id}:${short.seq}`, kind: 'line' as const, title: '', text: '', lines: [at(short)], score: 0.5 },
  ] }));
  assert.ok([1, 2, 3, 4].every((n) => text.includes(`long report ${n}:`)) && !text.includes('long report 5'), 'four full pieces fit, the fifth does not');
  assert.match(text, new RegExp(`\\[shortened – restore: ${h.chat.id} #${reports[0].seq}\\]`), 'a line cut short says so');
  assert.ok(text.includes('X-RAY-7'), 'the dropped piece\'s short line still comes on its own');
});

test('a turn waits for recall at most RECALL_WAIT; then the plain search stands in', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const warned: string[] = [];
  const slow = { knowledge: { recall: () => new Promise(() => {}) }, log: { warn: (text: string) => warned.push(text) } } as unknown as RuntimeServices;
  const waiting = recallFor(slow, { focus: 'the invoice', agent: { id: 'ag_tom' } } as never);
  t.mock.timers.tick(RECALL_WAIT);
  assert.equal(await waiting, undefined);
  assert.match(warned[0] ?? '', /took too long/);
  const quick = { knowledge: { recall: async () => [] }, log: { warn() {} } } as unknown as RuntimeServices;
  assert.deepEqual(await recallFor(quick, { focus: 'the invoice', agent: { id: 'ag_tom' } } as never), []);
});
