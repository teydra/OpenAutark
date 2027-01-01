// Builds what every Autark reads of the public library (DESIGN-2 04.12.2026 section 4): the catalogue – one light row per
// entry, crawled (state/repos.json) and shared by teams (shared/), with its ratings and uses (state/signals.json) – as
// catalog.json.gz, which the Action uploads as an asset of the release library-catalog, and its tiny catalog-meta.json
// { v: 1, built, sha256 (of the gz), bytes, count } in the branch library-index; and notes/<id>.json, the newest five notes
// of each rated entry in the catalogue. `stars` is the sum of the ratings and `votes` the number of raters, as the app's
// ranking (runtime/library/rank.ts) expects; `updated` is the UTC day (YYYY-MM-DD) its text last changed (the state files
// keep ms). An entry that is not of a trusted source (a repository sources.json lists as curated) and has three raters
// with an average below two is left out and named in signals.json `hidden` (DESIGN C3): each hide is a line of a public
// commit, and a later better average brings it back. A vanished entry, or one of a repository that is gone, is simply not
// in the catalogue. A shared entry's files lie in the branch (repo '', commit '': the app reads them at shared/<kind>/<id>/).
// `built` moves only when the entries changed: the gz is packed again with the last meta's `built` and kept when its sha256
// is the last one (gzip is the same bytes for the same input on one Node), so an unchanged catalogue changes no file, makes
// no commit and no upload, and no Autark downloads it again.
// An entry on the list state/taken-out.json (takeout.mjs) is left out, whatever its source says now.
// usage: node build.mjs --index <checkout of library-index> --asset <file outside it for catalog.json.gz>
// Never: reads the network, changes an entry's text, puts the catalogue itself into the branch, or writes anything but the
// asset, catalog-meta.json, notes/ and signals.json `hidden`.
// 04.12.2026: first version – the catalogue the Worker served as GET /catalog, now a file.
// 04.12.2026 (owner asked about 100,000 skills – a 60 MB file in the repository, downloaded by every Autark every day, is
// what GitHub may throttle): the catalogue is a gzipped release asset (no bandwidth limit) with a small meta in the branch,
// bounded to MAX_ENTRIES, best first. A shared entry's commit is '' (the app never used it), so the build no longer reads the
// last catalogue and needs no --commit.

import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { CATALOG_META } from '../../apps/desktop/src/shared/model/library.ts';
import { ENTRY_ID, readRepos, readShared, readSignals, readTakenOut, sha256, takenOutBy, writeSignals, writeText } from './index-store.mjs';

export const META_FILE = CATALOG_META;
export const NOTES_DIR = 'notes';
export const HIDE = { raters: 3, below: 2 };
/** A bound like a search engine's: about 12 MB of catalogue (3 MB gzipped) for every Autark, whatever GitHub holds. */
export const MAX_ENTRIES = 20_000;
/** The order the bound keeps, best first: team-shared and curated, then list, then topic-tagged, then the rest. */
const GROUP = { shared: 0, curated: 0, list: 1, tag: 2, open: 3 };
const NOTES = 5;

const day = (ts) => new Date(ts).toISOString().slice(0, 10);
/** `updated` as the app reads it: the UTC day the entry's text last changed ('' when unknown). */
const updatedDay = (ts) => (Number(ts) > 0 ? day(Number(ts)) : '');
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Best first: the group, then rated before unrated, then the repository's GitHub stars, then the id. */
const best = (a, b) => (GROUP[a.tier] ?? GROUP.open) - (GROUP[b.tier] ?? GROUP.open)
  || Number(b.row.votes > 0) - Number(a.row.votes > 0)
  || b.row.ghStars - a.row.ghStars
  || byId(a.row, b.row);

/**
 * The index as it stands in `dir`: {entries (the catalogue's rows, by id), notes (id → newest five), hidden (id → why),
 * counts}. At most `maxEntries` entries, the best by `best`; the rest is counted as `cut`.
 */
