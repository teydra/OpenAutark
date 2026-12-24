// 24.12.2026: who still needs an entry of the company's temp folder; old-tmp.ts asks before one goes.
// Said: a chat, a task, a note, a skill, a setting or an app connection tells where it lies ("…\tmp\<name>"). Compared word by
// word and folded, so it is found however the folder is written (…/tmp/, %TEMP%\, $TMPDIR/, a link); the bare name says nothing.
// Notes, skills, settings and connections are files here, no rows: they are read themselves. Thousands of them take longer than
// a round has: what each says is remembered, and the next round goes on and reads again only what changed.
// In use: a turn that runs or waits, a waiting part, wake, schedule or draft names it; there the bare name is enough.
// Owns: these questions. Never: decides what goes, or writes anything.

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { foldText, tokens } from '../../shared/text/normalize.ts';
import type { Db } from '../db/database.ts';

/** The last word before the name: a folder, a variable or a call that gives it. */
const FOLDERS = ['tmp', 'temp', 'tmpdir', 'tempdir', 'gettempdir', 'gettemppath'];
/** Any of them in a text, whatever stands before it: at a line's start that is the n of "\n", where the text is kept as JSON. */
const FOLDER = /(?:tmp|temp)(?:dir|path)?(?![\p{L}\p{N}])/giu;
const WORDS = 12; // of a name: enough to tell two apart
const AFTER = 400; // characters behind the folder that hold them

/** The name as it is, and as a link holds it. */
const spellings = (name: string): string[] => [...new Set([name, encodeURIComponent(name.toWellFormed())])];

const INDEXES = ['messages_fts', 'tasks_fts'].map((index) => `SELECT 1 AS hit FROM ${index} WHERE ${index} MATCH ?1 LIMIT 1`);

/** Kept texts that stand in no index: the state of apps and modules, what an agent is told about itself, and a task's facts,
 * evidence, files, form and what it waits on (the index holds its title, notes and result). */
const ROWS = ['SELECT value AS text FROM kv', 'SELECT instructions AS text FROM agents',
  "SELECT ledger || ' ' || coalesce(result, '') || ' ' || files || ' ' || coalesce(widget, '') || ' ' || coalesce(waiting_on, '') AS text FROM tasks"]
  .map((from) => `SELECT text FROM (${from}) WHERE text LIKE '%tmp%' OR text LIKE '%temp%'`);

/** Folders whose files people and agents write by hand and go by; in the data folder itself only what lies there directly. */
const writtenIn = (paths: { data: string; workspace: string }): string[] => [
  ...['memory', 'connectors', 'prompts', 'library', 'skills', 'agents'].map((name) => path.join(paths.data, name)),
  ...['skills', 'agents', 'briefs'].map((name) => path.join(paths.workspace, name)),
];
const TEXT_FILE = /\.(?:md|txt|jsonc?|ya?ml|toml|ps1|psm1|cmd|bat|sh|[mc]?js|ts|py)$/i;
const TEXT_BYTES = 4 * 1024 * 1024; // more was not written by hand
const AT_ONCE = 8;

const LIVE = "SELECT id FROM runs WHERE status IN ('queued', 'running')";
const STEPS = 'SELECT seq, data FROM run_items WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT 50';
const CHANGING = 10; // a turn's last steps: a thought is written into its row while it grows
const WAITING = `SELECT s.title || ' ' || s.brief || ' ' || coalesce(s.returns, '') || ' ' || g.goal AS text
    FROM splits s JOIN split_groups g ON g.id = s.group_id WHERE s.status IN ('pending', 'queued', 'running')
  UNION ALL SELECT note FROM wakes WHERE note IS NOT NULL
  UNION ALL SELECT title || ' ' || payload FROM schedules WHERE active = 1
  UNION ALL SELECT text || ' ' || attachments FROM drafts`;

/** What stands behind each folder's word in a text: its first words, folded, each with a space after it. */
function placesIn(text: string): string[] {
  const found = new Set<string>();
  for (const { 0: folder, index } of text.matchAll(FOLDER)) {
    const from = index + folder.length;
    found.add(tokens(text.slice(from, from + AFTER)).slice(0, WORDS).map((word) => `${word} `).join(''));
  }
  return [...found];
}

/** Asked with all names, it answers those a kept text says the place of. Undefined: `on` ended the look, the next one goes on
 * from there; an unreadable file throws. In both cases nothing is known. */
