// The files of the public library's index (DESIGN-2 04.12.2026 section 4; owner: "I don't want a library server, and if we
// need anything, we do it with Firebase"): a checkout of the branch library-index of teydra/OpenAutark, which the Action
// .github/workflows/library.yml writes and every Autark reads from raw.githubusercontent.com. This module owns where things
// lie and how they are written:
//   state/repos.json     { repos: { <owner/repo>: { stars, license, head, pushed, tier, state, checked, entries } } }
//                        – what the crawler knows of each repository; indexStore() answers crawl.mjs the three calls the
//                        Worker answered until 04.12.2026 (repoRead, repoWrite, share), and when each was last checked
//   shared/<kind>/<id>/  SKILL.md (+ files) – what Autark teams shared, CC0-1.0; front matter name, description, license,
//                        owner (key16), updated (the signed ts), flags
//   state/signals.json   { cursor, ratings, uses, hidden, days } – what Autarks sent (intake.mjs), what build.mjs hid
//   state/taken-out.json { entries: { <id>: { at, hash? } }, shares: { <mark>: { at } } } – what takeout.mjs took out for
//                        good: build.mjs leaves it out, intake.mjs takes none of its shares, no new entry gets its id
// and the rules every writer shares: an entry's id from its name (slug), its flags, and the text hash an Autark checks a
// text it read against (textHash).
// Never: talks to the network, runs git, or keeps the text of a crawled skill (its entry names the commit it was read at).
// A broken JSON file stops the run instead of being written over as empty.
// 04.12.2026: first version – replaces worker.js, schema.sql, migrations/ and the D1 database.
// 04.12.2026 (owner asked about 100,000 skills): the Action runs once a day and decides itself when to crawl, so the mark of
// the last whole crawl (`crawled`, lastCrawl, crawledAt) is gone; checkedTimes() lets the crawl take the repositories
// checked longest ago first.

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { hashForm } from '../../apps/desktop/src/shared/model/library.ts';
import { stripInvisible } from '../../apps/desktop/src/shared/text/external.ts';

export const KINDS = ['skill', 'note'];
export const TIERS = ['curated', 'list', 'tag', 'open'];
export const STATES = ['ok', 'archived', 'gone'];
export const REPOS_FILE = 'state/repos.json';
export const SIGNALS_FILE = 'state/signals.json';
export const TAKEN_OUT_FILE = 'state/taken-out.json';
export const SHARED_DIR = 'shared';
/** An entry id as it may name a folder or file of the index: lower-case words joined by hyphens. */
export const ENTRY_ID = /^[a-z0-9][a-z0-9-]{0,99}$/;
/** A plain relative file path: words, dots and hyphens between slashes, no '.' or '..' part. */
export const PLAIN_FILE = /^(?!(?:.*\/)?\.{1,2}(?:\/|$))[\w.-]+(?:\/[\w.-]+)*$/;
const REPO_NAME = /^(?!\.{1,2}\/)(?!.*\/\.{1,2}$)[\w.-]{1,100}\/[\w.-]{1,100}$/;
const SCRIPT_FILE = /(^|\/)scripts\/|\.(?:py|js|mjs|cjs|ts|sh|bash|zsh|fish|ps1|bat|cmd|rb|pl|php|lua|go|rs|java|kt|swift|c|cpp)$/i;

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/** The text a hash is made of – the app's one rule (hashForm: BOM dropped, whitespace runs one space, trimmed), so a
 *  reflowed copy is the same text. Hidden characters stay in: the app hashes the text as it read it and strips them after. */
export const normalise = hashForm;

/** sha256 hex of the normalised text: an entry's `hash`, which the text an Autark reads at the entry's commit must match. */
export const textHash = (text) => sha256(normalise(text));

/** A name as an id: lower case, every run of other characters one hyphen, at most 64 characters. */
export const slug = (value) => (typeof value === 'string'
  ? value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '')
  : '');

/** True when any of the texts holds characters people cannot see. */
export const hasHidden = (...texts) => texts.some((text) => typeof text === 'string' && stripInvisible(text).removed > 0);

/** 'invisible' when a text had hidden characters, 'scripts' when a file beside SKILL.md is code – facts, not verdicts. */
export function flagsOf(invisible, files) {
  return [invisible ? 'invisible' : '', files.some((file) => SCRIPT_FILE.test(file)) ? 'scripts' : ''].filter(Boolean).join(' ');
}

/** One line: control characters and every whitespace run become one space. */
export const oneLine = (text) => String(text).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

