// Puts the whole place into Cloudflare, looks whether it stands, or takes a test place away again.
//   node jobs/deploy.mjs up    --name gotcha-test [--empty 10] [--bare]    safe to run again: it makes only what is missing
//   node jobs/deploy.mjs check --name gotcha-test
//   node jobs/deploy.mjs down  --name gotcha-test                 only for test names, never for the real one
// Needs the login of wrangler and the program itself (WRANGLER=<path>, if it is not on the PATH).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FILES, FRONT, PROGRAM } from '../guard/addresses.mjs';
import { ALIVE } from '../guard/decide.mjs';
import { allKeys, client, cloudEnv, d1, masked, names, option, r2, wranglerCommand } from './cloud.mjs';
import { filesBelow, firstTexts, mirrorResults, putChanged } from './files.mjs';
import { SIZE } from '../src/config.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const DATE = '2026-12-01'; // compatibility date of the Worker
const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const say = (text) => console.log(text);

/** The settings of the two programs. Made here and not kept in a file, because the ids of the databases differ by name. */
export function workerSettings(n, ids, main = 'src/worker.mjs') {
  return {
    name: n.worker, main: join(ROOT, main), compatibility_date: DATE,
    workers_dev: false, preview_urls: false,
    vars: { HOST: n.host },
    d1_databases: [{ binding: 'PUBLIC', database_name: n.publicDb, database_id: ids.publicDb }, { binding: 'SECRET', database_name: n.secretDb, database_id: ids.secretDb }],
    r2_buckets: [{ binding: 'PAGES', bucket_name: n.bucket }],
    ai: { binding: 'AI' }, // reads what strangers write; without it their texts wait for the daily check
    triggers: { crons: ['*/10 * * * *'] },
    observability: { enabled: false }, // drafts, search words and desk addresses travel inside addresses: keep no log of them
  };
}

