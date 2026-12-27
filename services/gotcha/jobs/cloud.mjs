// The one way from Node into Cloudflare, for all jobs: the same names and calls the Worker sees (D1, R2), over the API.
// It uses the login of wrangler (or CLOUDFLARE_API_TOKEN). The token is never printed and never put on a command line.
// WRANGLER = path of the wrangler program, if it is not on the PATH.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { BASE } from '../src/config.mjs';

const API = 'https://api.cloudflare.com/client/v4';
const GAP = 280; // Cloudflare allows about 1,200 calls in 5 minutes for the whole login. This stays below it.
export const REAL = 'gotcha';
export const wranglerPath = () => process.env.WRANGLER || 'wrangler';

// On Windows, run Wrangler's JS entry point with Node rather than starting a shell for an npm shim.
export function wranglerCommand(args, program = wranglerPath()) {
  return isAbsolute(program) && /\.c?js$/i.test(program) ? [process.execPath, [program, ...args]] : [program, args];
}

/** Only the real name and test names exist. Everything a job makes or deletes carries the name. */
export function names(name) {
  if (name !== REAL && !/^gotcha-test(-[a-z0-9]{1,20})?$/.test(name ?? '')) throw new Error(`unknown name "${name}": use --name ${REAL} or --name gotcha-test`);
  const [, ...rest] = new URL(BASE).host.split('.');
  const zone = rest.join('.');
  return { name, zone, host: `${name}.${zone}`, base: `https://${name}.${zone}`, worker: name, guard: `${name}-guard`, bucket: `${name}-pages`, publicDb: `${name}-public`, secretDb: `${name}-secret`, test: name !== REAL };
}

export const option = (word, fallback) => {
  const at = process.argv.indexOf(`--${word}`);
  return at < 0 ? fallback : process.argv[at + 1];
};

export function loginPaths(home, platform, appData) {
  const places = [join(home, '.wrangler/config/default.toml'), join(home, '.config/.wrangler/config/default.toml')];
  if (platform === 'win32' && appData && isAbsolute(appData)) places.push(join(appData, 'xdg.config/.wrangler/config/default.toml'));
  return places;
}

function loginFile() {
  const file = loginPaths(homedir(), process.platform, process.env.APPDATA).find(existsSync);
  if (!file) throw new Error('no login found: run "wrangler login" once, or set CLOUDFLARE_API_TOKEN');
  const text = readFileSync(file, 'utf8');
  const value = (key) => new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm').exec(text)?.[1];
  return { token: value('oauth_token'), until: Date.parse(value('expiration_time') ?? '') || 0 };
}

const whoami = () => execFileSync(...wranglerCommand(['whoami']), { stdio: 'ignore', timeout: 90_000 });
/** Wrangler renews its login by itself, but only when it is over. Asked any earlier it would start before every single call and change nothing. */
export function loginToken({ read = loginFile, renew = whoami } = {}) {
  if (process.env.CLOUDFLARE_API_TOKEN) return process.env.CLOUDFLARE_API_TOKEN;
  let login = read();
  if (login.until <= Date.now()) {
    renew();
    login = read();
    if (login.until <= Date.now()) throw new Error('the login of wrangler has run out: run "wrangler login"');
  }
  return login.token;
}

