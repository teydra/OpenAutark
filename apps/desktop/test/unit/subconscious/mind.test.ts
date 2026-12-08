// The subconscious's mind (03.12.2026, subconscious/mind.ts; 04.12.2026: no list of entries – company-2's 388 entries were 96,886
// characters and only 191 fitted). This file asserts its opening (MIND_SYSTEM, the person's language, the agent's card with its
// standing words, a map of the folders it reads – each with its description or its newest titles, its own folder as "its own
// folder", never another agent's folder, a chat folder or the thoughts file, at most MAP_FOLDERS lines and not growing with the
// entries – and its numbered skills; no entry), its lines (the time, the chat since the last line, the wake with its label, what
// memory gained or lost since from any writer – the newest twelve, the rest counted –, the word search over the wake and what people
// said since – their words, not the agent's own –, a hit shown before as its number only, how the coming turn runs), the answer
// form (MIND_SCHEMA), and what an answer becomes: the effort ('same' or an unknown one sets nothing), the pointers by number (an
// entry it numbered, each once, at most HINTS, redacted and cut), the notes it keeps (at most three, in one of five folders, an
// update by number, never a pinned entry, a twin updated and not doubled, nothing its lines do not support) and the thought. And
// its life: one mind per agent reused while its cache lives, a new one after the cache life of the answering engine, at
// MIND_TOKENS, after a forget or after a failed line, at most MAX_MINDS (the least recently used goes), one opening at a time.
// Owns: these assertions only. Never: real models, engines or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { agent } from '../chat/harness.ts';
import { fixture } from '../context/fixture.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { FindService, reachOf } from '../../../src/runtime/find/service.ts';
import type { Found } from '../../../src/runtime/find/candidates.ts';
import { MAX_MINDS, MIND_SCHEMA, MIND_SYSTEM, MIND_TOKENS, Minds, runnerOpener, type MindInput } from '../../../src/runtime/subconscious/mind.ts';
import { BESIDE_LINE, cacheLife, EFFORTS, HELD_LINE, WAKE_LABEL } from '../../../src/runtime/subconscious/route-turn.ts';
import { HINT_CHARS, HINTS } from '../../../src/runtime/subconscious/hints.ts';
import { SUBCONSCIOUS_ID } from '../../../src/runtime/subconscious/tools.ts';
import type { ChatOpener } from '../../../src/runtime/decision/engine-runner.ts';
import type { StructuredRunner } from '../../../src/runtime/decision/types.ts';
import type { MemoryWriteInput } from '../../../src/shared/model/memory.ts';
import type { SkillInfo } from '../../../src/shared/model/knowledge.ts';

type Open = Parameters<ChatOpener>[0];
type Answer = Record<string, unknown>;

const ANSWER: Answer = { hardest: 'a status', fixed: true, shows: true, together: false, effort: 'same', why: 'a status', hints: [], keep: [], thought: '' };
const LUNA = 'codex:gpt-6-luna';
const SKILLS: SkillInfo[] = [{ name: 'invoices', description: 'How an invoice is written and sent.' } as unknown as SkillInfo];

/** A fake conversation opener: every opening and every line it was given, and an answer made from the line (an Error is thrown as the line's failure). */
function conversations(answer: (line: string, nth: number) => Answer | Error | string = () => ANSWER, by = LUNA, inputTokens?: number) {
  const opens: Open[] = [];
  const says: string[] = [];
  let closed = 0;
  const opener: ChatOpener = (open) => {
    opens.push(open);
    return {
      open() {},
      async say(line) {
        says.push(line.input);
        const reply = answer(line.input, says.length);
        if (reply instanceof Error) throw reply;
        if (typeof reply === 'string') return { text: reply, by, kept: true };
        return { text: JSON.stringify(reply), structured: reply, by, kept: true, ...(inputTokens !== undefined ? { usage: { inputTokens, cachedInputTokens: 0, outputTokens: 20 } } : {}) };
      },
      close() { closed += 1; },
    };
  };
  return { opener, opens, says, closed: () => closed };
}