/** A text from outside as it may be written into the index: hidden characters out, line ends \n. */
export const cleanText = (text) => stripInvisible(String(text)).text.replace(/\r\n?/g, '\n');

// ---------------------------------------------------------------------------------------------------------------------
// Files

function readJson(file, fallback) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
  return JSON.parse(text);
}

/** Writes a file so a reader sees the old one or the new one, never a part. */
export function writeText(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, text);
  renameSync(temp, file);
}

const writeJson = (file, value) => writeText(file, `${JSON.stringify(value, null, 1)}\n`);
const isMap = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const sortedMap = (value) => Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** Every file under `folder` as a relative path with '/', sorted; symlinks and dot files are left out. */
export function listFiles(folder, base = folder, out = []) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) listFiles(full, base, out);
    else if (entry.isFile()) out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out.sort();
}

// ---------------------------------------------------------------------------------------------------------------------
// state/signals.json

/** What Autarks sent: the Firestore cursor per collection, ratings per entry and key, the keys that used an entry, the
 *  entries build.mjs hid (with why), and per UTC day the shares and ratings each key had counted. */
export function readSignals(dir) {
  const value = readJson(path.join(dir, SIGNALS_FILE), {});
  const map = (field) => (isMap(value[field]) ? value[field] : {});
  return { cursor: map('cursor'), ratings: map('ratings'), uses: map('uses'), hidden: map('hidden'), days: map('days') };
}

