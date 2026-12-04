// Moves what Autark teams shared in the old library service into the index (DESIGN-2 04.12.2026 section 4, owner step 2):
// run once by the owner, with his own wrangler login (Cloudflare) and his own git login (GitHub) – it needs no key of ours.
// It reads from the old D1 database the entries teams shared (not OpenAutark's seeded ones, not crawled ones, not hidden)
// and their ratings, and says how many there are; zero means nothing to do. With --write it puts them into the branch
// library-index: a temporary worktree, shared/<kind>/<id>/ per entry (its old id, owner d1:<16 hex of the old owner
// hash>), their ratings into state/signals.json (raters d1:<16 hex of the old voter hash>), one commit, one push, the
// worktree removed. Entries of open-source repositories come back by the crawl; the Worker, its D1 and the DNS record are
// deleted by the owner afterwards.
// usage: node services/library/takeover.mjs [--write]
// Never: writes to D1 or Cloudflare, writes over an entry the index holds already (a second run finds them and skips), or
// takes a text with something like a key in it.
// 04.12.2026: first version.
// 04.12.2026 (owner asked about 100,000 skills): the Action that builds the catalogue runs once a day.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findKeyPattern } from '../../apps/desktop/src/shared/text/key-patterns.ts';
import {
  cleanText, crawledIds, ENTRY_ID, flagsOf, hasHidden, KINDS, oneLine, PLAIN_FILE, readShared, readSignals, slug, writeShared, writeSignals,
} from './index-store.mjs';

/** The old database, as the deleted wrangler.jsonc named it. */
const D1 = { name: 'autark-library', id: 'd0c7c294-de1f-4097-9741-649c250859b3' };
// Shared by a team: neither seeded by OpenAutark nor crawled (gh:<owner>/<repo>); no `repo` or `flags` column is read, so
// this works whether or not the database ever got the crawler's columns.
const TEAMS = "e.owner != 'openautark' AND substr(e.owner, 1, 3) != 'gh:' AND e.hidden = 0";
const ENTRIES = `SELECT e.id, e.kind, e.name, e.description, e.body, e.files, e.owner, e.updated FROM entries e WHERE ${TEAMS}`;
const RATINGS = `SELECT r.entry, r.voter, r.stars, r.note, r.at FROM ratings r JOIN entries e ON e.id = r.entry WHERE ${TEAMS}`;

/**
 * Writes the entries (D1 rows) into the checkout `dir` as shared entries and their ratings into signals.json. An id the
 * index holds already – crawled, shared by a key, or taken over before – is left as it is. Returns {written, known, ratings, skipped}.
 */
export function takeOver(dir, entries, ratings, { now = Date.now() } = {}) {
  const crawled = crawledIds(dir);
  const shared = new Map(readShared(dir).map((entry) => [entry.id, entry]));
  const signals = readSignals(dir);
  const report = { written: 0, known: 0, ratings: 0, skipped: [] };
  const taken = new Set();
  for (const row of entries) {
    const id = String(row.id ?? '');
    if (!ENTRY_ID.test(id) || !KINDS.includes(row.kind)) { report.skipped.push(`${id}: not an entry of the index`); continue; }
    if (crawled.has(id) || (shared.has(id) && !shared.get(id).owner.startsWith('d1:'))) { report.skipped.push(`${id}: the index holds that id already`); continue; }
    if (shared.has(id)) { report.known += 1; taken.add(id); continue; }
    let sent = {};
    try { sent = JSON.parse(row.files || '{}'); } catch { sent = {}; }
    const files = Object.fromEntries(Object.entries(sent ?? {})
      .filter(([file, text]) => typeof text === 'string' && PLAIN_FILE.test(file) && !/^skill\.md$/i.test(file))
      .map(([file, text]) => [file, cleanText(text)]));
    const description = oneLine(cleanText(row.description ?? ''));
    const body = cleanText(row.body ?? '').trim();
    if (!description || body.length < 20) { report.skipped.push(`${id}: no description or too short a text`); continue; }
    const found = findKeyPattern([description, body, ...Object.values(files)].join('\n'));
    if (found) { report.skipped.push(`${id}: holds something like ${found}`); continue; }
    writeShared(dir, {
      kind: row.kind, id, name: slug(row.name) || id, description, body, files, owner: `d1:${String(row.owner).slice(0, 16)}`,
      updated: Number(row.updated) || now, flags: flagsOf(hasHidden(row.description, row.body, ...Object.values(sent ?? {})), Object.keys(files)),
    });
    taken.add(id);
    report.written += 1;
  }
  for (const row of ratings) {
    const stars = Number(row.stars);
    if (!taken.has(row.entry) || !Number.isInteger(stars) || stars < 1 || stars > 5) continue;
    const rater = `d1:${String(row.voter).slice(0, 16)}`;
    const list = (signals.ratings[row.entry] ??= {});
    if (list[rater]) continue;
    const note = oneLine(cleanText(row.note ?? '')).slice(0, 300);
    list[rater] = { stars, note: findKeyPattern(note) ? '' : note, ts: Number(row.at) || now };
    report.ratings += 1;
  }
  writeSignals(dir, signals);
  return report;
}

