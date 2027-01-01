// Takes single entries out of the public library that is live now, for the day somebody reports a harmful one. Every other
// row stays exactly as it was and no new or changed text comes in, so it also works while the daily update
// (.github/workflows/library.yml) is paused. It needs no checkout of library-index: everything goes through GitHub's API.
// What one run with --write does, in this order:
//   1. keeps the former catalogue and where the branch stood in the --backup folder (what --undo reads)
//   2. uploads the new catalog.json.gz to the release library-catalog, then moves the branch library-index by one commit:
//      catalog-meta.json, state/taken-out.json (the list build.mjs and intake.mjs honour, so the entry does not return),
//      and without the entry's shared/ and notes/ files. Should the branch not move, the former catalogue goes back up.
//      The branch library-takeout stands while this step runs, so a second run started beside it stops before it changes
//      anything (each would put its own catalogue under the other's meta, and no Autark could read the library).
//   3. for a text a team shared: deletes its rows in Firestore (libshare) – after the list, so no intake brings it back
//   4. reads the public addresses every Autark reads until they show the new state (GitHub keeps the old file up to 5 min)
// Without --write it changes nothing: it shows the rows that go, the counts, and the command for the real run. That command
// names the commit it looked at (--head); when the index moved since, the real run refuses.
// usage: node takeout.mjs <entry id> [<entry id> ...] [--row <id of a libshare row>]   a row: a share that is not listed yet
//        node takeout.mjs --rows <name>                                               the libshare rows under a name
//        node takeout.mjs ... --write --head <commit> --backup <new folder>
//        node takeout.mjs --undo <that folder> [--write]
//        --repo owner/name   another repository than Autark's own (a rehearsal: rows in Firestore are shown, never deleted)
// Environment: GH_TOKEN (contents: write; reading works without), AUTARK_FIRESTORE_ACCOUNT (the JSON file of a service
// account of the project in receiver.json, as it is or in base64, with datastore.entities.get, .list and .delete).
// Never: changes another row, prints or keeps a shared text, brings a deleted row back, or reaches what README.md "Taking an
// entry out" names as out of reach (older commits, copies people saved, the author's own repository).

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { CATALOG_ASSET, LIBRARY_CATALOG_URL, LIBRARY_INDEX_URL } from '../../apps/desktop/src/shared/model/library.ts';
import { accountOf, loginFor } from '../remote-relay/src/number-store.ts';
import { META_FILE, NOTES_DIR, pack } from './build.mjs';
import { ENTRY_ID, sha256, SHARED_DIR, shareMark, TAKEN_OUT_FILE, takenOutOf, takenOutText } from './index-store.mjs';
import { fromDocument, keyOf } from './intake.mjs';

const REPO = 'teydra/OpenAutark';
const BRANCH = 'library-index';
const RELEASE = 'library-catalog';
const WORKFLOW = 'library.yml';
const API = 'https://api.github.com';
const UPLOADS = 'https://uploads.github.com';
const FIRESTORE = 'https://firestore.googleapis.com/v1';
const RECORD = 'takeout.json';
/** GitHub serves a branch's files up to 5 minutes old; twice that is given before the run says it did not arrive. */
const LOOK = { every: 15_000, times: 41 };
/** The branch that says a run is writing. One older than this was left by a run that broke off: writing takes seconds. */
const LOCK = 'library-takeout';
const LOCK_MS = 10 * 60_000;
/** After an error: how often, and how far apart, the two halves are brought together again. */
const AGAIN = { every: 5_000, times: 4 };
const HELP = 'node services/library/takeout.mjs';
/** What to do about a catalogue that is missing or does not fit its meta. */
const BROKEN = `another run is at work (wait a minute and look again), or one broke off: ${HELP} --undo <its backup folder> --write, then look again`;

// ---------------------------------------------------------------------------------------------------------------------
// GitHub

