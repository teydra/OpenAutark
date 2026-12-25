// The two ends of the daily run: what stands in a checkout of the store's `main` (the listing files and out.json), and
// the list the app reads, plugins.json, format 1.
// The listing files came from strangers, so they are read as plain files only: a link is passed over, never followed.
// Two guards stand before the list is written:
//   - size: at most 4 MB, the newest listings wait. The app reads up to 8 MB, so a full list never breaks it;
//   - one bad run must not empty the store: with under 80 % of the last list's plugins nothing is written, unless a
//     person started the run with that allowance. A plugin whose file its author deleted, or that we took out, is no
//     loss. Up to five may go in one run, so that no single account (it has five at most) can stop everybody's updates.
// Owns: reading main, the entries' form, the two guards. Never: asks the network or decides about a plugin.

import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { numbersOf } from './counts.mjs';
import { code, idOfFile, LIMITS, parseListing, PLUGIN_ID } from './rules.mjs';
import { nextDue } from './versions.mjs';

const MAX_LIST = 4 * 1024 * 1024;
const MIN_KEPT = 0.8;

/** out.json's ids, from its text. Throws when it cannot be read: a run must never put back what was taken out. */
export function outIds(text) {
  const json = JSON.parse(text);
  if (json?.v !== 1 || !Array.isArray(json.out) || json.out.some((one) => typeof one?.id !== 'string' || !PLUGIN_ID.test(one.id))) throw new Error('out.json cannot be read as format 1');
  return new Set(json.out.map((one) => one.id));
}

/** {listings: Map of id to {repo, path} or {problems}, out: Set of ids}. */
export function readMain(dir) {
  const listings = new Map();
  for (const name of readdirSync(path.join(dir, 'plugins')).sort()) {
    const file = path.join(dir, 'plugins', name);
    const { id } = idOfFile(`plugins/${name}`);
    if (id === undefined || !lstatSync(file).isFile()) continue;
    listings.set(id, parseListing(readFileSync(file), `plugins/${name}`));
  }
  return { listings, out: outIds(readFileSync(path.join(dir, 'out.json'), 'utf8')) };
}

/** One plugin as plugins.json says it. A field without a value is left out. */
function entryOf(id, row, signals, today) {
  const { pin, noted, listed } = row;
  const next = nextDue(noted, today);
  return {
    id, repo: pin.repo, path: pin.path, commit: pin.commit, hash: pin.hash, files: pin.files, bytes: pin.bytes,
    title: pin.title, ...(pin.about ? { about: pin.about } : {}), ...(pin.icon ? { icon: pin.icon } : {}),
    dashboard: pin.dashboard, program: pin.program, internet: pin.internet, listed, since: pin.seen, ...(next ? { next } : {}), ...numbersOf(signals, id),
  };
}

/** The new list: {run, text, plugins, waiting}. `waiting`: how many had no room. */
export function buildList({ last, rows, listings, out, signals, today, limit = MAX_LIST }) {
  const offered = Object.entries(rows).filter(([id, row]) => row.pin && !row.ended && listings.has(id) && !out.has(id))
    .sort(([a, x], [b, y]) => (x.listed < y.listed ? -1 : x.listed > y.listed ? 1 : a < b ? -1 : 1));
  const run = last.run + 1;
  const head = `{"v":1,"run":${run},"at":"${today}","plugins":[`;
  const plugins = [];
  const lines = [];
  let size = Buffer.byteLength(head) + 4;
  for (const [id, row] of offered) {
    const entry = entryOf(id, row, signals, today);
    const text = JSON.stringify(entry);
    size += Buffer.byteLength(text) + 2;
    if (size > limit) break; // oldest listings first, so from here on only newer ones wait
    plugins.push(entry);
    lines.push(text);
  }
  return { run, plugins, text: `${head}${lines.length ? `\n${lines.join(',\n')}\n` : ''}]}\n`, waiting: offered.length - plugins.length };
}

/** Why this list must not replace the last one, '' when it may. */
export function shrunk({ last, plugins, listings, out }) {
  const now = new Set(plugins.map((plugin) => plugin.id));
  const before = last.plugins.map((plugin) => plugin.id).filter((id) => listings.has(id) && !out.has(id));
  const lost = before.filter((id) => !now.has(id));
  const tooMany = lost.length > LIMITS.perOwner && before.length - lost.length < before.length * MIN_KEPT;
  if (!tooMany && !(before.length && lost.length === before.length)) return '';
  return `The new list would lose ${lost.length} of ${before.length} plugins, so nothing was written. Look why, among them: ${lost.slice(0, 5).map((id) => code(id)).join(', ')}. If it is right, start the run by hand with "allow a smaller list".`;
}