/** Runs a command line (one string: on Windows npx is a .cmd, which needs a shell); stdout, or it throws. */
function shell(line, cwd) {
  const done = spawnSync(line, { shell: true, cwd, encoding: 'utf8', maxBuffer: 200_000_000 });
  if (done.status !== 0) throw new Error(`${line.split(' --command')[0]} failed:\n${done.stderr || done.stdout}`);
  return done.stdout;
}

/** One query against the old D1 through wrangler (a temporary config that names the database). */
function query(sql, config) {
  const out = shell(`npx wrangler d1 execute DB --remote --json --config "${config}" --command "${sql}"`, path.dirname(config));
  const result = JSON.parse(out.slice(out.indexOf('[')));
  return result[0]?.results ?? [];
}

export function main(argv) {
  const write = argv.includes('--write');
  const temp = mkdtempSync(path.join(tmpdir(), 'autark-takeover-'));
  try {
    const config = path.join(temp, 'wrangler.json');
    writeFileSync(config, JSON.stringify({ name: D1.name, compatibility_date: '2026-09-17', d1_databases: [{ binding: 'DB', database_name: D1.name, database_id: D1.id }] }));
    const entries = query(ENTRIES, config);
    const ratings = query(RATINGS, config);
    console.log(`The old library holds ${entries.length} entries that teams shared, with ${ratings.length} ratings.`);
    if (!entries.length) { console.log('Nothing to take over.'); return; }
    if (!write) { console.log('Run it again with --write to put them into the branch library-index (one commit, pushed with your git login).'); return; }
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
    const tree = path.join(temp, 'index');
    try { shell('git fetch --quiet origin library-index', root); } catch {
      throw new Error('The branch library-index does not exist yet: let the Action run once (gh workflow run library.yml), then run this again.');
    }
    shell(`git worktree add --quiet --detach "${tree}" FETCH_HEAD`, root);
    try {
      const report = takeOver(tree, entries, ratings);
      for (const line of report.skipped) console.log(`skipped ${line}`);
      console.log(`${report.written} written, ${report.known} there already, ${report.ratings} ratings.`);
      shell('git add -A', tree);
      if (!shell('git status --porcelain', tree).trim()) { console.log('The index holds them already; nothing to push.'); return; }
      shell(`git commit --quiet -m "library: ${report.written} entries teams shared, taken over from the old library service"`, tree);
      shell('git push --quiet origin HEAD:library-index', tree);
      console.log('Pushed to library-index; the next daily run builds them into the catalogue (or now: gh workflow run library.yml).');
    } finally {
      shell(`git worktree remove --force "${tree}"`, root);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