/** The calls on `repo`; an answer that is not ok throws with its status (and nothing of what was sent). */
function github({ repo, token, fetchImpl, now }) {
  async function call(method, url, body, headers = {}) {
    const at = `${method} ${new URL(url, API).pathname}`;
    const response = await fetchImpl(url.startsWith('https:') ? url : `${API}/repos/${repo}${url}`, {
      method, body, signal: AbortSignal.timeout(120_000),
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'autark-library-takeout', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    }).catch((error) => { throw new Error(`GitHub did not answer ${at} (${error.name === 'TimeoutError' ? 'no answer in time' : 'no connection'})`); });
    if (response.ok) return response;
    await response.body?.cancel();
    throw Object.assign(new Error(`GitHub answered ${response.status} to ${at}`), { status: response.status });
  }
  const json = async (method, url, value) => (await call(method, url, value && JSON.stringify(value))).json();
  const release = () => json('GET', `/releases/tags/${RELEASE}`);
  const head = async (branch = BRANCH) => (await json('GET', `/git/ref/heads/${branch}`)).object.sha;
  const locked = () => head(LOCK).catch((error) => { if (error.status === 404) return undefined; throw error; });
  return {
    json,
    head: () => head(),
    /** Makes the branch LOCK at the commit `sha` (GitHub makes a branch only once), or throws while another run holds it.
     *  One that is too old, or that the run `mine` being undone left behind, is taken over. */
    async lock(sha, mine) {
      for (let n = 0; ; n++) {
        try { await json('POST', '/git/refs', { ref: `refs/heads/${LOCK}`, sha }); return; } catch (error) {
          const held = await locked();
          if (held === sha) return; // it was made, only the answer got lost
          if (n === 2) throw error;
          if (held === undefined) continue;
          const until = Date.parse((await json('GET', `/git/commits/${held}`)).committer.date) + LOCK_MS;
          if (held !== mine && now() < until) throw new Error(`another run is writing, or broke off less than 10 minutes ago: nothing was changed. Look again without --write once it is done, at the latest at ${new Date(until).toISOString()}`);
          await call('DELETE', `/git/refs/heads/${LOCK}`);
        }
      }
    },
    async unlock(sha) { if (await locked() === sha) await call('DELETE', `/git/refs/heads/${LOCK}`); },
    text: async (sha) => Buffer.from((await json('GET', `/git/blobs/${sha}`)).content, 'base64').toString('utf8'),
    async asset() {
      const found = (await release()).assets.find((asset) => asset.name === CATALOG_ASSET);
      if (!found) throw Object.assign(new Error(`the release ${RELEASE} has no ${CATALOG_ASSET}: ${BROKEN}`), { missing: true });
      return Buffer.from(await (await call('GET', `/releases/assets/${found.id}`, undefined, { accept: 'application/octet-stream' })).arrayBuffer());
    },
    /** Puts `gz` up under another name first, so an upload that fails leaves the catalogue that is there. */
    async putAsset(gz) {
      const { id, assets } = await release();
      const temp = `${CATALOG_ASSET}.new`;
      for (const left of assets.filter((asset) => asset.name === temp)) await call('DELETE', `/releases/assets/${left.id}`);
      const up = await (await call('POST', `${UPLOADS}/repos/${repo}/releases/${id}/assets?name=${temp}`, gz, { 'content-type': 'application/gzip' })).json();
      if (up.size !== gz.length) throw new Error(`the upload arrived with ${up.size} of ${gz.length} bytes`);
      for (const old of assets.filter((asset) => asset.name === CATALOG_ASSET)) await call('DELETE', `/releases/assets/${old.id}`);
      await json('PATCH', `/releases/assets/${up.id}`, { name: CATALOG_ASSET });
    },
    async running() {
      try {
        const { workflow_runs: runs } = await json('GET', `/actions/workflows/${WORKFLOW}/runs?per_page=20`);
        return runs.some((run) => run.status !== 'completed');
      } catch (error) {
        if (error.status === 404) return false; // a rehearsal repository has no such workflow
        throw error;
      }
    },
  };
}

