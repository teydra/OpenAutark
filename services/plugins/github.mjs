// GitHub as the plugin store asks it: heads of many repositories in one question, a folder's tree, a file's bytes.
// Everything that comes back is data; nothing is checked out, run or followed.
// What matters most here is the difference between three answers: "there", "not there" and "no clear answer". Only a
// clear "not there" may ever end a plugin, so a server error, a timeout, a limit, or an error GitHub ties to no
// repository is thrown as Unsure, and whoever asked leaves things as they were.
// A workflow's token has 1000 REST calls an hour, so heads are asked by GraphQL, 50 at a time, and the REST calls are
// counted: at `budget` the client says Unsure itself and the rest waits for the next run.
// Text from strangers goes to GitHub only as a GraphQL variable or as an encoded part of an address.
// Owns: the calls, the retries, the three answers. Never: sends the token anywhere but to the API, or prints an answer.

import { createHash } from 'node:crypto';

const BATCH = 50;
const TRIES = 3;
const TIMEOUT_MS = 30_000;

/** No clear answer: nothing may be concluded from it. */
export class Unsure extends Error {}

const REPOSITORY = `fragment R on Repository { id databaseId nameWithOwner isPrivate
  owner { __typename login ... on User { databaseId createdAt } }
  defaultBranchRef { target { oid } } }`;

const encoded = (path) => path.split('/').map(encodeURIComponent).join('/');

/** The address of a file as the contract words it: each part encoded on its own, an empty path adds nothing. */
export const rawAddress = (repo, commit, path, file, base = 'https://raw.githubusercontent.com') =>
  [base, encoded(repo), commit, ...(path ? [encoded(path)] : []), encoded(file)].join('/');

