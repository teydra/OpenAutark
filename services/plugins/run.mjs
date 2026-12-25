// The daily run of the plugin store: looks at the head of every listed repository, notes new versions, lets out what has
// waited long enough (versions.mjs), counts installs and stars (counts.mjs) and writes the list the app reads.
// The steps: 1. the listing files on main and what the last run kept; 2. the heads of all repositories; 3. only where a
// folder changed, its files, held against the same rules as at the request, because a check at the request alone
// would let the second version bring what the first could not; 4. each plugin's versions; 5. the list, with its guard (list.mjs).
// What a stranger could try in between, and what stops it:
//   - a branch that moves while this reads: everything is read at the one commit GitHub named in step 2;
//   - two requests let in at once that together break a rule (one title, a sixth plugin): both are on main, but every
//     listing is judged again here, one after another in the order they were merged, and the later one is not taken;
//   - a repository that is given away, or whose name somebody else took over: it is asked by its node id and by the
//     number of its owner, never trusted by name;
//   - a repository that is made slow or breaks on purpose, or GitHub in trouble: no clear answer changes nothing;
//   - a listing deleted and added again, or a repository that vanishes and returns, to get around the wait: the row keeps
//     its version and those that wait, so it goes on where it stood and is never a first listing again;
//   - a version hidden while it waits, in a private repository or behind a listing that is gone or points elsewhere, and
//     shown again on its day: `away` in the row lets the wait begin anew, as the days are there for people to look;
//   - more from somebody whose plugin was taken out as harmful: barredBy (rules.mjs) lets nothing new of theirs in;
//   - two runs at once: the workflow lets one run at a time, and its push is refused when the branch moved, so nothing
//     is overwritten; the whole result is written at the end, or not at all.
// usage: node run.mjs --main <checkout of main> --index <checkout of index> --notes <file for comments.mjs>
// Owns: the order of these steps and each plugin's row. Never: runs or checks out an author's files, commits, comments.

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { count, readRows } from './counts.mjs';
import { sha256 } from './file-list.mjs';
import { github, Unsure } from './github.mjs';
import { buildList, readMain } from './list.mjs';
import { addDays, barredBy, code, dayOf, ownerProblems, RULES, titleProblem, titlesOf } from './rules.mjs';
import { readVersion } from './source.mjs';
import { load, save } from './state.mjs';
import { note, release } from './versions.mjs';

const AT_ONCE = 4;

/**
 * `rows()`: the new signed rows after a cursor. `clock()`: now; `until`: when to stop reading folders. `first`: the branch
 * index does not exist yet. Returns {summary, log, notes, list, held}; `held`: the plugins that the guard kept in the list.
 */