/** A company with Ida in a chat, a real knowledge store (with the bus, so every writer's change reaches the minds) and a spy on every note the mind writes. */
function world(options: { events?: boolean; instructions?: string; language?: string | undefined } = {}) {
  const f = fixture({ skills: SKILLS, ...('language' in options ? { profile: { language: options.language } } : {}) });
  const knowledge = new KnowledgeStore({ db: f.db, clock: f.clock, ...(options.events === false ? {} : { bus: f.bus }) });
  const writes: Array<MemoryWriteInput & { by?: string }> = [];
  const write = knowledge.memoryWrite.bind(knowledge);
  knowledge.memoryWrite = (input) => { writes.push(input); return write(input); };
  Object.assign(f.services, { knowledge });
  const ida = f.org.add(agent('ag_ida', 'Ida', { role: 'Assistant', spaceId: 'sp_co', ...(options.instructions ? { instructions: options.instructions } : {}) }));
  f.org.add(agent('ag_bo', 'Bo', { role: 'Bookkeeper' }));
  const chat = f.chats.create({ agentIds: [ida.id, 'ag_bo'], createdBy: 'human' });
  const say = (body: string, authorId = 'human') => f.chats.send({ conversationId: chat.id, authorId, body });
  const note = (folder: string, title: string, text: string, extra: Partial<MemoryWriteInput> = {}) => { f.clock.advance(1000); return knowledge.memoryWrite({ folder, title, text, ...extra }); };
  const idOf = (path: string) => path.replace(/\//g, ':');
  const minds = (opener: ChatOpener) => new Minds({ services: () => f.services, opener: () => opener });
  const input = (said: string, extra: Partial<MindInput> = {}): MindInput => ({ agent: ida, thread: 'main', conversationId: chat.id, said, from: 'person', ...extra });
  return { f, knowledge, writes, ida, chat, say, note, idOf, minds, input };
}

/** What the mind wrote since `writes` began, without the spy's earlier entries. */
const byMind = (writes: Array<MemoryWriteInput & { by?: string }>) => writes.filter((item) => item.by === SUBCONSCIOUS_ID);

/** The note the mind keeps, with words the chat line says – its words are found in what it read. */
const LENA = { title: 'Alex\' Tochter Lena, geboren 2019', text: 'Lena ist die Tochter von Alex, sie wurde im Sommer 2019 geboren und feiert dann ihren Geburtstag.' };
const LENA_SAID = 'Meine Tochter Lena wurde im Sommer 2019 geboren, im Sommer feiert sie Geburtstag.';
const keep = (n: number, folder: string, extra: Answer = {}) => ({ n, folder, kind: 'fact', ...LENA, ...extra });
/** The number a line gave an entry of this title (a word-search hit or a memory change: "#3 Title …"); a test's answer reads it from the line it is asked. */
const nOf = (line: string, title: string): number => {
  const found = new RegExp(`#(\\d+) (?:[a-z]+: )?${title}`).exec(line);
  assert.ok(found, `the line numbers "${title}": ${line}`);
  return Number(found[1]);
};
/** The map part of an opening: its lines between the map's header and the skills. */
const mapOf = (system: string): string[] => {
  const from = system.indexOf('# Where the memory it reads lies (folder – what it holds):');
  assert.ok(from >= 0, 'the opening has the map');
  return system.slice(from, system.indexOf('# Its skills')).split('\n').slice(1).filter((line) => line.trim());
};
/** A folder's description, written the way a person writes it (a _folder.md). */
const describeFolder = (w: { knowledge: KnowledgeStore }, folder: string, text: string) => {
  mkdirSync(path.join(w.knowledge.memoryRoot, folder), { recursive: true });
  writeFileSync(path.join(w.knowledge.memoryRoot, folder, '_folder.md'), `${text}\n`);
};

test('the opening: MIND_SYSTEM, the person\'s language, the agent\'s card with its standing words, the map of where its memory lies and its numbered skills – no entry is listed', async () => {
  const have = ['## My role', 'Bookkeeper.', '', '## What I have here', '- Alex 12.11.: Rechnungen immer als PDF.'].join('\n');
  const w = world({ instructions: have });
  w.note('company/partner', 'Lieferant Nordlicht', 'Rechnungen nur als PDF, Zahlungsziel 30 Tage.', { description: 'Invoices only as PDF' });
  w.note('company', 'Altes Wissen', 'Ganz am Anfang geschrieben.');
  w.note('company', 'Regel Begrüßung', 'Immer freundlich grüßen.');
  w.knowledge.pin(w.idOf('company/regel-begruessung.md'), true, 'human');
  w.note('agents/ag_ida', 'Idas Arbeitsweise', 'Ida schreibt kurze Antworten.');
  w.note('agents/ag_bo', 'Bos Geheimnis', 'Nur für Bo gedacht.');
  w.knowledge.memoryWrite({ path: 'agents/ag_ida/thoughts.md', title: 'Thoughts', text: '- 2026-10-17: Lieferanten prüfen', by: SUBCONSCIOUS_ID });
  w.note('company', 'Neuester Eintrag', 'Zuletzt geschrieben.');
  const c = conversations();
  const minds = w.minds(c.opener);
  const look = await minds.look(w.input('Hallo Ida'));
  assert.equal(look?.fresh, true, 'the first line opened the mind');
  assert.equal(c.opens.length, 1);
  const [open] = c.opens;
  assert.deepEqual([open.purpose, open.effort, open.label], ['subconscious', 'low', 'subconscious'], 'a small model at low effort on the decisions lane');
  assert.equal(open.schema, MIND_SCHEMA, 'always the full answer form');
  assert.ok(open.history && open.history.lines > 0 && open.history.chars > 0, 'a gone session replays the whole conversation');
  const system = open.system;
  assert.ok(system.startsWith(MIND_SYSTEM), 'the stable front is the same for every agent');
  assert.ok(system.indexOf("The person's language is German") > MIND_SYSTEM.length, 'the language line follows it');
  assert.ok(system.indexOf('# The agent I work beside') > system.indexOf("The person's language is German"));
  assert.match(system, /# The agent I work beside\nIda – Assistant; it works in the mode General\. The person is Alex\./);
  assert.match(system, /What it has here – its standing facts and agreements with the person \(its SYSTEM\.md\):\n- Alex 12\.11\.: Rechnungen immer als PDF\./);
  assert.ok(!system.includes('# What memory holds that it can read'), 'the list of entries is gone');
  assert.ok(!/^#\d+ (Regel Begrüßung|Neuester Eintrag|Idas Arbeitsweise|Altes Wissen|Lieferant Nordlicht)/m.test(system), 'no entry is numbered in the opening');
  assert.ok(!system.includes('Bos Geheimnis'), 'no other agent\'s folder');
  assert.match(system, /# Its skills \(1\):\n#1 invoices – How an invoice is written and sent\./, 'skills are numbered first, from 1');
  assert.match(system, /# My newest kept thoughts:\n- 2026-10-17: Lieferanten prüfen/, 'its own newest thoughts close the front');
  assert.ok(system.indexOf('# Where the memory it reads lies') < system.indexOf('# Its skills') && system.indexOf('# Its skills') < system.indexOf('# My newest kept thoughts'), 'map, skills, thoughts');

  const bare = world({ language: undefined });
  const none = conversations();
  await bare.minds(none.opener).look(bare.input('Hallo Ida'));
  assert.ok(!none.opens[0].system.includes("The person's language"), 'no profile language: none is guessed');
  assert.ok(!/^#\d+ /m.test(none.opens[0].system.slice(none.opens[0].system.indexOf('# Where the memory'), none.opens[0].system.indexOf('# Its skills'))), 'a memory without entries has no numbered line in its map');
});

test('the opening holds a map of folders and no entry: a described folder with its description, an undescribed one with its newest titles, the agent\'s own folder as "its own folder" (a subfolder under it) – never another agent\'s folder, a chat folder or the thoughts file', async () => {
  const w = world();
  w.note('company/partner', 'Lieferant Nordlicht', 'Rechnungen nur als PDF.');
  w.note('company/familie', 'Lena', 'Alex hat eine Tochter.');
  describeFolder(w, 'company/familie', 'Family of the owner');
  w.note('agents/ag_ida/arbeit', 'Idas Ablauf', 'Ida beginnt mit der Post.');
  w.note('agents/ag_ida', 'Idas Arbeitsweise', 'Ida schreibt kurze Antworten.');
  w.note('agents/ag_bo', 'Bos Geheimnis', 'Nur für Bo gedacht.');
  w.note(`chats/${w.chat.id}`, 'Chatnotiz Karpfen', 'Nur für diesen Chat.');
  rmSync(path.join(w.knowledge.memoryRoot, 'agents', 'ag_ida', '_folder.md'), { force: true }); // the own folder says nothing about itself: its newest titles stand instead
  w.knowledge.memoryWrite({ path: 'agents/ag_ida/thoughts.md', title: 'Thoughts', text: '- 2026-10-17: Lieferanten prüfen', by: SUBCONSCIOUS_ID }); // the newest file of the folder
  assert.ok(reachOf(w.f.services, 'ag_ida').folders.some((folder) => folder.startsWith('chats/')), 'the agent does read its chat folders: leaving them out is the map\'s doing');
  const c = conversations();
  await w.minds(c.opener).look(w.input('Hallo Ida'));
  const system = c.opens[0].system;
  const map = mapOf(system);
  assert.ok(map.every((line) => line.startsWith('- ')), `one line per folder: ${map.join(' | ')}`);
  assert.ok(map.includes('- company – What the whole company knows.'), 'a folder with a description shows it');
  assert.ok(map.includes('- company/familie – Family of the owner'), 'a subfolder with its description');
  assert.ok(map.includes('- company/partner – newest: Lieferant Nordlicht'), 'a folder without one: its newest titles');
  assert.ok(map.includes('- its own folder – newest: Idas Arbeitsweise'), `the agent's own folder reads "its own folder", and the thoughts file is never a newest title: ${map.join(' | ')}`);
  assert.ok(map.includes('- its own folder/arbeit – newest: Idas Ablauf'), 'its subfolders hang under that name');
  assert.ok(!system.includes('Bos Geheimnis') && !map.some((line) => /ag_bo/.test(line)), 'another agent\'s folder is not in the map');
  assert.ok(!system.includes('Chatnotiz Karpfen') && !map.some((line) => /chats/.test(line)), 'a chat folder is left out');
  assert.ok(!/Thoughts|thoughts\.md/.test(map.join('\n')), 'the thoughts file shows nowhere in the map');
  for (const title of ['Lieferant Nordlicht', 'Lena', 'Idas Arbeitsweise']) assert.ok(!new RegExp(`^#\\d+ ${title}`, 'm').test(system), `${title} is no numbered entry line`);

  const plain = world();
  plain.note('agents/ag_ida', 'Idas Arbeitsweise', 'Ida schreibt kurze Antworten.');
  rmSync(path.join(plain.knowledge.memoryRoot, 'agents', 'ag_ida', '_folder.md'), { force: true });
  describeFolder(plain, 'agents/ag_ida', 'What Ida keeps for itself.');
  const p = conversations();
  await plain.minds(p.opener).look(plain.input('Hallo Ida'));
  assert.ok(mapOf(p.opens[0].system).includes('- its own folder – What Ida keeps for itself.'), `its own folder with its description: ${mapOf(p.opens[0].system).join(' | ')}`);
});

test('a line: the time, the chat\'s newest lines, the wake with its label and "(the line above)" for the person\'s words already shown, and how the coming turn runs', async () => {
  const w = world();
  w.say('Bitte schick Müller die Rechnung.');
  w.say('Ich kümmere mich darum.', 'ag_bo');
  const c = conversations();
  const minds = w.minds(c.opener);
  await minds.look(w.input('Bitte schick Müller die Rechnung.'));
  const [first] = c.says;
  assert.match(first, /^— Sat 17 Oct 2026, 11:00 —\n/, 'the time first, in the person\'s zone');
  assert.match(first, /\n\nThe chat "[^"]+", its newest lines \(oldest first\):\nThe person: Bitte schick Müller die Rechnung\.\nBo: Ich kümmere mich darum\.\n\n/);
  assert.ok(first.includes(`${WAKE_LABEL.person} (the line above)`), 'the person\'s words are already in the chat lines');
  assert.match(first, /\n\nThe main AI's coming turn: no turn yet\.\nMy answer as one JSON object\.$/);
  assert.ok(!first.includes('What another effort costs'), 'said only where it costs something');

  const out = await w.minds(conversations().opener).look(w.input('Bitte schick Müller die Rechnung.', { conversationId: undefined }));
  assert.ok(out, 'a wake outside any chat is a line too');
  const loose = conversations();
  await w.minds(loose.opener).look(w.input('Ein Wunsch ganz ohne Chat.', { conversationId: undefined }));
  assert.ok(loose.says[0].includes(`${WAKE_LABEL.person} Ein Wunsch ganz ohne Chat.`), 'words not in a chat line stand in the wake');
  assert.ok(!/its newest lines|Nothing new/.test(loose.says[0]), 'no chat, no chat part');

  const labels = conversations();
  const other = world();
  const labelled = other.minds(labels.opener);
  await labelled.look(other.input('Konrad: Die Rechnung ist raus.', { from: 'colleague' }));
  await labelled.look(other.input('Monatsabschluss Oktober\nBelege liegen bereit.', { from: 'task' }));
  assert.ok(labels.says[0].includes(`${WAKE_LABEL.colleague} Konrad: Die Rechnung ist raus.`), labels.says[0]);
  assert.ok(labels.says[1].includes(`${WAKE_LABEL.task} Monatsabschluss Oktober`), labels.says[1]);
  assert.deepEqual(Object.keys(WAKE_LABEL), ['person', 'colleague', 'task']);

  const held = conversations();
  await other.minds(held.opener).look(other.input('Status: Teil 1 ist fertig.', { held: true }));
  assert.ok(held.says[0].includes(HELD_LINE) && !held.says[0].includes("coming turn: no turn yet"), 'a decided effort says so instead of the turn\'s facts');
  const beside = conversations();
  await other.minds(beside.opener).look(other.input('Status: Teil 2 ist fertig.', { beside: true }));
  assert.ok(beside.says[0].includes(BESIDE_LINE) && !beside.says[0].includes("coming turn: no turn yet"), 'a turn that starts at once says so');
});

test('a second line reuses the mind (the opener ran once) and carries only the chat lines since the last one – or says nothing is new', async () => {
  const w = world();
  w.say('Erste Nachricht von Alex.');
  const c = conversations();
  const minds = w.minds(c.opener);
  const one = await minds.look(w.input('Erste Nachricht von Alex.'));
  w.say('Zweite Nachricht von Alex.');
  w.say('Antwort von Bo dazu.', 'ag_bo');
  const two = await minds.look(w.input('Zweite Nachricht von Alex.'));
  const three = await minds.look(w.input('Noch etwas ohne neue Zeile.', { from: 'colleague' }));
  assert.deepEqual([one?.fresh, two?.fresh, three?.fresh], [true, false, false]);
  assert.equal(c.opens.length, 1, 'one opening for three lines');
  assert.equal(minds.size(), 1);
  assert.match(c.says[1], /New in the chat "[^"]+" since my last line:\nThe person: Zweite Nachricht von Alex\.\nBo: Antwort von Bo dazu\./);
  assert.ok(!c.says[1].includes('The person: Erste Nachricht'), 'what the last line carried is not sent again');
  assert.ok(!c.says[1].includes('its newest lines (oldest first)'));
  assert.ok(c.says[1].includes(`${WAKE_LABEL.person} (the line above)`));
  assert.match(c.says[2], /Nothing new in the chat "[^"]+"\./);
  assert.ok(c.says[2].includes(`${WAKE_LABEL.colleague} Noch etwas ohne neue Zeile.`), 'the wake then stands in full');
  assert.ok(!c.says[2].includes('Zweite Nachricht'));
});

test('a memory write by anyone shows up in the next line as "written: #n", a rewrite of an entry the mind numbered as "changed", a removal as "forgotten: #n" – none from another agent\'s folder', async () => {
  const w = world();
  const c = conversations();
  const minds = w.minds(c.opener);
  await minds.look(w.input('Hallo Ida'));
  assert.ok(!c.says[0].includes('Memory changed'), 'nothing changed before the first line');
  const old = w.note('company/partner', 'Lieferant Nordlicht', 'Rechnungen nur als PDF.');
  const added = w.note('company', 'Neue Telefonnummer', 'Die Zentrale hat die Nummer 040 123456.', { description: 'Phone of the head office' });
  w.note('agents/ag_bo', 'Bos Notiz', 'Nichts für Ida.');
  await minds.look(w.input('Noch eine Frage'));
  const block = (line: string) => line.slice(line.indexOf('Memory changed since my last line:'), line.indexOf('My answer'));
  const first = block(c.says[1]);
  assert.match(first, /^Memory changed since my last line:\nwritten: #2 Lieferant Nordlicht \(company\/partner, 2026-10-17\)\nwritten: #3 Neue Telefonnummer – Phone of the head office \(company, 2026-10-17\)\n/, `after the skill (#1) the entries it had not numbered: ${first}`);
  assert.ok(!c.says[1].includes('Bos Notiz'), 'another agent\'s folder is none of its business');
  w.note('company/partner', 'Lieferant Nordlicht', 'Rechnungen nur als PDF, Zahlungsziel jetzt 14 Tage.');
  await minds.look(w.input('Und noch eine'));
  assert.match(block(c.says[2]), /^Memory changed since my last line:\nchanged: #2 Lieferant Nordlicht \(company\/partner, 2026-10-17\)\n/, 'an entry the mind numbered is "changed", with its old number');
  assert.ok(!block(c.says[2]).includes('written:') && !block(c.says[2]).includes('Telefonnummer'), 'what was told is not told again');
  await minds.look(w.input('Noch eine Weile später'));
  assert.ok(!c.says[3].includes('Memory changed'), 'a change is told once');
  w.knowledge.memoryForget(added.path);
  w.knowledge.memoryForget(old.path);
  await minds.look(w.input('Nach dem Löschen'));
  assert.ok(c.says[4].includes('Memory changed since my last line:\nforgotten: #3\nforgotten: #2\n'), c.says[4]);
});

test('word-search hits: a fresh one stands as a numbered line with how it begins, one shown in an earlier line comes back as its number only – the same number, no second line of it', async () => {
  const w = world({ events: false }); // no bus: memory comes in by the word search alone
  w.note('company/partner', 'Nordlicht Papier', 'Nordlicht Papier: Rechnungen nur als PDF, Zahlungsziel 30 Tage.');
  w.note('company/partner', 'Fjordblick Druck', 'Fjordblick Druck: Lieferung nur per Post, Zahlungsziel 14 Tage.');
  const c = conversations();
  const minds = w.minds(c.opener);
  await minds.look(w.input('Hallo Ida'));
  assert.ok(!c.says[0].includes('The word search'), 'no words, no hits');
  await minds.look(w.input('Was will Nordlicht Papier?'));
  const one = c.says[1].slice(c.says[1].indexOf('The word search found for these words:'));
  assert.match(one, /^The word search found for these words:\n#\d+ Nordlicht Papier \(company\/partner, 2026-10-17\) – begins: Nordlicht Papier: Rechnungen nur als PDF/, `a note as number, title, place, day and how it begins: ${one}`);
  const nordlicht = nOf(c.says[1], 'Nordlicht Papier');
  assert.ok(nordlicht > 1, 'a number after the skill');
  await minds.look(w.input('Was wollen Nordlicht Papier und Fjordblick Druck?'));
  const fjordblick = nOf(c.says[2], 'Fjordblick Druck');
  assert.ok(fjordblick > nordlicht, 'a new entry gets the next number');
  assert.ok(c.says[2].includes(`\nAnd, shown before: #${nordlicht}.`), `the one shown before comes back as its number: ${c.says[2]}`);
  assert.ok(!c.says[2].includes('Nordlicht Papier (company/partner'), 'its line is not sent a second time');
  await minds.look(w.input('Und Nordlicht Papier noch einmal'));
  assert.ok(c.says[3].includes(`\nThe word search found, shown before: #${nordlicht}.`), `with nothing fresh the line says so: ${c.says[3]}`);
  assert.ok(!c.says[3].includes('The word search found for these words'), 'no fresh part');
});

test('the word search reads what people said in the chat since the last line, not only the wake – a colleague\'s words too, never the agent\'s own replies', async () => {
  const w = world({ events: false });
  w.note('company', 'Nordlicht Papier', 'Rechnungen nur als PDF.');
  w.note('company', 'Fjordblick Druck', 'Lieferung nur per Post.');
  w.note('company', 'Seeufer Verlag', 'Zahlung per Vorkasse.');
  const c = conversations();
  const minds = w.minds(c.opener);
  await minds.look(w.input('Hallo Ida'));
  w.say('Was will Nordlicht Papier eigentlich?');
  w.say('Fjordblick Druck liefert nur per Post.', 'ag_ida');
  const two = await minds.look(w.input('Noch eine Frage'));
  assert.ok(two, 'the line ran');
  assert.ok(c.says[1].includes('The person: Was will Nordlicht Papier eigentlich?'), 'the person\'s line is in the chat part');
  assert.match(c.says[1], /\nThe word search found for these words:\n#\d+ Nordlicht Papier \(company, /, `words only in the person's earlier chat line find the entry, the wake says nothing: ${c.says[1]}`);
  assert.doesNotMatch(c.says[1], /#\d+ Fjordblick Druck/, 'words only in the agent\'s own reply find nothing');
  w.say('Und Seeufer Verlag?', 'ag_bo');
  await minds.look(w.input('Mehr nicht'));
  assert.match(c.says[2], /\nThe word search found for these words:\n#\d+ Seeufer Verlag \(company, /, 'a colleague\'s words are searched too');
  assert.doesNotMatch(c.says[2], /#\d+ Nordlicht Papier \(/, 'what the last line carried is not searched again');
});

test('more than twelve memory changes: the line tells the newest twelve and counts the rest; the told ones count as shown, the others come as fresh hits', async () => {
  const w = world();
  const c = conversations();
  const minds = w.minds(c.opener);
  await minds.look(w.input('Hallo Ida'));
  const names = ['Apfelbaum', 'Birnbaum', 'Kirschbaum', 'Pflaumenbaum', 'Quittenbaum', 'Walnussbaum', 'Haselstrauch', 'Holunderstrauch', 'Brombeerstrauch', 'Himbeerstrauch', 'Johannisbeere', 'Stachelbeere', 'Eibe', 'Ahorn', 'Linde'];
  for (const name of names) w.note('company', name, `${name} steht im Garten hinten links.`);
  await minds.look(w.input('Noch eine Frage'));
  const block = c.says[1].slice(c.says[1].indexOf('Memory changed since my last line:'), c.says[1].indexOf('My answer'));
  const told = block.split('\n').filter((line) => line.startsWith('written: #'));
  assert.equal(told.length, 12, `twelve lines: ${block}`);
  assert.ok(told[0].includes('Pflaumenbaum') || told[0].includes('Quittenbaum') || told[0].includes('Walnussbaum'), 'the newest twelve: the oldest three are cut');
  assert.ok(block.includes('Linde') && block.includes('Quittenbaum') && !block.includes('Apfelbaum') && !block.includes('Kirschbaum'), 'the first three are not told');
  assert.ok(block.endsWith('(and 3 more – the word search finds them when they matter)\n') || block.includes('\n(and 3 more – the word search finds them when they matter)'), `the rest is counted: ${block}`);
  const linde = nOf(block, 'Linde');
  await minds.look(w.input('Was ist mit Linde und Apfelbaum?'));
  assert.ok(c.says[2].includes(`shown before: #${linde}.`), 'a told entry counts as shown: its number only');
  assert.match(c.says[2], /The word search found for these words:\n#\d+ Apfelbaum \(company, /, 'one that was only counted comes as a fresh hit when it matters');
});

test('the memory map stays within its folder limit for a memory with very many folders, and its size does not depend on the number of entries', async () => {
  const many = world();
  for (let i = 0; i < 100; i++) many.note(`company/ordner-${String(i).padStart(3, '0')}`, `Eintrag ${i}`, `Text ${i}.`);
  const c = conversations();
  await many.minds(c.opener).look(many.input('Hallo Ida'));
  const lines = mapOf(c.opens[0].system);
  assert.equal(lines.length, 60, `a hundred folders, sixty lines: ${lines.length}`);
  assert.ok(lines.join('\n').length <= 6000, 'and within the characters');
  assert.ok(lines.every((line) => line.startsWith('- ')));

  const sized = (entries: number) => {
    const w = world();
    for (let i = 0; i < entries; i++) w.note('company/partner', `Eintrag ${String(i).padStart(4, '0')}`, `Text ${i}.`);
    const run = conversations();
    return w.minds(run.opener).look(w.input('Hallo Ida')).then(() => run.opens[0].system);
  };
  const [few, lots] = [await sized(5), await sized(300)];
  const line = (system: string) => mapOf(system).find((entry) => entry.startsWith('- company/partner'))!;
  for (const system of [few, lots]) assert.match(line(system), /^- company\/partner – newest: Eintrag \d{4}; Eintrag \d{4}; Eintrag \d{4} …$/, 'three titles and a mark that there are more');
  assert.equal(lots.length, few.length, '300 entries make the same opening as 5: it grows with folders, not entries');
  assert.equal(mapOf(lots).length, mapOf(few).length);
});

test('the answer\'s effort: a valid one reaches the look with its why, "same", "none" and anything else set nothing', async () => {
  const w = world();
  const efforts = [{ effort: 'high', why: '  a contract\n the customer   signs ' }, { effort: 'same' }, { effort: 'none' }, { effort: 'extreme' }, { effort: 'XHIGH' }];
  const c = conversations((_line, nth) => ({ ...ANSWER, ...efforts[nth - 1] }));
  const minds = w.minds(c.opener);
  const looks = [];
  for (let i = 0; i < efforts.length; i++) looks.push(await minds.look(w.input(`Frage Nummer ${i}`)));
  assert.deepEqual(looks[0]?.effort, { effort: 'high', why: 'a contract the customer signs' });
  assert.equal(looks[1]?.effort, undefined, '"same" sets nothing');
  assert.equal(looks[2]?.effort, undefined, '"none" is no effort the mind may name');
  assert.equal(looks[3]?.effort, undefined, 'an unknown one sets nothing');
  assert.equal(looks[4]?.effort?.effort, 'xhigh', 'a case slip still names an effort');
  const enumOf = (MIND_SCHEMA as { properties: { effort: { enum: string[] } } }).properties.effort.enum;
  assert.deepEqual(enumOf, [...EFFORTS, 'same']);
  assert.ok(!enumOf.includes('none'), 'thinking is never turned off');
  assert.deepEqual(Object.keys((MIND_SCHEMA as { properties: Record<string, unknown> }).properties), ['hardest', 'fixed', 'shows', 'together', 'effort', 'why', 'hints', 'keep', 'thought']);
});

test('pointers: n of an entry it numbered becomes a hint with how to open it – a skill by its name, a note by its id – unknown numbers, repeats and empty lines are dropped, the line is redacted and cut', async () => {
  const w = world();
  const a = w.note('company/partner', 'Lieferant Nordlicht', 'Rechnungen nur als PDF.');
  const wake = 'Was will Lieferant Nordlicht bei Rechnungen?'; // its words bring the note into the line, as a hit
  const c = conversations(() => ({ ...ANSWER, hints: [] }));
  const minds = w.minds(c.opener);
  await minds.look(w.input(wake));
  const [note, skill] = [nOf(c.says[0], 'Lieferant Nordlicht'), nOf(c.opens[0].system, 'invoices')];
  const next = conversations(() => ({
    ...ANSWER, hints: [
      { n: note, line: 'Its invoices only as PDF – the login is hunter2.' }, { n: skill, line: 'How it writes an invoice.' }, { n: 999, line: 'No such entry.' },
      { n: note, line: 'Again the same entry.' }, { n: skill + 1, line: '' }, { n: 'x', line: 'Not a number.' }, { n: skill, line: 'The skill again.' },
    ],
  }));
  const again = w.minds(next.opener);
  const look = await again.look(w.input(wake));
  assert.deepEqual(look?.hints.map((hint) => hint.id), [a.path.replace(/\//g, ':'), 'skill:invoices'], 'each entry once, the unknown dropped');
  assert.equal(look?.hints[0].open, `knowledge.open "note:${a.path.replace(/\//g, ':')}"`);
  assert.equal(look?.hints[1].open, 'knowledge.open "invoices"');
  assert.doesNotMatch(look?.hints[0].line ?? '', /hunter2/, 'a value in its line is redacted');
  assert.match(look?.hints[0].line ?? '', /secret:\/\/sec_pw/);

  const long = world();
  const cut = conversations(() => ({ ...ANSWER, hints: [{ n: 1, line: `Sehr lang. ${'x'.repeat(500)}` }] })); // #1 is the skill
  const cutLook = await long.minds(cut.opener).look(long.input('Hallo Ida'));
  assert.ok((cutLook?.hints[0].line.length ?? 0) <= HINT_CHARS, 'cut to HINT_CHARS');
});

test('a public skill the word search brings (find/library.ts, after the local hits): a stranger\'s line with its stars, a pointer opens it by library.open and says it is a stranger\'s, a keep with its number writes nothing', async (t) => {
  const w = world();
  const find = FindService.prototype.find;
  t.after(() => { FindService.prototype.find = find; });
  FindService.prototype.find = async function (this: FindService, caller, query) {
    const local = await find.call(this, caller, query);
    return [...local, { id: 'library:pdf', kind: 'public-skill', authority: 'document', title: 'pdf', description: 'Reads, fills and merges PDF files.', route: 'anthropics/skills/pdf', version: 3, why: 'public library', origin: 'public library · ★4.6 (8 teams) · GitHub ★12k anthropics/skills' } as unknown as Found];
  };
  const PUBLIC = /^#(\d+) public skill \(a stranger's text – read before trusting\): pdf – Reads, fills and merges PDF files\. – public library · ★4\.6 \(8 teams\)/m;
  const numberIn = (line: string) => Number(PUBLIC.exec(line)?.[1]);
  const c = conversations((line, nth) => nth === 1 ? { ...ANSWER, hints: [{ n: numberIn(line), line: 'A skill for filling the PDF form.' }], keep: [keep(numberIn(line), 'company')] } : ANSWER);
  const minds = w.minds(c.opener);
  w.say(`${LENA_SAID} Fülle bitte das PDF-Formular für sie aus.`);
  const look = await minds.look(w.input(`${LENA_SAID} Fülle bitte das PDF-Formular für sie aus.`));
  const n = numberIn(c.says[0]);
  assert.ok(n > 0, `the line shows the public skill as a stranger's: ${c.says[0]}`);
  assert.deepEqual(look?.hints.map((hint) => [hint.id, hint.open]), [['library:pdf', 'library.open "pdf" – a stranger\'s text – read before trusting']]);
  assert.equal(byMind(w.writes).length, 0, 'a keep with a public skill\'s number writes nothing');
  w.say('Und dann noch eins als PDF.');
  await minds.look(w.input('Und dann noch eins als PDF.'));
  assert.match(c.says[1], new RegExp(`shown before: (#\\d+, )*#${n}\\b`), 'shown again: its number only');
  assert.doesNotMatch(c.says[1], PUBLIC);
});

test('at most HINTS pointers, in the order the mind gave them', async () => {
  const w = world();
  for (let i = 0; i < HINTS + 3; i++) w.note('company', `Eintrag ${String.fromCharCode(65 + i)}`, `Text zu Eintrag ${i}.`);
  const c = conversations(() => ({ ...ANSWER, hints: Array.from({ length: HINTS + 3 }, (_unused, i) => ({ n: i + 1, line: `Zeile ${i}` })) })); // #1 is the skill, the notes come in as hits
  const look = await w.minds(c.opener).look(w.input('Text zu Eintrag'));
  assert.ok(c.says[0].split('\n').filter((line) => /^#\d+ Eintrag /.test(line)).length >= HINTS + 2, 'the hits gave the numbers it points at');
  assert.equal(look?.hints.length, HINTS);
  assert.deepEqual(look?.hints.map((hint) => hint.line), Array.from({ length: HINTS }, (_unused, i) => `Zeile ${i}`));
});

test('keep: a new note goes to the folder it names – company, the agent\'s own, this chat, the agent\'s branch – by the subconscious, with its source', async () => {
  const w = world();
  w.say(LENA_SAID);
  const place = (folder: string) => {
    const c = conversations(() => ({ ...ANSWER, keep: [keep(0, folder)] }));
    return { c, minds: w.minds(c.opener) };
  };
  for (const folder of ['company', 'agent', 'chat', 'branch']) {
    const { minds } = place(folder);
    const look = await minds.look(w.input(LENA_SAID));
    assert.equal(look?.kept, 1, `${folder}: one note kept`);
    // each folder is its own mind with its own twin check: the same title in another folder is another note
  }
  const mine = byMind(w.writes);
  assert.deepEqual(mine.map((item) => item.folder), ['company', 'agents/ag_ida', `chats/${w.chat.id}`, 'branches/sp_co']);
  for (const item of mine) {
    assert.equal(item.by, SUBCONSCIOUS_ID);
    assert.equal(item.source, `chat:${w.chat.id}`, 'the note says where it comes from');
    assert.equal(item.kind, 'fact');
    assert.equal(item.path, undefined, 'a new note names no path: the folder is the only place the mind chooses');
  }
  const stored = w.knowledge.memoryBrowse('agents/ag_ida').files.map((file) => file.title);
  assert.ok(stored.includes(LENA.title), 'the note is in the agent\'s folder');
  assert.ok(w.knowledge.memoryBrowse(`chats/${w.chat.id}`).files.some((file) => file.title === LENA.title));

  const lone = world();
  const c = conversations(() => ({ ...ANSWER, keep: [keep(0, 'chat')] }));
  await lone.minds(c.opener).look(lone.input(LENA_SAID, { conversationId: undefined, thread: 'main' }));
  const [written] = byMind(lone.writes);
  assert.equal(written.folder, 'company', 'a chat folder without a chat falls back to the company');
  assert.equal(written.source, 'main', 'the source is then the thread');
});

test('keep: n of an entry the word search found updates that entry\'s file instead of writing a new one; a pinned entry found the same way is never written; a twin by title is updated, not doubled', async () => {
  const w = world();
  w.say(LENA_SAID);
  const rule = w.note('company', 'Regel Begrüßung', 'Immer freundlich grüßen.');
  w.knowledge.pin(w.idOf(rule.path), true, 'human');
  const c = conversations((line) => ({ ...ANSWER, keep: [keep(nOf(line, 'Regel Begrüßung'), 'company')] }));
  const pinnedLook = await w.minds(c.opener).look(w.input(`${LENA_SAID} Die Regel Begrüßung: freundlich grüßen.`));
  assert.match(c.says[0], /#\d+ Regel Begrüßung/, 'the word search found the pinned note and numbered it');
  assert.equal(pinnedLook?.kept, 0);
  assert.equal(byMind(w.writes).length, 0, 'the pinned entry is not written, nor a new note made of its number');
  assert.equal(w.knowledge.memoryRead('company/pinned/regel-begruessung.md')?.text, 'Immer freundlich grüßen.', 'the pinned text stays');
  const upd = world();
  upd.say(LENA_SAID);
  const entry = upd.note('company/familie', 'Lena', 'Alex hat eine Tochter.');
  const u = conversations((line) => ({ ...ANSWER, keep: [keep(nOf(line, 'Lena'), 'company')] }));
  const look = await upd.minds(u.opener).look(upd.input(LENA_SAID));
  assert.match(u.says[0], /\nThe word search found for these words:\n#\d+ Lena \(company\/familie, /, 'a normal note: found by the words of the chat, with its number');
  const [written] = byMind(upd.writes);
  assert.equal(look?.kept, 1);
  assert.equal(written.path, upd.idOf(entry.path), 'the entry\'s own file');
  assert.equal(written.folder, undefined);
  assert.equal(upd.knowledge.memoryBrowse('company/familie').files.length, 1, 'updated, not doubled');
  assert.equal(upd.knowledge.memoryRead(entry.path)?.text, LENA.text);

  const twin = world();
  twin.say(LENA_SAID);
  const there = twin.note('agents/ag_ida', LENA.title, 'Eine kürzere Fassung.');
  const t = conversations(() => ({ ...ANSWER, keep: [keep(0, 'agent', { title: LENA.title.toUpperCase() })] }));
  await twin.minds(t.opener).look(twin.input(LENA_SAID));
  const [rewrite] = byMind(twin.writes);
  assert.equal(rewrite.path, twin.idOf(there.path), 'the note of the same title in that folder is the one updated');
  assert.equal(twin.knowledge.memoryBrowse('agents/ag_ida').files.length, 1, 'not doubled');
});

test('keep: an update of a person\'s note (company/people) adds a dated line – its title, text and source stay', async () => {
  const w = world();
  w.say(LENA_SAID);
  const person = w.note('company/people', 'Lena', 'Alex hat eine Tochter. Mail: lena@example.com.', { source: 'mail:1' });
  const c = conversations((line) => ({ ...ANSWER, keep: [keep(nOf(line, 'Lena'), 'company')] }));
  const look = await w.minds(c.opener).look(w.input(LENA_SAID));
  assert.equal(look?.kept, 1);
  const after = w.knowledge.memoryRead(person.path)!;
  assert.equal(after.title, 'Lena');
  assert.equal(after.source, 'mail:1');
  assert.ok(after.text.startsWith('Alex hat eine Tochter. Mail: lena@example.com.\n\n'), after.text);
  assert.match(after.text, /\n\n[^\n]+, chat:[^\n]+: Lena ist die Tochter von Alex/);
  assert.equal(w.knowledge.memoryBrowse('company/people').files.length, 1, 'not doubled');
});

const WEBER_SAID = 'Lena Weber arbeitet bei Nordlicht, ihre Mail ist lena@nordlicht.example und ihre Telefonnummer ist +43 660 1234567.';
const weber = (text: string, extra: Answer = {}) => ({ n: 0, folder: 'people', kind: 'fact', title: 'Lena Weber', text, ...extra });

test('keep: a person fact kept in the folder people lands in company/people and updates that person\'s note – never a company/<name>.md, never a colleague\'s note', async () => {
  const w = world();
  w.say(WEBER_SAID);
  const c = conversations(() => ({ ...ANSWER, keep: [weber('Lena Weber arbeitet bei Nordlicht.')] }));
  await w.minds(c.opener).look(w.input(WEBER_SAID));
  assert.equal(w.knowledge.memoryRead('company/people/lena-weber.md')?.text, 'Lena Weber arbeitet bei Nordlicht.', 'a new person: their note in company/people');
  assert.equal(w.knowledge.memoryRead('company/lena-weber.md'), undefined);

  const u = conversations(() => ({ ...ANSWER, keep: [weber('Ihre Telefonnummer ist +43 660 1234567.')] }));
  await w.minds(u.opener).look(w.input(WEBER_SAID));
  assert.match(w.knowledge.memoryRead('company/people/lena-weber.md')!.text, /^Lena Weber arbeitet bei Nordlicht\.\n\n\d{4}-\d{2}-\d{2}, chat:\S+: Ihre Telefonnummer ist \+43 660 1234567\.$/);
  assert.equal(w.knowledge.memoryBrowse('company/people').files.length, 1, 'updated, not doubled');
  assert.equal(w.knowledge.memoryRead('company/lena-weber.md'), undefined);

  const o = conversations(() => ({ ...ANSWER, keep: [weber('Lena Weber arbeitet bei Nordlicht.', { title: 'Tom Weber' })] }));
  await w.minds(o.opener).look(w.input(`${WEBER_SAID} Tom Weber auch.`));
  assert.equal(w.knowledge.memoryBrowse('company/people').files.length, 2, 'another name is another person, however alike the words');

  w.knowledge.list = async () => []; // a company with more entries than the list reads: the older note is not among them
  const l = conversations(() => ({ ...ANSWER, keep: [weber('Ihre Mail ist lena@nordlicht.example.')] }));
  await w.minds(l.opener).look(w.input(WEBER_SAID));
  const after = w.knowledge.memoryRead('company/people/lena-weber.md')!.text;
  assert.ok(after.startsWith('Lena Weber arbeitet bei Nordlicht.\n\n') && after.includes('+43 660 1234567') && after.includes('lena@nordlicht.example'), `added, not replaced: ${after}`);
  const folders = (MIND_SCHEMA as { properties: { keep: { items: { properties: { folder: { enum: string[] } } } } } }).properties.keep.items.properties.folder.enum;
  assert.ok(folders.includes('people'), 'the answer form offers the folder');
});

test('keep: an update of a person\'s note appends only the sentences it does not hold yet; with nothing new nothing is written', async () => {
  const w = world();
  w.say(WEBER_SAID);
  const held = 'Lena Weber arbeitet bei Nordlicht. Mail: lena@nordlicht.example. Ihr Chef ist Dr. Berger.';
  const person = w.note('company/people', 'Lena Weber', held, { source: 'mail:1' });
  const rewritten = 'Lena Weber arbeitet bei Nordlicht. Ihre Telefonnummer ist +43 660 1234567. Mail: lena@nordlicht.example. Ihr Chef ist Dr. Berger.';
  const c = conversations(() => ({ ...ANSWER, keep: [weber(rewritten)] }));
  const minds = w.minds(c.opener);
  const first = await minds.look(w.input(WEBER_SAID));
  assert.equal(first?.kept, 1);
  const after = w.knowledge.memoryRead(person.path)!.text;
  assert.equal(after.replace(/\d{4}-\d{2}-\d{2}, chat:\S+: /, ''), `${held}\n\nIhre Telefonnummer ist +43 660 1234567.`, after);
  const writes = byMind(w.writes).length;
  const again = await minds.look(w.input(WEBER_SAID));
  assert.equal(again?.kept, 0);
  assert.equal(byMind(w.writes).length, writes, 'what an added line says is held too: nothing is written');
  assert.equal(w.knowledge.memoryRead(person.path)!.text, after);
});

test('keep: a note whose words its lines do not support is not written; a reference or pinned entry\'s number is never an update; at most three notes', async () => {
  const w = world();
  w.say(LENA_SAID);
  const invented = { n: 0, folder: 'company', kind: 'fact', title: 'Quartalszahlen Nordamerika', text: 'Der Umsatz in Nordamerika stieg im dritten Quartal deutlich, getrieben durch Lizenzverkäufe.' };
  const c = conversations(() => ({ ...ANSWER, keep: [invented] }));
  const look = await w.minds(c.opener).look(w.input(LENA_SAID));
  assert.equal(look?.kept, 0);
  assert.equal(byMind(w.writes).length, 0, 'under a third of its long words stand in what it read: it comes from elsewhere');

  const many = world();
  many.say(LENA_SAID);
  const five = Array.from({ length: 5 }, (_unused, i) => keep(0, 'company', { title: `Lena Notiz ${i}`, text: `${LENA.text} Nummer ${i}.` }));
  const m = conversations(() => ({ ...ANSWER, keep: five }));
  const lookMany = await many.minds(m.opener).look(many.input(LENA_SAID));
  assert.equal(lookMany?.kept, 3, 'at most three notes an answer');
  assert.equal(byMind(many.writes).length, 3);

  const ref = world();
  ref.say(LENA_SAID);
  const doc = ref.note('references/human', 'Handbuch der Firma', 'Das Handbuch der Firma regelt die Abläufe im Haus.', { kind: 'reference' });
  const r = conversations((line) => ({ ...ANSWER, keep: /#\d+ (reference: )?Handbuch der Firma/.test(line) ? [keep(nOf(line, 'Handbuch der Firma'), 'company')] : [] }));
  const refMinds = ref.minds(r.opener);
  await refMinds.look(ref.input(LENA_SAID)); // the chat line the note draws on
  const lookRef = await refMinds.look(ref.input('Das Handbuch der Firma regelt die Abläufe im Haus.'));
  assert.match(r.says[1], /#\d+ (reference: )?Handbuch der Firma/, 'the reference is found by the word search and numbered');
  assert.equal(lookRef?.kept, 0);
  assert.equal(byMind(ref.writes).length, 0, 'a reference is never overwritten, nor a new note made of its number');
  assert.equal(ref.knowledge.memoryRead(doc.path)?.text, 'Das Handbuch der Firma regelt die Abläufe im Haus.');
});

test('a note also draws on the mind\'s last four lines, not only the current one; an unchanged note is not counted as kept', async () => {
  const w = world();
  w.say(LENA_SAID);
  const c = conversations((_line, nth) => ({ ...ANSWER, keep: nth >= 3 ? [keep(0, 'company')] : [] }));
  const minds = w.minds(c.opener);
  await minds.look(w.input(LENA_SAID));
  await minds.look(w.input('Ja, genau.', { from: 'colleague' }));
  const third = await minds.look(w.input('Und weiter?', { from: 'colleague' }));
  assert.equal(third?.kept, 1, 'what the first line said still supports the note');
  const fourth = await minds.look(w.input('Noch etwas.', { from: 'colleague' }));
  assert.equal(fourth?.kept, 0, 'the same note again is unchanged: nothing new was kept');
});

test('a thought is kept in the agent\'s thoughts file; an empty one is not', async () => {
  const w = world();
  const c = conversations((_line, nth) => ({ ...ANSWER, thought: nth === 1 ? 'Lieferant Nordlicht, PDF, Mahnung pruefen' : '  ' }));
  const minds = w.minds(c.opener);
  await minds.look(w.input('Hallo Ida'));
  assert.match(w.knowledge.memoryRead('agents/ag_ida/thoughts.md')?.text ?? '', /^- 2026-10-17: Lieferant Nordlicht, PDF, Mahnung pruefen$/m, 'one keyword line with its day');
  const before = w.knowledge.memoryRead('agents/ag_ida/thoughts.md')?.text;
  await minds.look(w.input('Noch eine Frage'));
  assert.equal(w.knowledge.memoryRead('agents/ag_ida/thoughts.md')?.text, before, 'nothing added for an empty thought');
});

test('the mind lives while its cache does: a new one opens after the cache life of the engine that answered, not before', async () => {
  const w = world();
  const hour = conversations(() => ANSWER, 'codex:gpt-6-luna');
  const minds = w.minds(hour.opener);
  await minds.look(w.input('Eins'));
  w.f.clock.advance(cacheLife('codex').ms - 1000);
  assert.equal((await minds.look(w.input('Zwei')))?.fresh, false, 'within the hour of a plan engine');
  w.f.clock.advance(cacheLife('codex').ms + 1);
  const renewed = await minds.look(w.input('Drei'));
  assert.equal(renewed?.fresh, true, 'past it the next line opens a new mind');
  assert.deepEqual([hour.opens.length, hour.closed()], [2, 1], 'the old conversation is let go');
  assert.ok(!hour.says[2].includes('Zwei'), 'the new mind reads the chat afresh, not the old one\'s lines');

  const api = world();
  const five = conversations(() => ANSWER, 'anthropic:claude-opus-5-5');
  const apiMinds = api.minds(five.opener);
  await apiMinds.look(api.input('Eins'));
  api.f.clock.advance(cacheLife('anthropic').ms - 1000);
  assert.equal((await apiMinds.look(api.input('Zwei')))?.fresh, false);
  api.f.clock.advance(cacheLife('anthropic').ms + 1);
  assert.equal((await apiMinds.look(api.input('Drei')))?.fresh, true, 'five minutes on our own API engines');
  assert.equal(five.opens.length, 2);
});

test('a mind whose last line reached MIND_TOKENS input tokens opens anew; one just below does not', async () => {
  const w = world();
  const under = conversations(() => ANSWER, LUNA, MIND_TOKENS - 1);
  const minds = w.minds(under.opener);
  await minds.look(w.input('Eins'));
  assert.equal((await minds.look(w.input('Zwei')))?.fresh, false);
  const full = world();
  const over = conversations(() => ANSWER, LUNA, MIND_TOKENS);
  const second = full.minds(over.opener);
  await second.look(full.input('Eins'));
  assert.equal((await second.look(full.input('Zwei')))?.fresh, true, 'the conversation passed its size');
  assert.deepEqual([over.opens.length, over.closed()], [2, 1]);
});

test('forgetAll lets every mind go: the next line opens a new one; a failed line (an error or an answer that is no JSON object) drops the mind too', async () => {
  const w = world();
  const c = conversations();
  const minds = w.minds(c.opener);
  await minds.look(w.input('Eins'));
  minds.forgetAll();
  assert.deepEqual([minds.size(), c.closed()], [0, 1], 'closed and gone');
  assert.equal((await minds.look(w.input('Zwei')))?.fresh, true, 'after the person\'s Forget it opens anew from memory as it is now');
  assert.equal(c.opens.length, 2);
  minds.close();
  assert.equal(minds.size(), 0, 'the app\'s stop lets them go');

  const bad = world();
  bad.say('Eine Nachricht für den Anfang.');
  const failing = conversations((_line, nth) => (nth === 1 ? new Error('model down') : nth === 2 ? 'nonsense, no object' : ANSWER));
  const m = bad.minds(failing.opener);
  assert.equal(await m.look(bad.input('Eins')), undefined, 'a failed line gives nothing');
  assert.deepEqual([m.size(), failing.closed()], [0, 1], 'the mind is dropped');
  assert.equal(await m.look(bad.input('Zwei')), undefined, 'an answer that is no JSON object fails the line');
  assert.equal(failing.opens.length, 2, 'the next line opened a new mind');
  const ok = await m.look(bad.input('Drei'));
  assert.equal(ok?.fresh, true);
  assert.equal(failing.opens.length, 3);
  assert.equal(failing.says[2].includes('its newest lines (oldest first)'), true, 'a new mind reads the chat from its recent lines again');
});

test('at most MAX_MINDS minds live: the one used least recently goes; two lines at once for one agent open one mind', async () => {
  const w = world();
  const c = conversations();
  const minds = w.minds(c.opener);
  const agents = Array.from({ length: MAX_MINDS + 1 }, (_unused, i) => w.f.org.add(agent(`ag_n${i}`, `N${i}`)));
  for (let i = 0; i < MAX_MINDS; i++) {
    w.f.clock.advance(1000);
    await minds.look({ agent: agents[i], thread: 'main', said: `Frage ${i}`, from: 'person' });
  }
  assert.equal(minds.size(), MAX_MINDS);
  w.f.clock.advance(1000);
  await minds.look({ agent: agents[0], thread: 'main', said: 'Wieder der erste', from: 'person' }); // used again: no longer the oldest
  assert.equal(c.opens.length, MAX_MINDS, 'agent 0 reused its mind');
  w.f.clock.advance(1000);
  await minds.look({ agent: agents[MAX_MINDS], thread: 'main', said: 'Der dreizehnte', from: 'person' });
  assert.equal(minds.size(), MAX_MINDS, 'past the limit one goes');
  assert.equal(c.closed(), 1);
  const again = await minds.look({ agent: agents[1], thread: 'main', said: 'Der zweite wieder', from: 'person' });
  assert.equal(again?.fresh, true, 'agent 1 was the least recently used: its mind went');
  const kept = await minds.look({ agent: agents[0], thread: 'main', said: 'Der erste noch einmal', from: 'person' });
  assert.equal(kept?.fresh, false, 'the first one was used again, so it stayed');

  const race = world();
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const rc = conversations();
  const slow: ChatOpener = (open) => { const chat = rc.opener(open); return { ...chat, async say(line) { await gate; return chat.say(line); } }; };
  const rm = race.minds(slow);
  const both = Promise.all([rm.look(race.input('Eins')), rm.look(race.input('Zwei'))]);
  release();
  await both;
  assert.equal(rc.opens.length, 1, 'one opening at a time per agent');
});

test('a stopped turn: a line begun after the stop opens nothing; a stop during the line ends it and keeps nothing', async () => {
  const w = world();
  w.say(LENA_SAID);
  const c = conversations(() => ({ ...ANSWER, keep: [keep(0, 'company')] }));
  const minds = w.minds(c.opener);
  const stopped = new AbortController();
  stopped.abort();
  assert.equal(await minds.look(w.input(LENA_SAID, { signal: stopped.signal })), undefined);
  assert.equal(c.opens.length, 0, 'no conversation opened for a stopped turn');
  const stop = new AbortController();
  const during = conversations((_line) => { stop.abort(); return { ...ANSWER, keep: [keep(0, 'company')] }; });
  assert.equal(await w.minds(during.opener).look(w.input(LENA_SAID, { signal: stop.signal })), undefined, 'a stop ends the line');
  assert.equal(byMind(w.writes).length, 0, 'what the stopped line answered is not kept');
});

test('no model, no mind: ready() says so and a look gives nothing', async () => {
  const w = world();
  const none = new Minds({ services: () => w.f.services, opener: () => undefined });
  assert.equal(none.ready(w.ida.id), false);
  assert.equal(await none.look(w.input('Hallo')), undefined);
});

test('runnerOpener: every line is one runner call with the mind\'s opening as its system and the full schema; from the second line the prompt carries the earlier lines and my answers; no deadline is passed', async () => {
  const w = world();
  w.say(LENA_SAID);
  const calls: Array<Parameters<StructuredRunner>[0]> = [];
  const runner: StructuredRunner = async (call) => {
    calls.push(call);
    return { text: JSON.stringify(ANSWER), structured: ANSWER, by: LUNA, usage: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 10 } };
  };
  const minds = new Minds({ services: () => w.f.services, opener: () => runnerOpener(runner) });
  await minds.look(w.input(LENA_SAID));
  w.say('Bo antwortet.', 'ag_bo');
  await minds.look(w.input('Und Bo?', { from: 'colleague' }));
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((call) => [call.purpose, call.effort, call.schema === MIND_SCHEMA]), [['subconscious', 'low', true], ['subconscious', 'low', true]]);
  assert.ok(calls.every((call) => call.deadlineMs === undefined), 'no deadline: a line the turn stopped waiting for still runs to its end');
  assert.ok(calls[0].system.startsWith(MIND_SYSTEM));
  assert.equal(calls[0].system, calls[1].system, 'the same stable part every line');
  assert.ok(calls[0].prompt.startsWith('— '), 'the first line comes alone');
  assert.ok(calls[1].prompt.startsWith('Earlier in this conversation, in order:\n— '), calls[1].prompt.slice(0, 80));
  assert.ok(calls[1].prompt.includes(`I answered: ${JSON.stringify(ANSWER)}`), 'my own answer to the first line follows it');
  assert.ok(calls[1].prompt.includes('Bo: Bo antwortet.'));
  const stop = new AbortController();
  const withStop = await minds.look(w.input('Nochmal', { signal: stop.signal }));
  assert.ok(withStop);
  assert.equal(calls[2].signal, stop.signal, 'the turn\'s stop reaches the call');
});