export function writeSignals(dir, signals) {
  writeJson(path.join(dir, SIGNALS_FILE), {
    cursor: sortedMap(signals.cursor), ratings: sortedMap(signals.ratings), uses: sortedMap(signals.uses),
    hidden: sortedMap(signals.hidden), days: sortedMap(signals.days),
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// state/taken-out.json

/** What a key shared under a name, as the public list names it: neither the name nor the key can be read from it. */
export const shareMark = (key16, name) => sha256(`${key16}/${name}`).slice(0, 32);

/** The list as read (undefined: there is none yet). Any other form throws: read as empty, it would bring everything back. */
export function takenOutOf(value) {
  if (value === undefined) return { entries: {}, shares: {} };
  if (!isMap(value) || !isMap(value.entries) || !isMap(value.shares)) throw new Error(`${TAKEN_OUT_FILE} has a form nobody knows`);
  return { entries: value.entries, shares: value.shares };
}

export const readTakenOut = (dir) => takenOutOf(readJson(path.join(dir, TAKEN_OUT_FILE), undefined));
export const takenOutText = (list) => `${JSON.stringify({ entries: sortedMap(list.entries), shares: sortedMap(list.shares) }, null, 1)}\n`;

/** Whether the list keeps a row out. By its id: the id stays with a repository's folder, so a text changed there stays out.
 *  By its hash too: when that folder moves or its repository vanishes, a copy of the text comes back under a new id. */
export function takenOutBy(list) {
  const hashes = new Set(Object.values(list.entries).map((entry) => entry.hash).filter(Boolean));
  return (row) => Object.hasOwn(list.entries, row.id) || hashes.has(row.hash);
}

// ---------------------------------------------------------------------------------------------------------------------
// shared/<kind>/<id>/

/** The folders of shared entries: [{kind, id, folder}]. A folder whose name is no entry id is not an entry. */
export function sharedFolders(dir) {
  const out = [];
  for (const kind of KINDS) {
    const base = path.join(dir, SHARED_DIR, kind);
    if (!existsSync(base)) continue;
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.isSymbolicLink() && ENTRY_ID.test(entry.name)) out.push({ kind, id: entry.name, folder: path.join(base, entry.name) });
    }
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The front matter writeShared writes: `key: value` lines, a quoted value is JSON. */
function ownFrontMatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const data = {};
  for (const line of match ? match[1].split('\n') : []) {
    const pair = /^([a-z]+): ?(.*)$/.exec(line);
    if (!pair) continue;
    try { data[pair[1]] = pair[2].startsWith('"') ? JSON.parse(pair[2]) : pair[2]; } catch { data[pair[1]] = pair[2]; }
  }
  return data;
}

/** Every shared entry: {kind, id, name, description, owner, updated, flags, files, hash, path}. */
export function readShared(dir) {
  const out = [];
  for (const { kind, id, folder } of sharedFolders(dir)) {
    const file = path.join(folder, 'SKILL.md');
    if (!existsSync(file) || !lstatSync(file).isFile()) continue;
    const text = readFileSync(file, 'utf8');
    const meta = ownFrontMatter(text);
    out.push({
      kind, id, name: meta.name || id, description: meta.description ?? '', owner: meta.owner ?? '', updated: Number(meta.updated) || 0,
      flags: meta.flags ?? '', files: listFiles(folder).filter((name) => name !== 'SKILL.md'), hash: textHash(text), path: `${SHARED_DIR}/${kind}/${id}`,
    });
  }
  return out;
}

/** Writes one shared entry as shared/<kind>/<id>/ – SKILL.md with its front matter, then the files beside it – in place of
 *  whatever that id held under either kind. `files` are already checked plain paths ({path: text}). */
export function writeShared(dir, entry) {
  if (!KINDS.includes(entry.kind) || !ENTRY_ID.test(entry.id)) throw new Error(`not a shared entry: ${entry.kind}/${entry.id}`);
  for (const kind of KINDS) rmSync(path.join(dir, SHARED_DIR, kind, entry.id), { recursive: true, force: true });
  const folder = path.join(dir, SHARED_DIR, entry.kind, entry.id);
  const head = [
    '---', `name: ${entry.name}`, `description: ${JSON.stringify(oneLine(entry.description))}`, 'license: CC0-1.0',
    `owner: ${entry.owner}`, `updated: ${entry.updated}`, ...(entry.flags ? [`flags: ${entry.flags}`] : []), '---',
  ];
  writeText(path.join(folder, 'SKILL.md'), `${head.join('\n')}\n${entry.body.trim()}\n`);
  for (const [file, text] of Object.entries(entry.files ?? {})) {
    if (!PLAIN_FILE.test(file) || /^skill\.md$/i.test(file)) throw new Error(`not a plain file name: ${file}`);
    writeText(path.join(folder, ...file.split('/')), text);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// state/repos.json – the crawler's store

export function readRepos(dir) {
  const value = readJson(path.join(dir, REPOS_FILE), {});
  return { repos: isMap(value.repos) ? value.repos : {} };
}

/** The ids of every crawled entry (gone ones too: their ids stay theirs should they return). */
export function crawledIds(dir) {
  const ids = new Set();
  for (const record of Object.values(readRepos(dir).repos)) for (const entry of record.entries ?? []) ids.add(entry.id);
  return ids;
}

/**
 * The crawler's store on state/repos.json of the checkout `dir` – the three calls crawl.mjs makes:
 * repoRead(name) → {name, head, pushed, stars, state, entries: [{id, path, hash}]} (entries still in the repository);
 * repoWrite({name, stars?, license?, head?, pushed?, tier?, state?, gone?: [ids]}) – fields left out keep their value;
 * share(skill) → {id, created} | {id, unchanged} | {id, skipped: 'duplicate'} | {refused}.
 * Ids: an entry found again (same repository and folder, or the same folder under a name in `was`) keeps its id; a new one
 * is <name>, else <name>--<owner>, else <name>--<owner>-<repo>, else that and 8 hex of its hash – never an id a shared entry
 * holds. A hash another entry still shows is not stored twice. save() writes the file.
 */
export function indexStore(dir, { now = Date.now } = {}) {
  const { repos } = readRepos(dir);
  // an id taken out is not free: the next skill of that name would be left out with it
  const sharedIds = new Set([...sharedFolders(dir).map((entry) => entry.id), ...Object.keys(readTakenOut(dir).entries)]);
  const byId = new Map();
  const byHash = new Map();
  for (const [name, record] of Object.entries(repos)) {
    record.entries = Array.isArray(record.entries) ? record.entries : [];
    for (const entry of record.entries) {
      byId.set(entry.id, name);
      if (!entry.gone) byHash.set(entry.hash, entry.id);
    }
  }
  const recordOf = (name, tier) => (repos[name] ??= { stars: 0, license: '', head: '', pushed: 0, tier: TIERS.includes(tier) ? tier : 'open', state: 'ok', checked: 0, entries: [] });
  const forget = (entry) => { if (byHash.get(entry.hash) === entry.id) byHash.delete(entry.hash); };

  return {
    repoRead(name) {
      const record = repos[name];
      return {
        name, head: record?.head ?? '', pushed: record?.pushed ?? 0, stars: record?.stars ?? 0, state: record?.state ?? '',
        entries: (record?.entries ?? []).filter((entry) => !entry.gone).map((entry) => ({ id: entry.id, path: entry.path, hash: entry.hash })),
      };
    },

    repoWrite(input) {
      if (!REPO_NAME.test(input.name ?? '')) throw new Error(`not a repository name: ${input.name}`);
      if (input.tier !== undefined && !TIERS.includes(input.tier)) throw new Error(`tier: one of ${TIERS.join(', ')}`);
      if (input.state !== undefined && !STATES.includes(input.state)) throw new Error(`state: one of ${STATES.join(', ')}`);
      const record = recordOf(input.name, input.tier);
      if (input.tier !== undefined) record.tier = input.tier;
      if (input.state !== undefined) record.state = input.state;
      for (const field of ['stars', 'pushed']) if (input[field] !== undefined) record[field] = Math.max(0, Math.floor(Number(input[field]) || 0));
      if (input.license !== undefined) record.license = String(input.license).slice(0, 80);
      if (input.head !== undefined) record.head = String(input.head).slice(0, 64);
      const gone = new Set(input.gone ?? []);
      for (const entry of record.entries) {
        // a repository that is gone hides every entry and is read again from scratch should it return
        if (!entry.gone && (record.state === 'gone' || gone.has(entry.id))) { entry.gone = true; forget(entry); }
      }
      if (record.state === 'gone') record.head = '';
      record.checked = now();
      return { name: input.name, stars: record.stars, head: record.head, state: record.state, gone: gone.size };
    },

    share(skill) {
      const name = slug(skill.name);
      const where = typeof skill.path === 'string' ? skill.path : '';
      const texts = skill.files ?? {};
      const files = Object.keys(texts).sort();
      if (name.length < 2) return { refused: 'name: words of letters or digits' };
      if (!REPO_NAME.test(skill.repo ?? '')) return { refused: 'repo: owner/name' };
      if (where && !PLAIN_FILE.test(where)) return { refused: 'path: a plain relative folder' };
      if (!/^[0-9a-f]{64}$/.test(skill.hash ?? '')) return { refused: 'hash: sha256 as 64 hex characters' };
      if (files.some((file) => !PLAIN_FILE.test(file))) return { refused: 'files: plain relative paths' };
      const record = recordOf(skill.repo, skill.tier);
      let known = record.entries.find((entry) => entry.path === where);
      for (const old of skill.was ?? []) {
        if (known || old === skill.repo || !repos[old]) continue;
        const at = repos[old].entries.findIndex((entry) => entry.path === where);
        if (at >= 0) [known] = repos[old].entries.splice(at, 1);
        if (known) record.entries.push(known);
      }
      const twin = byHash.get(skill.hash);
      if (twin && twin !== known?.id) return { id: twin, skipped: 'duplicate' };
      let id = known?.id;
      if (!id) {
        const [who, what] = skill.repo.split('/').map((part) => slug(part).slice(0, 24));
        const fit = (tail) => name.slice(0, 80 - tail.length) + tail;
        id = [name, fit(`--${who}`), fit(`--${who}-${what}`), fit(`--${who}-${what}-${skill.hash.slice(0, 8)}`)]
          .find((candidate) => !byId.has(candidate) && !sharedIds.has(candidate));
        if (!id) return { refused: 'no free id for that name' };
      }
      const row = {
        id, kind: skill.kind === 'note' ? 'note' : 'skill', name, description: oneLine(stripInvisible(String(skill.description ?? '')).text).slice(0, 1024),
        license: String(skill.license ?? ''), author: String(skill.author ?? ''), path: where, commit: String(skill.commit ?? ''), hash: skill.hash, files,
        flags: flagsOf(hasHidden(skill.description, skill.body, ...Object.values(texts)), files),
        updated: known && known.hash === skill.hash ? known.updated : now(),
      };
      const same = known && !known.gone && ['kind', 'name', 'description', 'license', 'author', 'hash', 'flags'].every((field) => known[field] === row[field])
        && (known.files ?? []).join('\n') === files.join('\n');
      if (known) {
        forget(known);
        delete known.gone;
        Object.assign(known, row); // the commit moves with every read, so the files it lists are there at that commit
      } else {
        record.entries.push(row);
      }
      byId.set(id, skill.repo);
      byHash.set(row.hash, id);
      return same ? { id, unchanged: true } : { id, created: !known };
    },

    /** When each repository was last checked (ms), by its name in lower case – a source's spelling may differ from GitHub's. */
    checkedTimes: () => new Map(Object.entries(repos).map(([name, record]) => [name.toLowerCase(), Number(record.checked) || 0])),

    save() {
      const out = {};
      for (const name of Object.keys(repos).sort()) {
        const record = repos[name];
        out[name] = { ...record, entries: [...record.entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) };
      }
      writeJson(path.join(dir, REPOS_FILE), { repos: out });
    },
  };
}
