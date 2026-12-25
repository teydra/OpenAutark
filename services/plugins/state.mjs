// What the daily run keeps between two runs, in a checkout of the store's branch `index`:
//   plugins.json        the list the app reads (contract: format 1)
//   files/<hash>.txt    the file list of every version that is offered, waits, or was offered in the last OLD_DAYS days:
//                       an app that still holds yesterday's list finds its files too
//   state/plugins.json  one row per id that was ever listed, kept for good: the number of the account it belongs to (an
//                       id is never given to another one), its versions, what the last look at its repository gave
//   state/signals.json  who used and rated what, and where the reading of those rows stopped (counts.mjs)
// Only a missing branch is a first run, and the workflow is the one that knows (`first`). A branch with one or both of the
// first two JSON files missing or unreadable is an accident: load() throws, because a run that took it for a first one
// would forget every owner and every wait.
// Owns: these files' form and place. Never: decides what is in them, or commits (the workflow does).

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { addDays, HASH } from './rules.mjs';

const OLD_DAYS = 14;

export const EMPTY_SIGNALS = () => ({ v: 1, uses: {}, ratings: {}, days: {} });

function readJson(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
  let json;
  try { json = JSON.parse(text); } catch { /* said below */ }
  if (json?.v !== 1) throw new Error(`${path.basename(path.dirname(file))}/${path.basename(file)} cannot be read as format 1. Put its last good version back.`);
  return json;
}

/** {list, state, signals}; an empty store when there is nothing yet and this is the `first` run. */
export function load(dir, first = false) {
  const list = readJson(path.join(dir, 'plugins.json'));
  const state = readJson(path.join(dir, 'state', 'plugins.json'));
  if ((list === undefined) !== (state === undefined)) throw new Error('Of plugins.json and state/plugins.json only one is there. Put the last good version of the branch back.');
  if (list === undefined && !first) throw new Error('The branch index is there, but plugins.json and state/plugins.json are not. Put its last good version back.');
  return {
    list: list ?? { v: 1, run: 0, plugins: [] },
    state: state ?? { v: 1, plugins: {}, old: {} },
    signals: readJson(path.join(dir, 'state', 'signals.json')) ?? EMPTY_SIGNALS(),
  };
}

const kept = (row) => [row.pin, ...(row.noted ?? [])].filter(Boolean).map((version) => version.hash);

/** Writes everything; `lists`: a Map of hash to text for versions noted in this run. Removes file lists nobody can need. */
export function save(dir, { list, state, signals }, lists, today) {
  const files = path.join(dir, 'files');
  mkdirSync(files, { recursive: true });
  mkdirSync(path.join(dir, 'state'), { recursive: true });
  const used = new Set(Object.values(state.plugins).flatMap(kept));
  for (const hash of used) if (lists.has(hash)) writeFileSync(path.join(files, `${hash}.txt`), lists.get(hash));
  const old = {};
  for (const name of readdirSync(files)) {
    const hash = name.replace(/\.txt$/, '');
    if (used.has(hash)) continue;
    const since = state.old?.[hash] ?? today;
    if (HASH.test(hash) && addDays(since, OLD_DAYS) >= today) old[hash] = since;
    else rmSync(path.join(files, name), { recursive: true });
  }
  writeFileSync(path.join(dir, 'state', 'plugins.json'), `${JSON.stringify({ ...state, old }, null, 1)}\n`);
  writeFileSync(path.join(dir, 'state', 'signals.json'), `${JSON.stringify(signals)}\n`);
  writeFileSync(path.join(dir, 'plugins.json'), list.text);
}
