// A small GitHub for the tests, behind the `fetch` that github.mjs takes: repositories with commits, trees and raw files,
// requests, comments, merges, and the GraphQL questions the store asks, answered in the forms the real one uses (missing
// repository: null and a NOT_FOUND error with its alias; missing folder: null and no error; a link is mode 40960).
// `world.fault(address, body, init)` may answer first: a Response, or a throw, stands in for GitHub in trouble. `world.after`
// is called after each answer, so a test can push or merge between two steps.
// Owns: these answers. Never: reaches the network.

import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { answer } from '../answer.mjs';
import { github } from '../github.mjs';
import { run } from '../run.mjs';

export const STORE = 'teydra/autark-plugins';
const sha1 = (data) => createHash('sha1').update(data).digest('hex');
const blobSha = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const json = (body, status = 200) => new Response(body === undefined ? null : JSON.stringify(body), { status });
const MODE = { 100644: 33188, 100755: 33261, 120000: 40960, 160000: 57344 };

/** {path: text | bytes | {mode, content}} as a Map of path to {mode, bytes}. */
const entriesOf = (files) => new Map(Object.entries(files).map(([name, value]) => {
  const { mode = '100644', content } = typeof value === 'string' || Buffer.isBuffer(value) ? { content: value } : value;
  return [name, { mode, bytes: Buffer.from(content) }];
}));

export const PAGE = (title, more = '') => ({ 'index.html': `<title>${title}</title>\n<h1>${title}</h1>${more}\n` });
export const listing = (repo, at = '') => `{ "repo": "${repo}", "path": "${at}" }\n`;