export function github({ token, fetchImpl = fetch, api = 'https://api.github.com', raw, budget = 800, pause = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
  let calls = 0;

  /** One answer with a status that says something, tried again when it says nothing. Only for questions, never for a change. */
  async function ask(address, init, tries) {
    let last = 'no answer';
    for (let n = 0; n < tries; n++) {
      if (n) await pause(1000 * 2 ** n);
      let answer;
      try { answer = await fetchImpl(address, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }); } catch (error) { last = error.name === 'TimeoutError' ? 'no answer in time' : 'no connection'; continue; }
      if (answer.status < 500 && answer.status !== 429 && !limited(answer)) return answer;
      last = `answer ${answer.status}`;
    }
    throw new Unsure(last);
  }
  const limited = (answer) => answer.status === 403 && (answer.headers.get('x-ratelimit-remaining') === '0' || answer.headers.has('retry-after'));

  /** A REST call: {status, body}. `body` is JSON, or the text as it stands with `text`. */
  async function rest(method, path, { body, text } = {}) {
    if (++calls > budget) throw new Unsure('this run has used up its calls');
    const headers = { accept: text ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'autark-plugins', authorization: `Bearer ${token}` };
    const answer = await ask(api + path, { method, headers, redirect: 'follow', ...(body ? { body: JSON.stringify(body) } : {}) }, method === 'GET' ? TRIES : 1);
    const content = await answer.text().catch(() => { throw new Unsure('the answer broke off'); });
    if (text) return { status: answer.status, body: content };
    try { return { status: answer.status, body: content === '' ? undefined : JSON.parse(content) }; } catch { throw new Unsure('the answer was not JSON'); }
  }

  /** A REST question that has to be answered with 200. */
  async function get(path, options) {
    const { status, body } = await rest('GET', path, options);
    if (status !== 200) throw new Unsure(`answer ${status}`);
    return body;
  }

  /** A GraphQL question: {data, errors}. Errors stay with their alias, one that belongs to none makes all of it Unsure. */
  async function graphql(query, variables) {
    const headers = { 'content-type': 'application/json', 'user-agent': 'autark-plugins', authorization: `Bearer ${token}` };
    const answer = await ask(`${api}/graphql`, { method: 'POST', headers, body: JSON.stringify({ query, variables }) }, TRIES);
    const body = await answer.json().catch(() => undefined);
    const errors = body?.errors ?? [];
    if (answer.status !== 200 || !body?.data || errors.some((error) => !Array.isArray(error.path) || !error.path.length)) throw new Unsure(`answer ${answer.status} to a question`);
    return { data: body.data, errors };
  }

  /** `items` in batches of 50; `ask` answers one batch. A batch without an answer is {state: 'unsure'} for each of its items. */
  async function batched(items, question) {
    const out = [];
    for (let at = 0; at < items.length; at += BATCH) {
      const batch = items.slice(at, at + BATCH);
      try { out.push(...await question(batch)); } catch (error) {
        if (!(error instanceof Unsure)) throw error;
        out.push(...batch.map(() => ({ state: 'unsure' })));
      }
    }
    return out;
  }

  /**
   * What GitHub says now of each repository, asked by its node id (it stays through every new name) or by its name:
   * {state: 'ok', id, node, name, isPrivate, owner: {id, login, type, createdAt}, commit?}, 'gone' or 'unsure'.
   * `commit` is the head of the default branch as GitHub names it in this moment: the only place a commit ever comes from.
   */
  const heads = (items) => batched(items, async (batch) => {
    const variables = {};
    const declared = [];
    const asked = batch.map((item, n) => {
      if (item.node) { declared.push(`$n${n}:ID!`); variables[`n${n}`] = item.node; return `r${n}: node(id:$n${n}) { ...R }`; }
      const [owner, name] = item.repo.split('/');
      declared.push(`$o${n}:String!,$n${n}:String!`);
      Object.assign(variables, { [`o${n}`]: owner, [`n${n}`]: name });
      return `r${n}: repository(owner:$o${n},name:$n${n}) { ...R }`;
    });
    const { data, errors } = await graphql(`query(${declared.join()}) { ${asked.join('\n')} }\n${REPOSITORY}`, variables);
    return batch.map((_, n) => {
      const found = data[`r${n}`];
      const wrong = errors.filter((error) => error.path[0] === `r${n}`);
      if (!found) return { state: wrong.length && wrong.every((error) => error.type === 'NOT_FOUND' && error.path.length === 1) ? 'gone' : 'unsure' };
      if (wrong.length || !found.nameWithOwner || !found.owner) return { state: 'unsure' };
      const { owner } = found;
      return {
        state: 'ok', id: found.databaseId, node: found.id, name: found.nameWithOwner, isPrivate: found.isPrivate !== false,
        owner: { id: owner.databaseId, login: owner.login, type: owner.__typename, createdAt: owner.createdAt }, commit: found.defaultBranchRef?.target?.oid,
      };
    });
  });

  /** Which tree stands at `path` in `commit` of each {node, commit, path}: {state: 'ok', tree?} (none = no folder there) or 'unsure'. */
  const trees = (items) => batched(items, async (batch) => {
    const variables = {};
    const asked = batch.map((item, n) => {
      Object.assign(variables, { [`n${n}`]: item.node, [`e${n}`]: `${item.commit}:${item.path}` });
      return `r${n}: node(id:$n${n}) { ... on Repository { object(expression:$e${n}) { __typename oid } } }`;
    });
    const { data, errors } = await graphql(`query(${batch.map((_, n) => `$n${n}:ID!,$e${n}:String!`).join()}) { ${asked.join('\n')} }`, variables);
    return batch.map((_, n) => {
      if (!data[`r${n}`] || errors.some((error) => error.path[0] === `r${n}`)) return { state: 'unsure' };
      const { object } = data[`r${n}`];
      return { state: 'ok', ...(object?.__typename === 'Tree' ? { tree: object.oid } : {}) };
    });
  });

  /** The files of `folder` (a path without a blank text) in `commit` of `repo`: [{path, mode, text, bytes}], undefined when there is no such folder. */
  async function texts(repo, commit, folder) {
    const [owner, name] = repo.split('/');
    const { data, errors } = await graphql(`query($o:String!,$n:String!,$e:String!) { r: repository(owner:$o,name:$n) { object(expression:$e) {
      ... on Tree { entries { name mode type object { ... on Blob { byteSize text } } } } } } }`, { o: owner, n: name, e: `${commit}:${folder}` });
    if (errors.length || !data.r) throw new Unsure('no answer about our own repository');
    return data.r.object?.entries?.map((entry) => ({ path: `${folder}/${entry.name}`, mode: entry.mode, type: entry.type, text: entry.object?.text ?? undefined, bytes: entry.object?.byteSize }));
  }

  /** One file in a commit, without loading it: {mode, size} (33188 is a plain file), {} when it is not there. */
  async function fileAt(repo, commit, file) {
    const [owner, name] = repo.split('/');
    const { data, errors } = await graphql('query($o:String!,$n:String!,$c:GitObjectID!,$f:String!) { r: repository(owner:$o,name:$n) { object(oid:$c) { ... on Commit { file(path:$f) { mode size } } } } }',
      { o: owner, n: name, c: commit, f: file });
    if (!data.r || errors.some((error) => error.type !== 'NOT_FOUND')) throw new Unsure('no answer about our own repository');
    return data.r.object?.file ?? {};
  }

  /**
   * When each file came to `commit` as it is there now, and by which request: {time, request?} per file, undefined
   * without an answer. This orders two plugins that came in on the same day.
   */
  async function arrivals(repo, commit, files) {
    const [owner, name] = repo.split('/');
    const found = await batched(files, async (batch) => {
      const variables = { o: owner, n: name, c: commit };
      const asked = batch.map((file, n) => { variables[`f${n}`] = file; return `h${n}: history(first:1,path:$f${n}) { nodes { committedDate associatedPullRequests(first:1) { nodes { number } } } }`; });
      const { data, errors } = await graphql(`query($o:String!,$n:String!,$c:GitObjectID!,${batch.map((_, n) => `$f${n}:String!`).join()}) { r: repository(owner:$o,name:$n) { object(oid:$c) { ... on Commit { ${asked.join('\n')} } } } }`, variables);
      if (errors.length || !data.r?.object) throw new Unsure('no answer about our own repository');
      return batch.map((_, n) => {
        const node = data.r.object[`h${n}`]?.nodes?.[0];
        return node ? { state: 'ok', time: node.committedDate, request: node.associatedPullRequests?.nodes?.[0]?.number } : { state: 'unsure' };
      });
    });
    return new Map(files.map((file, n) => [file, found[n].state === 'ok' ? found[n] : undefined]));
  }

  /**
   * One file's bytes from the address the app uses too, without our token. `file`: {path, size, sha} from the tree. The
   * download stops one byte past the size the tree names, and the bytes have to be the ones the tree means: git's own
   * hash over them. So a wrong, short or exchanged answer is no answer, never a version.
   */
  async function bytes(repo, commit, path, file) {
    const address = rawAddress(repo, commit, path, file.path, raw);
    for (let n = 0; n < TRIES; n++) {
      if (n) await pause(1000 * 2 ** n);
      try {
        const answer = await fetchImpl(address, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS * 2) });
        if (answer.status !== 200) { await answer.body?.cancel(); continue; }
        const parts = [];
        let size = 0;
        for await (const part of answer.body ?? []) {
          size += part.length;
          if (size > file.size) break;
          parts.push(part);
        }
        const all = Buffer.concat(parts);
        if (size === file.size && createHash('sha1').update(`blob ${all.length}\0`).update(all).digest('hex') === file.sha) return all;
      } catch { /* no connection, a redirect, or it broke off: once more */ }
    }
    throw new Unsure('a file did not arrive whole');
  }

  return { rest, get, graphql, heads, trees, texts, fileAt, arrivals, bytes, encoded };
}
