// The two ends of the daily run: what stands in a checkout of the store's `main` (the listing files and out.json), and
// the list the app reads, plugins.json, format 1.
// The listing files came from strangers, so they are read as plain files only: a link is passed over, never followed.
// Two guards stand before the list is written, and neither of them stops the others' plugins:
//   - size: at most 4 MB, the newest listings wait. The app reads up to 8 MB, so a full list never breaks it;
//   - one bad run must not empty the store: when it would lose all plugins of the last list, or more than five and over
//     20 % of them, those stay in the list as they stood there ("held"), only without `next`, because nothing of theirs
//     comes out before they are back, and everything else goes through. The
//     run then ends red after its push (run.yml), and a person who has looked starts it with the allowance to let them
//     go. A plugin whose file its author deleted, or that we took out, is no loss and is never held. Up to five go
//     unheld, because one account has five at most. Holding is a matter of the list alone: the plugin's row keeps its
//     version and the waiting ones, so one that comes back goes on from there, and its new version begins its days anew.
// Owns: reading main, the entries' form, the two guards. Never: asks the network or decides about a plugin.

import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { numbersOf } from './counts.mjs';
import { idOfFile, LIMITS, parseListing, PLUGIN_ID } from './rules.mjs';
import { nextDue } from './versions.mjs';

const MAX_LIST = 4 * 1024 * 1024;
const MIN_KEPT = 0.8;

/** out.json from its text, a Map of id to reason. Throws when it cannot be read: a run must never put back what was taken out. */
export function takenOut(text) {
  const json = JSON.parse(text);
  if (json?.v !== 1 || !Array.isArray(json.out) || json.out.some((one) => typeof one?.id !== 'string' || !PLUGIN_ID.test(one.id))) throw new Error('out.json cannot be read as format 1');
  return new Map(json.out.map((one) => [one.id, one.why]));
}

/** {listings: Map of id to {repo, path} or {problems}, out: Map of id to reason}. */
export function readMain(dir) {
  const listings = new Map();
  for (const name of readdirSync(path.join(dir, 'plugins')).sort()) {
    const file = path.join(dir, 'plugins', name);
    const { id } = idOfFile(`plugins/${name}`);
    if (id === undefined || !lstatSync(file).isFile()) continue;
    listings.set(id, parseListing(readFileSync(file), `plugins/${name}`));
  }
  return { listings, out: takenOut(readFileSync(path.join(dir, 'out.json'), 'utf8')) };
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

/** The entries of the last list that this run would lose, when they are too many for one run; else []. */
function tooMany({ last, offered, listings, out }) {
  const before = last.plugins.filter(({ id }) => listings.has(id) && !out.has(id));
  const lost = before.filter(({ id }) => !offered.has(id));
  const many = lost.length > LIMITS.perOwner && before.length - lost.length < before.length * MIN_KEPT;
  return many || lost.length === before.length ? lost.map(({ next, ...entry }) => entry) : [];
}

/**
 * The new list: {run, text, plugins, waiting, held}. `waiting`: how many had no room. `held`: the ids that stay as they
 * stood in the last list; none with `allowSmaller`.
 */
export function buildList({ last, rows, listings, out, signals, today, allowSmaller = false, limit = MAX_LIST }) {
  // `removed`: a file that was deleted and came back does not count before the run has judged it like a new one
  const offered = new Map(Object.entries(rows).filter(([id, row]) => row.pin && !row.ended && row.removed === undefined && listings.has(id) && !out.has(id))
    .map(([id, row]) => [id, entryOf(id, row, signals, today)]));
  const held = allowSmaller ? [] : tooMany({ last, offered, listings, out });
  const all = [...offered.values(), ...held].sort((x, y) => (x.listed < y.listed ? -1 : x.listed > y.listed ? 1 : x.id < y.id ? -1 : 1));
  const run = last.run + 1;
  const head = `{"v":1,"run":${run},"at":"${today}","plugins":[`;
  const plugins = [];
  const lines = [];
  let size = Buffer.byteLength(head) + 4;
  for (const entry of all) {
    const text = JSON.stringify(entry);
    size += Buffer.byteLength(text) + 2;
    if (size > limit) break; // oldest listings first, so from here on only newer ones wait
    plugins.push(entry);
    lines.push(text);
  }
  return { run, plugins, text: `${head}${lines.length ? `\n${lines.join(',\n')}\n` : ''}]}\n`, waiting: all.length - plugins.length, held: held.map(({ id }) => id) };
}