/** The index as it is live: where the branch stands, its files, the catalogue and the list. Throws when they do not fit. */
async function readLive(gh) {
  const head = await gh.head();
  const { tree: { sha: tree } } = await gh.json('GET', `/git/commits/${head}`);
  const listing = await gh.json('GET', `/git/trees/${tree}?recursive=1`);
  if (listing.truncated) throw new Error(`GitHub lists only a part of ${BRANCH}: a shared text could be missed`);
  const files = new Map(listing.tree.filter((item) => item.type === 'blob').map((item) => [item.path, item.sha]));
  if (!files.has(META_FILE)) throw new Error(`${BRANCH} has no ${META_FILE}`);
  const meta = JSON.parse(await gh.text(files.get(META_FILE)));
  const gz = await gh.asset();
  if (sha256(gz) !== meta.sha256) throw new Error(`the live catalogue does not match its meta: ${BROKEN}`);
  const text = gunzipSync(gz).toString('utf8');
  const catalog = JSON.parse(text);
  // the same rows written again must be the same text – else the untouched rows would change on the way
  if (catalog.v !== 1 || !Array.isArray(catalog.entries) || JSON.stringify(catalog) !== text) throw new Error('the live catalogue has a form this command does not know');
  const list = takenOutOf(files.has(TAKEN_OUT_FILE) ? JSON.parse(await gh.text(files.get(TAKEN_OUT_FILE))) : undefined);
  return { head, tree, files, meta, gz, catalog, list };
}

// ---------------------------------------------------------------------------------------------------------------------
// Firestore: the rows of libshare. Only who, when and under which name is read – never the text.

const FIELDS = ['name', 'kind', 'pub', 'at'];

function firestore({ project, account, fetchImpl }) {
  const login = loginFor(account, fetchImpl);
  const documents = `projects/${project}/databases/(default)/documents`;
  async function call(method, url, body) {
    const response = await fetchImpl(`${FIRESTORE}/${url}`, {
      method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60_000),
      headers: { authorization: `Bearer ${await login.token()}`, 'content-type': 'application/json' },
    });
    if (response.ok) return response.json();
    await response.body?.cancel();
    throw new Error(`Firestore answered ${response.status} to ${method} in libshare${response.status === 403 ? ' – the account needs datastore.entities.get, .list and .delete' : ''}`);
  }
  const asRow = (doc) => ({ ...fromDocument(doc), key16: keyOf(fromDocument(doc).pub)?.key16, updateTime: doc.updateTime });
  return {
    async row(id) {
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) throw new Error(`--row ${id}: not the id of a row`);
      const row = asRow(await call('GET', `${documents}/libshare/${id}?${FIELDS.map((field) => `mask.fieldPaths=${field}`).join('&')}`));
      if (!row.key16 || !ENTRY_ID.test(row.name ?? '')) throw new Error(`--row ${id}: a row without a name or key`);
      return row;
    },
    async named(name) {
      const answer = await call('POST', `${documents}:runQuery`, { structuredQuery: {
        select: { fields: FIELDS.map((fieldPath) => ({ fieldPath })) }, from: [{ collectionId: 'libshare' }],
        where: { fieldFilter: { field: { fieldPath: 'name' }, op: 'EQUAL', value: { stringValue: name } } },
      } });
      return answer.filter((item) => item.document).map((item) => asRow(item.document));
    },
    /** Deletes the row as it was read; one that changed or is gone meanwhile answers with an error. */
    remove: (row) => call('DELETE', `${row.doc}?currentDocument.updateTime=${encodeURIComponent(row.updateTime)}`),
  };
}

const rowLine = (row) => `  ${row.doc.split('/').at(-1)}  ${row.kind} ${row.name}, key ${(row.key16 ?? 'unreadable').slice(0, 8)}, sent ${row.at}`;

// ---------------------------------------------------------------------------------------------------------------------
// The plan: what would be live afterwards

/**
 * The live index without `ids` and without what the keys in `shares` ([{key16, name}]) sent under those names.
 * {gone, kept, gz, meta, list, drop (files of the branch), shares}; gz is undefined when the catalogue stays as it is.
 */