function wrangler(settings) {
  const dir = mkdtempSync(join(tmpdir(), 'gotcha-'));
  try {
    writeFileSync(join(dir, 'wrangler.json'), JSON.stringify(settings));
    execFileSync(...wranglerCommand(['deploy', '--config', join(dir, 'wrangler.json')]), { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  } catch (error) {
    throw new Error(`wrangler deploy failed: ${masked(`${error.stdout ?? ''}${error.stderr ?? ''}` || error.message).slice(-1500)}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
export { wrangler };

async function database(cf, account, title) {
  const list = await cf.json('GET', `/accounts/${account}/d1/database?per_page=100`);
  const found = list.find((d) => d.name === title);
  if (found) return found.uuid;
  say(`made      database ${title}`);
  return (await cf.json('POST', `/accounts/${account}/d1/database`, { name: title, primary_location_hint: 'weur' })).uuid;
}

/** The same table as wrangler uses, so that "wrangler d1 migrations" agrees with us. */
export async function migrate(db, folder) {
  await db.exec('CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)');
  const had = new Set((await db.prepare('SELECT name FROM d1_migrations').all()).results.map((r) => r.name));
  const files = readdirSync(folder).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort();
  for (const file of files.filter((f) => !had.has(f))) {
    // In one piece with its own entry: either both are there or neither.
    await db.exec(`${readFileSync(join(folder, file), 'utf8').trim().replace(/;?$/, ';')}\nINSERT INTO d1_migrations (name) VALUES ('${file}');`);
    say(`migrated  ${file}`);
  }
}

async function upload(bucket, folder, prefix) {
  if (!existsSync(folder)) return say(`missing   ${prefix} (no folder ${folder.slice(ROOT.length + 1)})`);
  const list = filesBelow(folder).filter((path) => TYPES[extname(path)] && !path.startsWith('mock/'))
    .map((path) => ({ path, body: readFileSync(join(folder, path)), type: TYPES[extname(path)] }));
  say(`uploaded  ${await putChanged(bucket, prefix, list)} of ${list.length} files to ${prefix}, the others are the same`);
}

/** The names of all buckets. Without a number Cloudflare shows only the first twenty. */
const buckets = async (cf, account) => (await cf.json('GET', `/accounts/${account}/r2/buckets?per_page=1000`)).buckets.map((b) => b.name);

async function secret(cf, account, worker) {
  const path = `/accounts/${account}/workers/scripts/${worker}/secrets`;
  if ((await cf.json('GET', path)).some((s) => s.name === 'HASH_KEY')) return;
  await cf.json('PUT', path, { name: 'HASH_KEY', text: randomBytes(32).toString('base64'), type: 'secret_text' });
  say('made      HASH_KEY (nobody has seen it)');
}

/** The guard writes this file every minute it has looked. Older than ten minutes means that nobody watches. */
export async function braked(bucket, now = Date.now()) {
  const note = await (await bucket.get(ALIVE))?.json().catch(() => null);
  return now - Date.parse(note?.checked) < 10 * 60_000;
}
/** The real address is made only while its brake runs. One that stands already is never held up. */
export async function domain(cf, account, zone, n) {
  const path = `/accounts/${account}/r2/buckets/${n.bucket}/domains/custom`;
  const list = (await cf.json('GET', path)).domains ?? [];
  if (list.some((d) => d.domain === n.host)) return;
  if (!n.test && !(await braked(r2(cf, account, n.bucket)))) throw new Error('No address yet: the brake does not run. Everything before it is done. See "Opening the real place" in guard/README.md, then start the same command again.');
  await cf.json('POST', path, { domain: n.host, zoneId: zone, enabled: true, minTLS: '1.2' });
  say(`made      ${n.host} on the bucket`);
}

async function routes(cf, zone, n) {
  const path = `/zones/${zone}/workers/routes`;
  const have = new Map((await cf.json('GET', path)).map((r) => [r.pattern, r]));
  // Files first. The program comes last, so that it never answers for a file.
  for (const file of FILES) {
    const is = have.get(n.host + file);
    if (!is) await cf.json('POST', path, { pattern: n.host + file });
    else if (is.script) await cf.json('PUT', `${path}/${is.id}`, { pattern: is.pattern });
  }
  // A file address that is no longer in the list would keep the program away from it.
  const old = [...have.values()].filter((r) => !r.script && r.pattern.startsWith(`${n.host}/`) && ![...FILES, PROGRAM, FRONT].includes(r.pattern.slice(n.host.length)));
  for (const r of old) { await cf.json('DELETE', `${path}/${r.id}`); say(`removed   the old route ${r.pattern}`); }
  let resting = false;
  for (const mine of [PROGRAM, FRONT]) {
    const is = have.get(n.host + mine);
    if (!is) await cf.json('POST', path, { pattern: n.host + mine, script: n.worker, request_limit_fail_open: true });
    else if (!is.script && mine === PROGRAM) resting = true;
  }
  say(`routes    ${FILES.length} for files, 2 for the program${resting ? '; THE BRAKE IS ON, the program stays out until it lets go' : ''}`);
}

/** First content, made by the program code itself. */
async function content(env, empty) {
  const make = await import('../src/make.mjs');
  await make.fixedPages(env);
  const list = firstTexts(join(ROOT, 'texts')); // without house_proof
  if (list.length) await make.importTexts(env, list);
  const wall = await make.importMirror(env, mirrorResults(join(ROOT, 'data/mirror')));
  await make.publishAll(env);
  const have = new Set(await allKeys(env.PAGES));
  for (let from = 1; from <= empty; from++) {
    if (have.has(String(from))) continue;
    let to = from;
    while (to < empty && !have.has(String(to + 1))) to++;
    await make.emptyPages(env, from, to);
    from = to;
  }
  say(`content   fixed pages, ${list.length} texts, ${wall} results of the mirror, numbers 1 to ${empty}`);
}

/** Makes the words again that texts are found by, wherever another build of the search made them, or the Worker before this one. Can be stopped and started again. */
export async function words(env) {
  const { reword } = await import('../src/store.mjs');
  let count = 0;
  for (let r = await reword(env); r.last; r = await reword(env, r.last)) count += r.count;
  say(`words     made again for ${count} texts`);
  return count;
}

const sleep = (ms) => new Promise((go) => setTimeout(go, ms));
/** Asked at a public name server, because our own would remember a "not found" for half an hour. null = it did not answer. */
const resolves = async (host) => {
  const r = await fetch(`https://1.1.1.1/dns-query?name=${host}&type=A`, { headers: { accept: 'application/dns-json' } }).then((x) => x.json()).catch(() => null);
  return r && Boolean(r.Answer?.length);
};
/** Waits until the name is known. */
async function known(host) {
  for (let i = 0; i < 40; i++) {
    if (await resolves(host)) return true;
    await sleep(5000);
  }
  return false;
}

export async function look(base, paths = ['/home', '/', '/1', '/busy', '/a/gotcha.css', '/find/postgresql-19', '/robots.txt']) {
  const out = {};
  for (const path of paths) {
    const r = await fetch(base + path, { redirect: 'manual' }).catch((error) => ({ status: error.cause?.code ?? error.message, headers: new Headers() }));
    out[path] = `${r.status} ${r.headers.get('content-type') ?? ''} ${r.headers.get('cache-control') ?? ''}`.trim();
    await r.body?.cancel();
  }
  return out;
}

/** When the releases in a folder were made, as its index.json says; '' without one. */
const releasesMade = (folder) => (existsSync(join(folder, 'index.json')) ? JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8')).made ?? '' : '');
/** The daily job puts its releases straight into the bucket, so the bucket is often ahead of the repository. Older data never goes over newer. */
export async function sinceIsNewer(bucket, made) {
  const there = await bucket.get('since/index.json');
  const index = there ? await there.json().catch(() => null) : null;
  return !(Date.parse(index?.made) > Date.parse(made));
}

export async function up(cf, n, { empty, bare = false }) {
  if (bare && !n.test) throw new Error('--bare is only for test names');
  const { zone, account } = await cf.zone(n.zone);
  const ids = { publicDb: await database(cf, account, n.publicDb), secretDb: await database(cf, account, n.secretDb) };
  // Before the program: it names indexes that a migration makes (public/0007), and without them /open, /all and /topics/<topic> fail.
  await migrate(d1(cf, account, ids.publicDb), join(ROOT, 'migrations/public'));
  await migrate(d1(cf, account, ids.secretDb), join(ROOT, 'migrations/secret'));
  if (!(await buckets(cf, account)).includes(n.bucket)) { await cf.json('POST', `/accounts/${account}/r2/buckets`, { name: n.bucket, locationHint: 'weur' }); say(`made      bucket ${n.bucket}`); }
  const pages = r2(cf, account, n.bucket);
  await upload(pages, join(ROOT, 'site'), 'a/');
  const made = releasesMade(join(ROOT, 'data/since'));
  if (await sinceIsNewer(pages, made)) await upload(pages, join(ROOT, 'data/since'), 'since/');
  else say(`kept      since/, the bucket holds newer releases than this folder (${made})`);
  wrangler(workerSettings(n, ids, bare ? 'jobs/bare.mjs' : undefined));
  say(`deployed  ${n.worker}`);
  await secret(cf, account, n.worker);
  const env = await cloudEnv(n.name, cf);
  if (bare) await (await import('./bare.mjs')).bareFiles(env);
  else await content(env, empty);
  await domain(cf, account, zone, n);
  await routes(cf, zone, n);
  // Last of all: until the new Worker answers everywhere, the old one may still write a text.
  if (!bare) await words(env);
}

export async function check(cf, n) {
  const { zone, account } = await cf.zone(n.zone);
  const list = [
    ['databases', (await cf.json('GET', `/accounts/${account}/d1/database?per_page=100`)).map((d) => d.name).filter((x) => [n.publicDb, n.secretDb].includes(x))],
    ['bucket', (await buckets(cf, account)).filter((x) => x === n.bucket)],
    ['programs', (await cf.json('GET', `/accounts/${account}/workers/scripts`)).map((s) => s.id).filter((x) => [n.worker, n.guard].includes(x))],
    ['routes', (await cf.json('GET', `/zones/${zone}/workers/routes`)).filter((r) => r.pattern.startsWith(`${n.host}/`)).map((r) => (r.script ? `${r.pattern.slice(n.host.length)} -> ${r.script}` : r.pattern.slice(n.host.length)))],
  ];
  return Object.fromEntries(list);
}

export async function down(cf, n, { pause = 3000 } = {}) {
  if (!n.test) throw new Error('down is only for test names. The real place is never deleted by a program.');
  const { zone, account } = await cf.zone(n.zone);
  for (const r of await cf.json('GET', `/zones/${zone}/workers/routes`)) if (r.pattern.startsWith(`${n.host}/`)) await cf.json('DELETE', `/zones/${zone}/workers/routes/${r.id}`);
  const missing = { ok: [404] };
  for (const script of [n.worker, n.guard]) await cf.json('DELETE', `/accounts/${account}/workers/scripts/${script}?force=true`, undefined, missing);
  if ((await buckets(cf, account)).includes(n.bucket)) {
    await cf.json('DELETE', `/accounts/${account}/r2/buckets/${n.bucket}/domains/custom/${n.host}`, undefined, missing);
    const pages = r2(cf, account, n.bucket);
    for (let i = 1; ; i++) {
      await pages.delete(await allKeys(pages));
      // A run of the timer that began before its program was gone may write one more file, and only an empty bucket can go.
      try { await cf.json('DELETE', `/accounts/${account}/r2/buckets/${n.bucket}`, undefined, missing); break; }
      catch (error) { if (error.status !== 409 || i >= 4) throw error; await sleep(pause); }
    }
  }
  for (const d of await cf.json('GET', `/accounts/${account}/d1/database?per_page=100`)) if ([n.publicDb, n.secretDb].includes(d.name)) await cf.json('DELETE', `/accounts/${account}/d1/database/${d.uuid}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  try {
    if (!['check', 'up', 'words', 'down'].includes(mode)) throw new Error('Usage: node jobs/deploy.mjs check|up|words|down --name <name>');
    const n = names(option('name')), cf = client();
    if (mode === 'up') await up(cf, n, { empty: Number(option('empty', n.test ? 10 : SIZE.ahead)), bare: process.argv.includes('--bare') });
    if (mode === 'words') await words(await cloudEnv(n.name, cf));
    if (mode === 'down') await down(cf, n);
    const there = await check(cf, n);
    say(JSON.stringify(there, null, 1));
    if (there.routes.length && await known(n.host)) say(JSON.stringify(await look(n.base), null, 1));
    if (!there.routes.length) {
      const name = await resolves(n.host);
      say(name === null ? 'The name server did not answer: run "check" again.' : !name ? `${n.host} is not known to a public name server.`
        : `${n.host} is still known to a public name server, which may remember it for five minutes. Run "check" again after that. If it stays, delete its DNS record in the dashboard.`);
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