/** Errors land in logs that others read: no account, zone or database id and no mail address in them. */
export const masked = (text) => String(text)
  .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b[0-9a-f]{32}\b/gi, '<id>')
  .replace(/[^\s"'<>@]+@[^\s"'<>@]+\.[a-z]{2,}/gi, '<mail>');
/** Cloudflare's own errors, code and message. Nothing else of an answer: it may hold what strangers wrote. */
const reasons = (errors) => masked(JSON.stringify([errors].flat().filter(Boolean).map(({ code, message }) => ({ code, message })))).slice(0, 300);
const errorsIn = (text) => { try { return JSON.parse(text).errors; } catch { return []; } };

/** A client for Cloudflare's API. `token` is a function, so that a long job outlives one login. */
export function client({ token = loginToken, fetch: go = fetch, gap = GAP } = {}) {
  let next = 0;
  const wait = async () => {
    const at = Math.max(Date.now(), next);
    next = at + gap;
    if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
  };
  /** `tries`, `timeout` and `longest` (the longest wait before another try) are for callers that must not wait for minutes. */
  async function raw(method, path, { body, headers = {}, ok = [], tries = 4, timeout = 60_000, longest = Infinity } = {}) {
    for (let i = 1; ; i++) {
      await wait();
      const r = await go(API + path, { method, body, headers: { authorization: `Bearer ${token()}`, ...headers }, signal: AbortSignal.timeout(timeout) })
        .catch((error) => { if (i >= tries) throw error; return null; });
      if (r && (r.ok || ok.includes(r.status))) return r;
      // 401 gets one more try: a login may end while its call is on the way.
      if (r && (i >= tries || (r.status !== 429 && r.status < 500 && !(r.status === 401 && i === 1)))) {
        throw Object.assign(new Error(`${method} ${masked(path.split('?')[0])} answered ${r.status}: ${reasons(errorsIn(await r.text()))}`), { status: r.status });
      }
      await new Promise((go2) => setTimeout(go2, Math.min(longest, r?.status === 429 ? 30_000 * i : 1500 * i)));
    }
  }
  async function json(method, path, body, { ok } = {}) {
    const r = await raw(method, path, { body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' }, ok });
    if (ok?.includes(r.status)) return null;
    const answer = await r.json();
    if (answer.success === false) throw new Error(`${method} ${masked(path.split('?')[0])}: ${reasons(answer.errors)}`);
    return answer.result;
  }
  // One more try and never longer than a minute in all: the brake asks here, and it must still get to closing.
  async function graphql(query, variables) {
    const r = await raw('POST', '/graphql', { body: JSON.stringify({ query, variables }), headers: { 'content-type': 'application/json' }, tries: 2, timeout: 20_000, longest: 15_000 });
    const answer = await r.json();
    if (answer.errors?.length || !answer.data) throw new Error(`statistics: ${reasons(answer.errors)}`);
    return answer.data;
  }
  async function zone(name) {
    const found = (await json('GET', `/zones?name=${name}`))?.[0];
    if (!found) throw new Error(`this login does not see the zone ${name}`);
    return { zone: found.id, account: found.account.id };
  }
  return { raw, json, graphql, zone };
}

/** A D1 database with the calls of the Worker binding. */
export function d1(cf, account, id) {
  const path = `/accounts/${account}/d1/database/${id}/query`;
  const shape = (x) => ({ results: x.results ?? [], success: x.success, meta: x.meta });
  const statement = (sql, params = []) => ({
    sql, params,
    bind: (...values) => statement(sql, values.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v))),
    all: async () => shape((await cf.json('POST', path, { sql, params }))[0]),
    async run() { return this.all(); },
    async first(column) { const row = (await this.all()).results[0] ?? null; return row && column ? row[column] : row; },
  });
  return {
    prepare: (sql) => statement(sql),
    batch: async (list) => (list.length ? (await cf.json('POST', path, { batch: list.map(({ sql, params }) => ({ sql, params })) })).map(shape) : []),
    exec: (sql) => cf.json('POST', path, { sql }),
  };
}

const keyPath = (key) => key.split('/').map(encodeURIComponent).join('/');

/** An R2 bucket with the calls of the Worker binding. */
export function r2(cf, account, bucket) {
  const base = `/accounts/${account}/r2/buckets/${bucket}/objects`;
  const get = async (key) => {
    const r = await cf.raw('GET', `${base}/${keyPath(key)}`, { ok: [404] });
    if (r.status === 404) return null;
    return { key, httpMetadata: { contentType: r.headers.get('content-type') }, text: () => r.text(), json: () => r.json(), arrayBuffer: () => r.arrayBuffer() };
  };
  return {
    get, head: get,
    async put(key, body, { httpMetadata = {} } = {}) {
      const headers = { 'content-type': httpMetadata.contentType ?? 'application/octet-stream' };
      if (httpMetadata.cacheControl) headers['cache-control'] = httpMetadata.cacheControl;
      await cf.raw('PUT', `${base}/${keyPath(key)}`, { body, headers });
      return { key };
    },
    async delete(keys) { for (const key of [keys].flat()) await cf.raw('DELETE', `${base}/${keyPath(key)}`, { ok: [404] }); },
    async list({ prefix, cursor, limit = 1000 } = {}) {
      const query = new URLSearchParams({ per_page: String(limit) });
      if (prefix) query.set('prefix', prefix);
      if (cursor) query.set('cursor', cursor);
      const answer = await (await cf.raw('GET', `${base}?${query}`)).json();
      const info = answer.result_info ?? {};
      return { objects: answer.result ?? [], truncated: Boolean(info.is_truncated), cursor: info.cursor };
    },
  };
}

export async function allKeys(bucket, prefix) {
  const keys = [];
  for (let cursor; ;) {
    const page = await bucket.list({ prefix, cursor });
    keys.push(...page.objects.map((o) => o.key));
    if (!page.truncated || !page.cursor) return keys;
    cursor = page.cursor;
  }
}

/** The env of the Worker, for the program code of src/ in a job. HASH_KEY is missing: Cloudflare never gives a secret back. */
export async function cloudEnv(name, cf = client()) {
  const n = names(name);
  const { account } = await cf.zone(n.zone);
  const dbs = await cf.json('GET', `/accounts/${account}/d1/database?per_page=100`);
  const db = (title) => {
    const found = dbs.find((d) => d.name === title);
    if (!found) throw new Error(`the database ${title} does not exist: run jobs/deploy.mjs up --name ${name}`);
    return d1(cf, account, found.uuid);
  };
  return { HOST: n.host, PUBLIC: db(n.publicDb), SECRET: db(n.secretDb), PAGES: r2(cf, account, n.bucket) };
}