export function planTakeout(live, { ids, shares = [], now }) {
  const { entries } = live.catalog;
  const names = new Set(ids);
  // a row of a share that is listed already: its entry goes too
  for (const share of shares) for (const row of entries) if (row.repo === '' && row.owner === share.key16 && row.name === share.name) names.add(row.id);
  for (const id of names) {
    if (Object.hasOwn(live.list.entries, id)) throw new Error(`${id} is taken out already`);
    if (!entries.some((row) => row.id === id)) throw new Error(`${id}: no entry of the live catalogue has that id – nothing was changed`);
  }
  const gone = entries.filter((row) => names.has(row.id));
  const kept = entries.filter((row) => !names.has(row.id));
  const hashes = new Set(gone.filter((row) => row.repo).map((row) => row.hash));
  const twins = kept.filter((row) => hashes.has(row.hash)).map((row) => row.id);
  if (twins.length) throw new Error(`the same text is also listed as ${twins.join(', ')}: name ${twins.length > 1 ? 'them' : 'it'} too`);

  const sharers = [...shares, ...gone.filter((row) => row.repo === '').map((row) => ({ key16: row.owner, name: row.name }))]
    .filter((share, i, all) => all.findIndex((other) => other.key16 === share.key16 && other.name === share.name) === i);
  const at = new Date(now).toISOString();
  const list = {
    // a crawled text is known by its hash too; a shared one's hash names its sender and time, and a secret's hash helps nobody
    entries: { ...live.list.entries, ...Object.fromEntries(gone.map((row) => [row.id, row.repo ? { at, hash: row.hash } : { at }])) },
    shares: { ...live.list.shares },
  };
  for (const { key16, name } of sharers) list.shares[shareMark(key16, name)] ??= { at };

  const drop = gone.flatMap((row) => [`${NOTES_DIR}/${row.id}.json`, ...[...live.files.keys()].filter((file) => row.repo === '' && file.startsWith(`${SHARED_DIR}/${row.kind}/${row.id}/`))])
    .filter((file) => live.files.has(file));
  const gz = gone.length ? pack(now, kept) : undefined;
  if (gz) {
    const again = JSON.parse(gunzipSync(gz).toString('utf8')).entries;
    const left = entries.filter((row) => !names.has(row.id));
    if (again.length !== left.length || again.some((row, i) => JSON.stringify(row) !== JSON.stringify(left[i]))) throw new Error('another row would change – nothing was changed');
  }
  const meta = gz ? { v: 1, built: now, sha256: sha256(gz), bytes: gz.length, count: kept.length } : live.meta;
  return { gone, kept, gz, meta, list, drop, shares: sharers, listed: takenOutText(list) !== takenOutText(live.list) };
}

// ---------------------------------------------------------------------------------------------------------------------
// The writing

/** One commit on `parent`, not yet on the branch. */
async function commit(gh, { parent, tree, message }) {
  const user = await gh.json('GET', `${API}/user`);
  const author = { name: user.login, email: `${user.id}+${user.login}@users.noreply.github.com` };
  return (await gh.json('POST', '/git/commits', { message, tree, parents: [parent], author })).sha;
}

/**
 * The catalogue `gz` up, then the branch from `from` to `to`; returns only when the branch is at `to`. An answer that got lost or
 * comes late says nothing about what is live, so after an error the branch is asked where it stands, its move is tried again,
 * and the catalogue that fits goes up: `gz` at `to`, `former` at `from`.
 */
async function publish(gh, { from, to, gz, former, mine, undoing, wait }) {
  if (await gh.running()) throw new Error(`a run of ${WORKFLOW} is under way: wait for its end, then look again`);
  try {
    await gh.lock(to, mine);
    if (await gh.head() !== from) throw new Error('the index changed meanwhile: look again without --write');
    const move = () => gh.json('PATCH', `/git/refs/heads/${BRANCH}`, { sha: to, force: false });
    let moving = false;
    let first;
    try {
      if (gz) await gh.putAsset(gz);
      moving = true;
      await move();
      return;
    } catch (error) { first = error.message; }
    const final = (text) => Object.assign(new Error(`${first}; ${text}`), { final: true });
    for (let n = 1; n <= AGAIN.times; n++) {
      if (n > 1) await wait(AGAIN.every);
      try {
        let head = await gh.head();
        if (head === from && moving && n < AGAIN.times) {
          await move().catch(() => {});
          head = await gh.head();
          if (head === from) continue;
        }
        if (head !== from && head !== to) throw final(`something else moved ${BRANCH} meanwhile. Look again without --write: it says whether the library is whole`);
        const fits = head === to ? gz : former;
        if (gz) {
          if (!fits) break; // an undo that found no catalogue has none to go back to
          const live = await gh.asset().catch((error) => { if (error.missing) return undefined; throw error; });
          if (!live || sha256(live) !== sha256(fits)) await gh.putAsset(fits);
          if (await gh.head() !== head) { n = Math.min(n, AGAIN.times - 1); continue; } // the late move arrived just now
        }
        if (head === to) return;
        throw final('NOTHING was changed: the library is as it was before this run. Look again in a minute, then repeat it (a takeout needs a new --backup folder)');
      } catch (error) { if (error.final) throw error; }
    }
    throw final(`it is NOT certain what is live now. Once GitHub answers, look again without --write. Only if that says the catalogue is missing or does not match: ${undoing}`);
  } finally {
    await gh.unlock(to).catch(() => {}); // one that stays is taken over after LOCK_MS
  }
}