export function keptTexts(d: { db: Db; paths: { data: string; workspace: string } }): (all: readonly string[], on: () => boolean) => Promise<Set<string> | undefined> {
  const known = new Map<string, { stamp: string; places: string[] }>();
  const look = async (file: string): Promise<void> => {
    try {
      const { size, mtimeMs, ctimeMs } = await fsp.stat(file);
      const stamp = `${size} ${mtimeMs} ${ctimeMs}`;
      if (known.get(file)?.stamp !== stamp) known.set(file, { stamp, places: size > TEXT_BYTES ? [] : placesIn(textOf(await fsp.readFile(file))) });
    } catch (error) { if (!absent(error)) throw error; known.delete(file); }
  };
  return async (all, going) => {
    // Even a brief pause inside textFiles leaves the list incomplete.
    let active = true;
    const on = (): boolean => (active &&= going());
    const files = new Set<string>();
    for await (const file of textFiles(d.paths.data, false, on)) files.add(file);
    for (const folder of writtenIn(d.paths)) for await (const file of textFiles(folder, true, on)) files.add(file);
    const list = [...files];
    for (let at = 0; at < list.length && on(); at += AT_ONCE) await Promise.all(list.slice(at, at + AT_ONCE).map(look));
    if (!on()) return undefined;
    for (const file of known.keys()) if (!files.has(file)) known.delete(file);
    const said = new Set([...known.values()].flatMap((one) => one.places));
    for (const rows of ROWS) {
      for (const { text } of d.db.all<{ text: string }>(rows)) for (const place of placesIn(text)) said.add(place);
      await setImmediate();
    }
    // a name without any word is as good as said by any of them
    return new Set(all.filter((name) => spellings(name).some((one) => {
      const words = tokens(one).slice(0, WORDS).map((word) => `${word} `).join('');
      for (const place of said) if (place.startsWith(words)) return true;
      return false;
    })));
  };
}

/** A chat or a task says where it lies. */
export async function saidInIndex(db: Db, name: string): Promise<boolean> {
  const ends = spellings(name).flatMap((one) => FOLDERS.map((folder) => `"${folder} ${foldText(one).replaceAll('"', '""')}"`)).join(' OR ');
  for (const index of INDEXES) {
    if (db.get(index, [ends])) return true;
    await setImmediate();
  }
  return false;
}

/** For one round, asked before each entry goes: does work that runs or waits use it? All of `names` are looked for at once: the
 * steps of the running turns are megabytes, so they are read once, and for each further answer only the new ones and those that
 * may have changed. A pause or the time limit ends the look; then nothing is known, which counts as in use. */
export function workUses(db: Db, names: readonly string[], going: () => boolean): (name: string) => Promise<boolean> {
  // plain, as JSON holds it, in a link
  const forms = names.map((name) => [name, [...new Set([JSON.stringify(name).slice(1, -1), ...spellings(name)])].map((one) => one.toLowerCase())] as const);
  const read = new Map<string, number>(); // turn: its last step that was read
  const used = new Set<string>();
  const look = (text: string): void => {
    const lower = text.toLowerCase();
    for (const [name, all] of forms) if (!used.has(name) && all.some((form) => lower.includes(form))) used.add(name);
  };
  return async (name) => {
    if (used.has(name)) return true;
    for (const { text } of db.all<{ text: string }>(WAITING)) look(text);
    for (const { id } of db.all<{ id: string }>(LIVE)) {
      for (const one of names) if (one.includes(id)) used.add(one); // its own file
      let after = (read.get(id) ?? 0) - CHANGING;
      for (;;) {
        await setImmediate();
        if (!going()) return true;
        const steps = db.all<{ seq: number; data: string }>(STEPS, [id, after]);
        if (!steps.length) break;
        look(steps.map((step) => step.data).join('\n'));
        read.set(id, after = steps.at(-1)!.seq);
      }
    }
    return used.has(name);
  };
}

const absent = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException)?.code ?? '');

async function* textFiles(folder: string, deep: boolean, on: () => boolean): AsyncGenerator<string> {
  let entries;
  try { entries = await fsp.readdir(folder, { withFileTypes: true }); } catch (error) { if (absent(error)) return; throw error; }
  for (const entry of entries) {
    if (!on()) return;
    if (entry.isFile() && TEXT_FILE.test(entry.name)) yield path.join(folder, entry.name);
    else if (deep && entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) yield* textFiles(path.join(folder, entry.name), deep, on);
  }
}

/** Windows PowerShell writes the first of the two. */
const textOf = (bytes: Buffer): string => bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