export function buildIndex(dir, { maxEntries = MAX_ENTRIES } = {}) {
  const { repos } = readRepos(dir);
  const signals = readSignals(dir);
  const isTakenOut = takenOutBy(readTakenOut(dir));
  let takenOut = 0;
  const all = [];
  const seen = new Set();
  const add = (row, tier) => {
    if (isTakenOut(row)) { takenOut += 1; return; }
    if (seen.has(row.id)) return; // one id, one entry: the crawled one came first
    seen.add(row.id);
    all.push({ row, tier });
  };
  for (const [repo, record] of Object.entries(repos)) {
    if (record.state === 'gone') continue;
    for (const entry of record.entries ?? []) {
      if (entry.gone) continue;
      add({
        id: entry.id, kind: entry.kind, name: entry.name, description: entry.description, license: entry.license, author: entry.author,
        repo, path: entry.path, commit: entry.commit, hash: entry.hash, files: entry.files ?? [], ghStars: record.stars ?? 0,
        stars: 0, votes: 0, uses: 0, flags: entry.flags ?? '', updated: updatedDay(entry.updated),
      }, record.tier);
    }
  }
  for (const entry of readShared(dir)) {
    add({
      id: entry.id, kind: entry.kind, name: entry.name, description: entry.description, license: 'CC0-1.0', author: '',
      repo: '', path: entry.path, commit: '', hash: entry.hash, files: entry.files, ghStars: 0,
      stars: 0, votes: 0, uses: 0, flags: entry.flags, updated: updatedDay(entry.updated), owner: entry.owner,
    }, 'shared');
  }

  const shown = [];
  const hidden = {};
  for (const item of all) {
    const { row } = item;
    const ratings = Object.values(signals.ratings[row.id] ?? {});
    row.stars = ratings.reduce((sum, rating) => sum + rating.stars, 0);
    row.votes = ratings.length;
    row.uses = (signals.uses[row.id] ?? []).length;
    if (item.tier !== 'curated' && row.votes >= HIDE.raters && row.stars / row.votes < HIDE.below) {
      hidden[row.id] = `${row.votes} raters, average ${(row.stars / row.votes).toFixed(1)}`;
      continue;
    }
    shown.push(item);
  }
  const entries = shown.sort(best).slice(0, maxEntries).map((item) => item.row).sort(byId);

  const notes = new Map();
  for (const row of entries) {
    if (!row.votes) continue;
    notes.set(row.id, Object.values(signals.ratings[row.id]).filter((rating) => rating.note).sort((a, b) => b.ts - a.ts).slice(0, NOTES)
      .map((rating) => ({ stars: rating.stars, note: rating.note, day: day(rating.ts) })));
  }
  const shared = entries.filter((entry) => entry.repo === '').length;
  return {
    entries, notes, hidden,
    counts: { entries: entries.length, crawled: entries.length - shared, shared, rated: notes.size, cut: shown.length - entries.length, max: maxEntries, takenOut },
  };
}

function readMeta(dir) {
  try { return JSON.parse(readFileSync(path.join(dir, META_FILE), 'utf8')); } catch { return undefined; }
}

/** The catalogue's bytes: the one form takeout.mjs writes too. */
export const pack = (built, entries) => gzipSync(JSON.stringify({ v: 1, built, entries }), { level: 9 });

/** Writes the catalogue to `asset` and its meta (`built` moves only when the entries changed), notes/ anew and signals.json
 *  `hidden`; returns the report (the build's commit message). */
export function writeIndex(dir, index, { asset, now = Date.now() }) {
  const last = readMeta(dir);
  const again = Number.isInteger(last?.built) ? pack(last.built, index.entries) : undefined;
  const same = again !== undefined && sha256(again) === last.sha256;
  const built = same ? last.built : now;
  const gz = same ? again : pack(built, index.entries);
  writeText(asset, gz);
  writeText(path.join(dir, META_FILE), `${JSON.stringify({ v: 1, built, sha256: sha256(gz), bytes: gz.length, count: index.entries.length })}\n`);
  rmSync(path.join(dir, NOTES_DIR), { recursive: true, force: true });
  for (const [id, list] of index.notes) if (ENTRY_ID.test(id)) writeText(path.join(dir, NOTES_DIR, `${id}.json`), `${JSON.stringify(list)}\n`);
  const signals = readSignals(dir);
  const was = signals.hidden;
  signals.hidden = index.hidden;
  writeSignals(dir, signals);
  const c = index.counts;
  return [
    `library index: ${c.entries} entries – ${c.crawled} from GitHub, ${c.shared} shared by teams; ${c.rated} rated${c.cut ? `; ${c.cut} more left out (at most ${c.max})` : ''}${c.takenOut ? `; ${c.takenOut} taken out` : ''}`,
    ...Object.entries(index.hidden).filter(([id]) => !(id in was)).map(([id, why]) => `hidden: ${id} – ${why}`),
    ...Object.keys(was).filter((id) => !(id in index.hidden)).map((id) => `shown again: ${id}`),
  ].join('\n');
}

export function main(argv) {
  const value = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  if (!value('--index') || !value('--asset')) throw new Error('usage: node build.mjs --index <checkout of library-index> --asset <file for catalog.json.gz>');
  const dir = path.resolve(value('--index'));
  const asset = path.resolve(value('--asset'));
  const inside = path.relative(dir, asset);
  if (!inside.startsWith('..') && !path.isAbsolute(inside)) throw new Error('--asset must lie outside the checkout: the catalogue is a release asset, not a file of the branch.');
  console.log(writeIndex(dir, buildIndex(dir), { asset }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