/** Reads what every Autark reads, without a sign-in, until it is `meta` and its catalogue and the `gone` files answer 404. */
async function lookOutside({ repo, meta, absent = [], files = [], fetchImpl, wait, log }) {
  const at = (url) => url.replace(REPO, repo);
  const get = (url) => fetchImpl(at(url), { signal: AbortSignal.timeout(60_000) });
  let why = '';
  log('Reading it back from outside: GitHub shows the former state for up to 5 minutes. Stopping now changes nothing.');
  for (let n = 0; n < LOOK.times; n++) {
    if (n) await wait(LOOK.every);
    try {
      const response = await get(`${LIBRARY_INDEX_URL}${META_FILE}`);
      const seen = response.ok ? await response.json() : {};
      if (seen.sha256 !== meta.sha256) { why = 'the public meta is still the former one'; continue; }
      const asset = await get(LIBRARY_CATALOG_URL);
      const gz = asset.ok ? Buffer.from(await asset.arrayBuffer()) : Buffer.alloc(0);
      if (sha256(gz) !== meta.sha256) { why = 'the public catalogue does not match the public meta'; continue; }
      const { entries } = JSON.parse(gunzipSync(gz).toString('utf8'));
      const still = absent.filter((id) => entries.some((row) => row.id === id));
      if (still.length || entries.length !== meta.count) throw Object.assign(new Error(`the public catalogue is not the new one (${entries.length} rows, still there: ${still.join(', ') || 'none'})`), { final: true });
      const open = [];
      for (const file of files) if ((await get(`${LIBRARY_INDEX_URL}${file}`)).status !== 404) open.push(file);
      if (open.length) { why = `still readable: ${open.join(', ')}`; continue; }
      log(`Read back from outside: the catalogue matches its meta (sha256 ${meta.sha256.slice(0, 12)}…), ${entries.length} rows${files.length ? '; the shared files answer 404' : ''}.`);
      return;
    } catch (error) {
      if (error.final) throw error;
      why = error.message;
    }
  }
  throw new Error(`It is written, but not seen from outside yet: ${why}. Open ${at(LIBRARY_INDEX_URL)}${META_FILE} in a few minutes: it has to say "sha256":"${meta.sha256}"`);
}

// ---------------------------------------------------------------------------------------------------------------------

async function undo({ gh, folder, write, outside, log }) {
  const record = JSON.parse(readFileSync(path.join(folder, RECORD), 'utf8'));
  if (record.repo !== outside.repo) throw new Error(`that backup is of ${record.repo}`);
  const former = readFileSync(path.join(folder, CATALOG_ASSET));
  if (sha256(former) !== record.meta.sha256) throw new Error('the catalogue in the backup folder is not the one its record names');
  const head = await gh.head();
  if (head !== record.head && head !== record.commit) throw new Error(`the index moved on since (${head.slice(0, 12)}): putting the former catalogue back would drop what came after. README.md "Taking an entry out" says how one entry returns`);
  const live = await gh.asset().catch(() => undefined); // a run that broke off may have left none
  const gz = live && sha256(live) === record.meta.sha256 ? undefined : former;
  log(`Puts back: ${[...record.ids, ...(record.shares ? [`${record.shares} name(s) for their senders`] : [])].join(', ')} – ${record.meta.count} rows, the catalogue and the branch's files as they were at ${record.head.slice(0, 12)}.`);
  log('A row deleted in Firestore does not come back.');
  if (!write) { log('Nothing was changed. For real: the same command with --write'); return 0; }
  const undoing = `${HELP} --undo "${folder}"${outside.repo === REPO ? '' : ` --repo ${outside.repo}`} --write`;
  if (head === record.head) { // the run broke off before its branch moved
    if (await gh.running()) throw new Error(`a run of ${WORKFLOW} is under way: wait for its end, then look again`);
    try {
      await gh.lock(record.commit, record.commit);
      if (gz) await gh.putAsset(gz);
    } finally { await gh.unlock(record.commit).catch(() => {}); }
  } else {
    const to = await commit(gh, { parent: head, tree: record.tree, message: `library: put back ${record.ids.join(', ') || 'a share'}` });
    await publish(gh, { from: head, to, gz, former: live, mine: record.commit, undoing, wait: outside.wait });
  }
  await lookOutside({ ...outside, meta: record.meta });
  log('Done: the former catalogue is back.');
  return 0;
}