export async function run({ main, index, hub, store, commit, rows: signedRows, allowSmaller = false, first = false, now = Date.now(), clock = Date.now, until = Infinity }) {
  const today = dayOf(now);
  const { list: last, state, signals } = load(index, first);
  const { listings, out } = readMain(main);
  const log = [];
  const rows = state.plugins;

  // 1. who is listed, and where
  const plugins = [];
  for (const [id, listing] of listings) {
    const row = rows[id] ?? { noted: [] };
    if (listing.problems) log.push(`${id}: its file on main breaks a rule${row.pin ? ', the entry stays as it was' : ''}`);
    const place = listing.problems ? row.file : { repo: listing.repo, path: listing.path };
    if (!place) continue;
    const moved = row.file?.repo !== place.repo || row.file?.path !== place.path;
    plugins.push({ id, row, place, moved, fresh: !row.pin || row.removed !== undefined });
  }
  for (const [id, row] of Object.entries(rows)) if (row.pin && !listings.has(id)) { row.removed ??= today; row.away = true; }

  // 2. the heads, by node id where we know it; a repository that was made anew under its name is asked once more by it
  const heads = await hub.heads(plugins.map(({ row, place, moved }) => (row.node && !moved ? { node: row.node } : { repo: place.repo })));
  plugins.forEach((plugin, n) => { plugin.head = heads[n]; });
  const lost = plugins.filter(({ head, row, moved }) => head.state === 'gone' && row.node && !moved);
  const again = await hub.heads(lost.map(({ row }) => ({ repo: row.repo })));
  lost.forEach((plugin, n) => { if (again[n].state !== 'ok' || again[n].owner.id === plugin.row.owner) plugin.head = again[n]; });

  // 3. the folders that changed; those that waited longest for a look come first, so nobody waits for ever
  const lists = new Map();
  const there = plugins.filter(({ head }) => head.state === 'ok' && !head.isPrivate && head.commit);
  // what was read last counts again only while its file list is kept: a version nobody noted has none
  const listKept = ({ pin, noted, read }) => !read.version || [pin, ...noted].some((version) => version?.hash === read.version.hash);
  const same = ({ row, head, moved }) => !moved && row.repoId === head.id && row.read?.rules === RULES && listKept(row);
  const changed = there.filter((plugin) => !(same(plugin) && plugin.row.read.commit === plugin.head.commit));
  const trees = await hub.trees(changed.map(({ head, place }) => ({ node: head.node, commit: head.commit, path: place.path })));
  for (const plugin of there) if (!changed.includes(plugin)) plugin.read = plugin.row.read;
  const waiting = [];
  changed.forEach((plugin, n) => {
    const { state: answer, tree } = trees[n];
    if (answer !== 'ok') return;
    const { row, head } = plugin;
    if (tree && same(plugin) && row.read.tree === tree) {
      plugin.read = { ...row.read, commit: head.commit, ...(row.read.version ? { version: { ...row.read.version, commit: head.commit, repo: head.name } } : {}) };
    } else waiting.push({ plugin, tree });
  });
  waiting.sort((a, b) => ((a.plugin.row.looked ?? '') < (b.plugin.row.looked ?? '') ? -1 : 1));
  let read = 0;
  const reader = async () => {
    for (let next = waiting.shift(); next && clock() < until; next = waiting.shift()) {
      const { plugin: { id, place, head }, plugin, tree } = next;
      try {
        const { version, list, refused } = await readVersion(hub, { id, repo: head.name, commit: head.commit, path: place.path, tree });
        plugin.read = { commit: head.commit, tree, rules: RULES, ...(version ? { version: { ...version, repo: head.name, repoId: head.id, path: place.path } } : { refused }) };
        if (version) lists.set(version.hash, list);
        plugin.row.looked = today;
        read += 1;
      } catch (error) { if (!(error instanceof Unsure)) throw error; }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, reader));

  // 4. each plugin by the rules: those in the store first, then the new ones in the order they were merged
  const arrived = await hub.arrivals(store, commit, plugins.filter(({ moved, fresh }) => moved || fresh).map(({ id }) => `plugins/${id}.json`));
  const entry = ({ id, row }) => [id, { id, owner: row.owner, repo: row.repo, repoId: row.repoId, path: row.path, titles: titlesOf(row) }];
  const listed = new Map(plugins.filter(({ fresh }) => !fresh).map(entry));
  const others = (id) => [...listed.values()].filter((one) => one.id !== id);
  const titles = (id, owner) => others(id).filter((one) => one.owner !== owner).flatMap((one) => one.titles);
  const barred = barredBy(out, rows);
  const notes = [];
  const tell = ({ id, row }, sentences) => {
    const mark = sha256(sentences.join('\n')).slice(0, 16);
    log.push(`${id}: not taken, ${sentences.length} ${sentences.length === 1 ? 'reason' : 'reasons'}`);
    if (row.told?.mark !== mark) row.told = { mark, day: today };
    // said again on the next day, in case the comment did not get through; its mark keeps it from standing there twice
    if (row.request !== undefined && row.told.day >= addDays(today, -1)) notes.push({ request: row.request, id, mark, sentences, listed: row.pin !== undefined && !row.ended && row.removed === undefined });
  };

  const judge = (plugin) => {
    const { id, row, place, head, moved, fresh } = plugin;
    const arrival = arrived.get(`plugins/${id}.json`);
    // the comments belong under the request that listed the plugin, not under one that changed the file later
    if (arrival?.request !== undefined && (fresh || row.request === undefined)) row.request = arrival.request;
    // what an earlier run could not see for everybody; a listing that moves is away until it is taken at its new place
    const { away } = row;
    if (moved) row.away = true;
    if (head.state === 'unsure') { log.push(`${id}: no clear answer, stays as it was`); return; }
    if (head.state === 'gone' || head.isPrivate) {
      row.away = true;
      if (fresh || moved) tell(plugin, [`There is no public repository ${code(place.repo)}. Make it public, or correct "repo" in the file.`]);
      if (row.pin && !moved && !row.ended) { row.ended = { why: 'gone', day: today }; log.push(`${id}: ended, its repository is gone or private`); }
      return;
    }
    if (row.owner !== undefined && head.owner.id !== row.owner && !moved) {
      row.away = true;
      if (!row.ended) { row.ended = { why: 'owner', day: today }; log.push(`${id}: ended, its repository belongs to another account`); }
      return;
    }
    // the harmful one itself goes on noting: it is out of the list anyway, and its repaired version may wait meanwhile
    const stopped = out.get(id) === 'harmful' ? '' : barred(head);
    if (fresh || moved) {
      if (!arrival) { log.push(`${id}: no clear answer when it came, waits`); return; }
      const wrong = ownerProblems({ id, path: place.path, repo: head, known: row.owner === undefined ? undefined : row, others: others(id), now });
      if (fresh && stopped) wrong.push(stopped);
      if (wrong.length) { tell(plugin, wrong); return; }
    }
    // a new name of the same repository counts at once, also for a version from before
    for (const version of [row.pin, ...row.noted]) if (version?.repoId === head.id) version.repo = head.name;
    if (!head.commit) { tell(plugin, [`${code(head.name)} has no files yet.`]); return; }
    if (!plugin.read) { log.push(`${id}: its folder could not be read, stays as it was`); return; }
    const { version, refused } = plugin.read;
    if (row.pin && !fresh) delete row.ended;
    if (away) row.noted = [];
    delete row.away;
    const free = (one) => titleProblem(one.title, { owner: head.owner.id, others: titles(id, head.owner.id), kept: fresh ? undefined : row.pin.title });
    const wrong = stopped && version?.hash !== row.pin.hash ? [stopped] : refused ?? [free(version)].filter(Boolean);
    Object.assign(row, { read: plugin.read, node: head.node, repoId: head.id, repo: head.name, path: place.path, file: place });
    // a version that breaks a rule is not noted, and while it is the head nothing else comes out: with it the author
    // may have undone what waits, and we could not tell
    if (wrong.length) { tell(plugin, wrong); return; }
    if (fresh && row.pin) {
      // it was away, and somebody else may have taken a title of its versions since: it comes back with one that is free
      row.noted = row.noted.filter((one) => !free(one));
      const next = release(note(row, version, today), today, (one) => !free(one));
      if (free(next.pin)) { row.noted = next.noted; log.push(`${id}: back, waits for its new version, the title of the old one is taken`); return; }
    }
    if (fresh) { Object.assign(row, { owner: head.owner.id, listed: row.listed ?? today }); delete row.removed; delete row.ended; }
    const before = row.pin?.hash;
    Object.assign(row, release(note(row, version, today), today, (one) => !free(one)));
    row.login = head.owner.login;
    delete row.told;
    if (row.pin.hash !== before) log.push(`${id}: ${before ? 'a new version is out' : 'listed'}`);
    listed.set(...entry(plugin));
  };
  const time = ({ id }) => arrived.get(`plugins/${id}.json`)?.time ?? '';
  for (const plugin of plugins.filter(({ fresh }) => !fresh)) judge(plugin);
  for (const plugin of plugins.filter(({ fresh }) => fresh).sort((a, b) => Date.parse(time(a)) - Date.parse(time(b)) || (a.id < b.id ? -1 : 1))) judge(plugin);
  // a listing that was not taken yet has a row too: it keeps what was read and said, never an owner
  for (const { id, row } of plugins) rows[id] = row;

  // 5. the numbers and the list; nothing is on the disk before this point
  try { count(signals, await signedRows(signals.cursor), (id) => rows[id]?.pin !== undefined, now); } catch (error) { log.push(`installs and stars stay as they were: ${error.message}`); }
  const { held, ...list } = buildList({ last, rows, listings, out, signals, today, allowSmaller });
  if (held.length) log.push(`gone all at once, so they stay as they stood in the last list: ${held.join(', ')}`);
  save(index, { list, state, signals }, lists, today);
  const summary = `run ${list.run}: ${list.plugins.length} plugins, ${changed.length} changed, ${read} read${list.waiting ? `, ${list.waiting} wait for room in the list` : ''}${held.length ? `, ${held.length} held from the last list` : ''}`;
  return { summary, log, notes, list, held };
}

async function main(argv, env) {
  const value = (name) => { const at = argv.indexOf(name); if (at === -1 || !argv[at + 1]) throw new Error(`${name} is missing`); return argv[at + 1]; };
  const receiver = JSON.parse(readFileSync(new URL('../../apps/desktop/resources/feedback/receiver.json', import.meta.url), 'utf8'));
  const { summary, log, notes, held } = await run({
    main: value('--main'), index: value('--index'), hub: github({ token: env.GH_TOKEN }), store: env.STORE, commit: env.MAIN_COMMIT,
    rows: (cursor) => readRows(receiver, cursor), allowSmaller: env.ALLOW_SMALLER === 'true', first: env.FIRST === 'true', until: Date.now() + 40 * 60_000,
  });
  writeFileSync(value('--notes'), JSON.stringify(notes));
  // the workflow ends red by this, after its push and its comments
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `held=${held.length}\n`);
  // every line begins with a word of ours, so nothing in it can be a command to the workflow
  console.log([summary, ...log.map((text) => `- ${text}`)].join('\n'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2), process.env).catch((error) => { console.error(`The run stopped: ${error.message}`); process.exitCode = 1; });
}