export function world({ day = '2027-01-01' } = {}) {
  const repos = new Map();
  const pulls = new Map();
  const comments = [];
  const calls = [];
  const dirs = [];
  let count = 0;
  const w = { repos, pulls, comments, calls, day, fault: undefined, after: undefined };
  const now = () => Date.parse(`${w.day}T05:00:00Z`);
  const temp = (name) => { const dir = mkdtempSync(path.join(tmpdir(), `plugins-${name}-`)); dirs.push(dir); return dir; };
  w.clean = () => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); };

  /** An account; the same login always has the same number unless a test says otherwise. */
  const accounts = new Map();
  w.account = (login, over = {}) => {
    const known = accounts.get(login.toLowerCase());
    if (known) return Object.assign(known, over);
    const made = { login, id: 1000 + ++count, type: 'User', createdAt: '2020-05-01T10:00:00Z', ...over };
    accounts.set(login.toLowerCase(), made);
    return made;
  };
  w.repo = (name, files, over = {}) => {
    const made = { id: 5000 + ++count, node: `R_${count}`, name, owner: w.account(name.split('/')[0]), isPrivate: false, commits: new Map(), branches: {}, ...over };
    repos.set(made.node, made);
    if (files) w.push(name, files);
    return made;
  };
  const byName = (name) => [...repos.values()].findLast((repo) => repo.name.toLowerCase() === name.toLowerCase());
  /** A new commit with exactly these files at the head of `branch`; returns its sha. */
  w.push = (name, files, branch = 'main') => {
    const repo = byName(name);
    const entries = files instanceof Map ? files : entriesOf(files);
    const sha = sha1(`${name} ${++count}`);
    repo.commits.set(sha, entries);
    repo.branches[branch] = sha;
    return sha;
  };
  w.head = (name, branch = 'main') => byName(name).branches[branch];

  const store = w.repo(STORE, { 'README.md': '# Plugins\n', 'out.json': '{ "v": 1, "out": [] }\n', 'plugins/.gitkeep': '' });
  const arrivals = new Map();
  const mainFiles = () => store.commits.get(store.branches.main);
  /** Changes main as a merge does; `files` with undefined deletes. */
  w.toMain = (files, request) => {
    const next = new Map(mainFiles());
    for (const [name, value] of Object.entries(files)) {
      if (value === undefined) next.delete(name); else next.set(name, entriesOf({ [name]: value }).get(name));
      arrivals.set(name, { time: new Date(now() + ++count * 1000).toISOString(), request });
    }
    return w.push(STORE, next);
  };
  /** A request that changes main by `files`; `from`: the login that opened it. */
  w.request = (from, files, over = {}) => {
    const number = pulls.size + 1;
    const base = store.branches.main;
    const next = new Map(mainFiles());
    for (const [name, value] of Object.entries(files)) if (value === undefined) next.delete(name); else next.set(name, entriesOf({ [name]: value }).get(name));
    const head = sha1(`request ${number} ${++count}`);
    store.commits.set(head, next);
    pulls.set(number, { number, base, head, state: 'open', draft: false, merged: false, title: 'x', user: w.account(from), author_association: 'NONE', to: 'main', ...over });
    return number;
  };
  /** The author changes their request. */
  w.change = (number, files) => {
    const pull = pulls.get(number);
    const next = new Map(store.commits.get(pull.head));
    for (const [name, value] of Object.entries(files)) if (value === undefined) next.delete(name); else next.set(name, entriesOf({ [name]: value }).get(name));
    pull.head = sha1(`request ${number} ${++count}`);
    store.commits.set(pull.head, next);
  };

  const difference = (before, after) => {
    const files = [];
    const same = (a, b) => a.mode === b.mode && a.bytes.equals(b.bytes);
    for (const [name, entry] of after) if (!before.has(name)) files.push({ filename: name, status: 'added', sha: blobSha(entry.bytes) }); else if (!same(before.get(name), entry)) files.push({ filename: name, status: 'modified', sha: blobSha(entry.bytes) });
    for (const [name, entry] of before) {
      if (after.has(name)) continue;
      const to = files.find((file) => file.status === 'added' && file.sha === blobSha(entry.bytes));
      if (to) Object.assign(to, { status: 'renamed', previous_filename: name }); else files.push({ filename: name, status: 'removed', sha: blobSha(entry.bytes) });
    }
    return files;
  };

  // ---- GraphQL
  const treeOf = (repo, commit, folder) => {
    const entries = repo.commits.get(commit);
    const prefix = folder ? `${folder}/` : '';
    const below = entries && [...entries].filter(([name]) => name.startsWith(prefix)).map(([name, entry]) => [name.slice(prefix.length), entry]);
    return below?.length ? below : undefined;
  };
  const trees = new Map();
  const treeId = (below) => { const id = sha1(below.map(([name, { mode, bytes }]) => `${name} ${mode} ${blobSha(bytes)}`).sort().join('\n')); trees.set(id, below); return id; };
  const shape = (repo) => ({
    id: repo.node, databaseId: repo.id, nameWithOwner: repo.name, isPrivate: repo.isPrivate,
    owner: { __typename: repo.owner.type, login: repo.owner.login, ...(repo.owner.type === 'User' ? { databaseId: repo.owner.id, createdAt: repo.owner.createdAt } : {}) },
    defaultBranchRef: repo.branches.main ? { target: { oid: repo.branches.main } } : null,
  });
  function graphql({ query, variables: v }) {
    const data = {};
    const errors = [];
    const missing = (alias) => { data[alias] = null; errors.push({ type: 'NOT_FOUND', path: [alias], message: 'Could not resolve' }); };
    if (query.includes('...R }')) {
      for (const [, alias, n, kind] of query.matchAll(/(r(\d+)): (node|repository)\(/g)) {
        const repo = kind === 'node' ? repos.get(v[`n${n}`]) : byName(`${v[`o${n}`]}/${v[`n${n}`]}`);
        if (repo && !repo.gone) data[alias] = shape(repo); else missing(alias);
      }
    } else if (query.includes('object(expression:$e0)')) {
      for (const [, alias, n] of query.matchAll(/(r(\d+)): node\(/g)) {
        const repo = repos.get(v[`n${n}`]);
        const [commit, folder] = v[`e${n}`].split(/:(.*)/s);
        const below = treeOf(repo, commit, folder);
        data[alias] = { object: below ? { __typename: 'Tree', oid: treeId(below) } : null };
      }
    } else {
      const repo = byName(`${v.o}/${v.n}`);
      if (query.includes('entries')) {
        const [commit, folder] = v.e.split(':');
        const below = treeOf(repo, commit, folder);
        data.r = { object: below ? { entries: below.map(([name, { mode, bytes }]) => ({ name, mode: MODE[mode], type: 'blob', object: { byteSize: bytes.length, text: bytes.toString() } })) } : null };
      } else if (query.includes('file(path:$f)')) {
        const entry = repo.commits.get(v.c)?.get(v.f);
        data.r = { object: { file: entry ? { mode: MODE[entry.mode], size: entry.bytes.length } : null } };
        if (!entry) errors.push({ type: 'NOT_FOUND', path: ['r', 'object', 'file'], message: 'no file' });
      } else if (query.includes('history')) {
        data.r = { object: {} };
        for (const [, n] of query.matchAll(/h(\d+): history/g)) {
          const one = arrivals.get(v[`f${n}`]);
          data.r.object[`h${n}`] = { nodes: one ? [{ committedDate: one.time, associatedPullRequests: { nodes: one.request ? [{ number: one.request }] : [] } }] : [] };
        }
      } else throw new Error(`the fake does not know this question: ${query}`);
    }
    return json({ data, ...(errors.length ? { errors } : {}) });
  }

  // ---- REST and raw
  function raw(address) {
    const [, owner, name, commit, ...rest] = new URL(address).pathname.split('/').map(decodeURIComponent);
    const repo = byName(`${owner}/${name}`);
    const entry = !repo || repo.gone || repo.isPrivate ? undefined : repo.commits.get(commit)?.get(rest.join('/'));
    return entry ? new Response(entry.bytes) : new Response('404: Not Found', { status: 404 });
  }
  function rest(method, address, body) {
    const url = new URL(address);
    const at = decodeURIComponent(url.pathname);
    let hit;
    const is = (verb, pattern) => method === verb && (hit = pattern.exec(at));
    if (is('GET', /^\/repos\/([^/]+\/[^/]+)\/git\/trees\/(.+)$/)) {
      const below = trees.get(hit[2]);
      const folders = new Set(below.flatMap(([name]) => name.split('/').slice(0, -1).map((_, n, all) => all.slice(0, n + 1).join('/'))));
      return json({ truncated: byName(hit[1]).truncated === true, tree: [...[...folders].map((name) => ({ path: name, mode: '040000', type: 'tree' })), ...below.map(([name, { mode, bytes }]) => (mode === '160000' ? { path: name, mode, type: 'commit', sha: blobSha(bytes) } : { path: name, mode, type: 'blob', size: bytes.length, sha: blobSha(bytes) }))] });
    }
    if (!at.startsWith(`/repos/${STORE}/`)) return json({ message: 'Not Found' }, 404);
    if (is('GET', /\/pulls\/(\d+)$/)) {
      const pull = pulls.get(Number(hit[1]));
      return pull ? json({ ...pull, user: { id: pull.user.id, login: pull.user.login, type: pull.user.type }, head: { sha: pull.head, ref: pull.title }, base: { ref: pull.to, repo: { full_name: STORE } } }) : json({}, 404);
    }
    if (is('GET', /\/git\/ref\/heads\/(\w+)$/)) return store.branches[hit[1]] ? json({ object: { sha: store.branches[hit[1]] } }) : json({}, 404);
    if (is('GET', /\/compare\/(\w+)\.\.\.(\w+)$/)) {
      const pull = [...pulls.values()].find((one) => one.head === hit[2]);
      return json({ files: difference(store.commits.get(pull.base), store.commits.get(hit[2])) });
    }
    if (is('GET', /\/git\/blobs\/(\w+)$/)) {
      const entry = [...store.commits.values()].flatMap((files) => [...files.values()]).find(({ bytes }) => blobSha(bytes) === hit[1]);
      return json({ size: entry.bytes.length, encoding: 'base64', content: entry.bytes.toString('base64') });
    }
    if (is('GET', /\/contents\/(.+)$/)) {
      const entry = store.commits.get(url.searchParams.get('ref'))?.get(hit[1]);
      return entry ? new Response(entry.bytes) : json({}, 404);
    }
    if (is('PUT', /\/pulls\/(\d+)\/merge$/)) {
      const pull = pulls.get(Number(hit[1]));
      if (pull.head !== body.sha) return json({ message: 'Head branch was modified. Review and try the merge again.' }, 409);
      const files = difference(store.commits.get(pull.base), store.commits.get(pull.head));
      w.toMain(Object.fromEntries(files.map((file) => { const entry = store.commits.get(pull.head).get(file.filename); return [file.filename, entry && { mode: entry.mode, content: entry.bytes }]; })), pull.number);
      Object.assign(pull, { state: 'closed', merged: true, merge: body });
      return json({ merged: true });
    }
    if (is('GET', /\/issues\/(\d+)\/comments$/)) {
      const [size, at_] = [Number(url.searchParams.get('per_page') ?? 30), Number(url.searchParams.get('page') ?? 1) - 1];
      return json(comments.filter((one) => one.request === Number(hit[1])).slice(at_ * size, (at_ + 1) * size).map(({ id, body: text, by }) => ({ id, body: text, user: { login: by } })));
    }
    if (is('POST', /\/issues\/(\d+)\/comments$/)) { comments.push({ id: ++count, request: Number(hit[1]), body: body.body, by: 'github-actions[bot]' }); return json({}, 201); }
    if (is('DELETE', /\/issues\/comments\/(\d+)$/)) { comments.splice(comments.findIndex((one) => one.id === Number(hit[1])), 1); return new Response(null, { status: 204 }); }
    return json({ message: 'Not Found' }, 404);
  }

  w.fetch = async (address, init = {}) => {
    calls.push({ address, method: init.method ?? 'GET', headers: init.headers ?? {} });
    const body = init.body ? JSON.parse(init.body) : undefined;
    const faulty = await w.fault?.(address, body, init);
    const result = faulty ?? (address.startsWith('https://raw.githubusercontent.com/') ? raw(address)
      : address === 'https://api.github.com/graphql' ? graphql(body) : rest(init.method ?? 'GET', address, body));
    await w.after?.(address, body, init);
    return result;
  };
  w.hub = (options = {}) => github({ token: 'the-token', fetchImpl: w.fetch, pause: async () => {}, ...options });

  // ---- the two programs on this world
  w.answer = (number) => answer({ hub: w.hub(), store: STORE, number, now: now() });
  w.said = (number) => comments.filter((one) => one.request === number).map((one) => one.body).join('\n====\n');
  const index = temp('index');
  w.index = index;
  w.read = (name) => JSON.parse(readFileSync(path.join(index, name), 'utf8'));
  w.entry = (id) => w.read('plugins.json').plugins.find((plugin) => plugin.id === id);
  /** One daily run on `day`: main as a checkout, the index as the last run left it, then "pushed" to the branch. */
  w.run = async (day, options = {}) => {
    if (day) w.day = day;
    const main = temp('main');
    for (const [name, { bytes, mode }] of mainFiles()) if (mode === '100644') { mkdirSync(path.dirname(path.join(main, name)), { recursive: true }); writeFileSync(path.join(main, name), bytes); }
    const work = temp('work');
    cpSync(index, work, { recursive: true });
    const result = await run({ main, index: work, hub: w.hub(options.hub), store: STORE, commit: store.branches.main, rows: async () => [], now: now(), first: !store.branches.index, ...options });
    rmSync(index, { recursive: true });
    cpSync(work, index, { recursive: true });
    const files = {};
    for (const entry of readdirSync(index, { recursive: true, withFileTypes: true })) if (entry.isFile()) { const file = path.join(entry.parentPath, entry.name); files[path.relative(index, file).replaceAll('\\', '/')] = readFileSync(file); }
    w.push(STORE, files, 'index');
    return result;
  };
  /** Puts a plugin of `login` on main as a merged request would. */
  w.listed = (login, name, files, request = 900 + ++count) => {
    w.repo(`${login}/${name}`, files);
    w.toMain({ [`plugins/${login.toLowerCase()}.${name.toLowerCase()}.json`]: listing(`${login}/${name}`) }, request);
    return `${login.toLowerCase()}.${name.toLowerCase()}`;
  };
  return w;
}