function options(argv) {
  const out = { ids: [], rows: [] };
  const values = { '--row': (value) => out.rows.push(value), '--rows': 'name', '--head': 'head', '--backup': 'backup', '--undo': 'undo', '--repo': 'repo' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--write') { out.write = true; continue; }
    const take = Object.hasOwn(values, arg) ? values[arg] : undefined;
    if (!take) { if (!ENTRY_ID.test(arg)) throw new Error(`${arg}: not an entry id`); out.ids.push(arg); continue; }
    const value = argv[++i];
    if (!value || value.startsWith('--')) throw new Error(`${arg} needs a value`);
    if (typeof take === 'function') take(value); else out[take] = value;
  }
  return out;
}

/** Runs the command; the exit code: 0 done (or only looked), 2 taken out but a row in Firestore is left to delete. */
export async function main(argv, { env = process.env, fetchImpl = fetch, log = console.log, now = Date.now, wait = (ms) => new Promise((done) => { setTimeout(done, ms); }) } = {}) {
  const asked = options(argv);
  const repo = asked.repo ?? REPO;
  const rehearsal = repo.toLowerCase() !== REPO.toLowerCase(); // Firestore has no second one: its rows are the real library's
  const { project } = JSON.parse(readFileSync(new URL('../../apps/desktop/resources/feedback/receiver.json', import.meta.url), 'utf8'));
  const account = env.AUTARK_FIRESTORE_ACCOUNT ? accountOf(env.AUTARK_FIRESTORE_ACCOUNT) : undefined;
  if (env.AUTARK_FIRESTORE_ACCOUNT && account?.project !== project) throw new Error(`AUTARK_FIRESTORE_ACCOUNT is no service account of ${project}`);
  const store = account && firestore({ project, account, fetchImpl });
  if ((asked.rows.length || asked.name) && !store) throw new Error('the rows in Firestore need AUTARK_FIRESTORE_ACCOUNT');
  if (asked.name) {
    const rows = await store.named(asked.name);
    log(rows.length ? `Rows in libshare under ${asked.name}:\n${rows.map(rowLine).join('\n')}` : `No row in libshare under ${asked.name}.`);
    return 0;
  }
  if (asked.write && !env.GH_TOKEN) throw new Error('--write needs GH_TOKEN');
  const token = env.GH_TOKEN?.trim();
  if (token && !/^[\x21-\x7e]+$/.test(token)) throw new Error('GH_TOKEN is no token: it holds a space, a line break or a special character'); // fetch would quote it in its error
  const gh = github({ repo, token, fetchImpl, now });
  const outside = { repo, fetchImpl, wait, log };
  if (asked.undo) return undo({ gh, folder: path.resolve(asked.undo), write: asked.write, outside, log });
  if (!asked.ids.length && !asked.rows.length) throw new Error('usage: node takeout.mjs <entry id> [<entry id> ...] [--row <row id>] [--write --head <commit> --backup <new folder>] | --rows <name> | --undo <folder> [--write]');

  // Look: the live index, the rows, the plan.
  const live = await readLive(gh);
  const shares = [];
  for (const id of asked.rows) { const { key16, name } = await store.row(id); shares.push({ key16, name }); }
  const plan = planTakeout(live, { ids: asked.ids, shares, now: now() });
  const rows = [];
  if (store) for (const share of plan.shares) rows.push(...(await store.named(share.name)).filter((row) => row.key16 === share.key16));
  const rowsLeft = plan.shares.length > 0 && !store;

  log(`The live library: ${live.catalog.entries.length} rows, ${BRANCH} at ${live.head}`);
  for (const row of plan.gone) log(`  goes: ${row.id} – ${row.kind}, ${row.repo ? `${row.repo}/${row.path} at ${row.commit.slice(0, 12)}` : `shared by key ${row.owner.slice(0, 8)}`}, ${row.votes} ratings`);
  log(`Afterwards: ${plan.kept.length} rows; every other row is unchanged, letter by letter.`);
  for (const file of plan.drop) log(`  file that leaves the branch: ${file}`);
  if (rows.length) log(`${rehearsal ? 'A rehearsal (--repo): these rows in Firestore are the real library\'s and stay' : 'Rows in Firestore that are deleted for good'}:\n${rows.map(rowLine).join('\n')}`);
  else if (store && plan.shares.length) log('No row in Firestore is left of it.');
  if (rowsLeft) log('NOT covered: a shared text also lies in Firestore (libshare), and AUTARK_FIRESTORE_ACCOUNT is not set. Its row stays until you delete it.');
  if (!asked.write) {
    const again = [...asked.ids, ...asked.rows.flatMap((id) => ['--row', id]), ...(asked.repo ? ['--repo', repo] : [])].join(' ');
    log(`Nothing was changed. For real: node services/library/takeout.mjs ${again} --write --head ${live.head} --backup <new folder>`);
    return 0;
  }

  // Write.
  if (asked.head !== live.head) throw new Error(asked.head ? 'the index changed since that --head: look again without --write' : '--write needs --head <commit>: the run without --write names it');
  if (plan.listed) {
    if (!asked.backup) throw new Error('--write needs --backup <new folder>');
    const folder = path.resolve(asked.backup);
    if (existsSync(folder) && readdirSync(folder).length) throw new Error(`${folder} is not empty`);
    mkdirSync(folder, { recursive: true });
    const ids = plan.gone.map((row) => row.id);
    const file = (name, content) => ({ path: name, mode: '100644', type: 'blob', content });
    const { sha: tree } = await gh.json('POST', '/git/trees', { base_tree: live.tree, tree: [
      ...(plan.gz ? [file(META_FILE, `${JSON.stringify(plan.meta)}\n`)] : []), file(TAKEN_OUT_FILE, takenOutText(plan.list)),
      ...plan.drop.map((name) => ({ path: name, mode: '100644', type: 'blob', sha: null })),
    ] });
    const to = await commit(gh, { parent: live.head, tree, message: `library: take out ${ids.join(', ') || 'a share that is not listed yet'}` });
    writeFileSync(path.join(folder, CATALOG_ASSET), live.gz);
    writeFileSync(path.join(folder, RECORD), `${JSON.stringify({ repo, ids, shares: plan.shares.length, head: live.head, tree: live.tree, meta: live.meta, commit: to }, null, 1)}\n`);
    log(`The former catalogue is kept in ${folder}`);
    const undoing = `${HELP} --undo "${folder}"${asked.repo ? ` --repo ${repo}` : ''} --write`;
    await publish(gh, { from: live.head, to, gz: plan.gz, former: live.gz, undoing, wait });
    log(`Written: ${BRANCH} is at ${to}. To undo: ${undoing}`);
  }
  if (rows.length && !rehearsal) {
    // every row is tried, and what a second look finds decides: a row may be gone although its answer got lost
    const errors = [];
    for (const row of rows) await store.remove(row).catch((error) => errors.push(error.message));
    const left = [];
    try {
      for (const share of plan.shares) left.push(...(await store.named(share.name)).filter((row) => row.key16 === share.key16));
    } catch (error) { throw new Error(`${errors[0] ?? error.message}. The library is done. Firestore does not say which rows are left: ${plan.shares.map((share) => `${HELP} --rows ${share.name}`).join('   and   ')}`); }
    if (left.length) throw new Error(`${errors.length ? `${errors[0]}. ` : ''}The library is done, ${left.length} row(s) in Firestore are still there:\n${left.map(rowLine).join('\n')}\nTo finish: ${HELP} ${left.map((row) => `--row ${row.doc.split('/').at(-1)}`).join(' ')}`);
    log(`Deleted in Firestore: ${rows.length} row(s); a second look finds none.`);
  }
  if (plan.listed) await lookOutside({ ...outside, meta: plan.meta, absent: plan.gone.map((row) => row.id), files: plan.drop.filter((name) => name.startsWith(`${SHARED_DIR}/`)) });
  if (rowsLeft) { log('Taken out of the library. STILL TO DO: the row in Firestore (see above).'); return 2; }
  log('Done.');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { console.error(error.message); process.exitCode = 1; });
}
