// The place on one computer: node:sqlite for the two databases, a Map for the bucket. No network, no files left behind.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { BASE } from '../src/config.mjs';

const DIR = new URL('../migrations/', import.meta.url);
/** What D1 allows in one statement (developers.cloudflare.com/d1/platform/limits, read on 25 December 2026). SQLite alone allows far more, so a query could pass here and fail there. */
export const D1_LIMITS = { compoundSelect: 5, sqlLength: 100_000, length: 2_000_000, column: 100, functionArg: 127, likePatternLength: 50, variableNumber: 100 };

/** Speaks like D1, also where D1 is strict: only plain values, at most 100 of them, a batch is one transaction. Counts the questions. */
export function fakeD1(folder) {
  const db = new DatabaseSync(':memory:', { limits: D1_LIMITS });
  for (const f of readdirSync(new URL(`${folder}/`, DIR)).filter((x) => /^\d{4}_[\w-]+\.sql$/.test(x)).sort()) db.exec(readFileSync(new URL(`${folder}/${f}`, DIR), 'utf8'));
  const d1 = { raw: db, asked: 0, ms: 0, prepare: (sql) => statement(sql, []) };
  function statement(sql, args) {
    if (args.length > 100) throw new Error('D1: too many values');
    for (const a of args) if (a === undefined || (typeof a === 'object' && a !== null)) throw new Error(`D1: a value of the wrong type in ${sql.slice(0, 80)}`);
    const go = () => { const from = performance.now(); try { return run(); } finally { d1.ms += performance.now() - from; } };
    const run = () => {
      d1.asked++;
      const s = db.prepare(sql), values = args.map((a) => (typeof a === 'boolean' ? Number(a) : a));
      if (s.columns().length) { const results = s.all(...values).map((r) => ({ ...r })); return { success: true, results, meta: { changes: db.prepare('SELECT changes() AS c').get().c } }; }
      const r = s.run(...values);
      return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    };
    return { sql, go, bind: (...a) => statement(sql, a), all: async () => go(), run: async () => go(), first: async (col) => { const r = go().results[0] ?? null; return r && col ? r[col] : r; } };
  }
  d1.batch = async (list) => {
    db.exec('BEGIN');
    try { const out = list.map((s) => s.go()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  return d1;
}
export function fakeBucket() {
  const files = new Map(), bytes = (b) => (typeof b === 'string' ? new TextEncoder().encode(b) : new Uint8Array(b));
  const give = (key) => { const f = files.get(key); return f ? { key, httpMetadata: f.meta, text: async () => new TextDecoder().decode(f.body), json: async () => JSON.parse(new TextDecoder().decode(f.body)), arrayBuffer: async () => f.body.slice().buffer } : null; };
  return {
    files, get: async (k) => give(k), head: async (k) => give(k),
    put: async (k, b, o = {}) => {
      if (o.onlyIf?.get('if-none-match') === '*' && files.has(k)) return null;
      files.set(k, { body: bytes(b), meta: o.httpMetadata ?? {} });
    },
    delete: async (k) => { for (const x of [k].flat()) files.delete(x); },
    list: async ({ prefix = '' } = {}) => ({ objects: [...files.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
  };
}
/** WORDS_ONLY: the list of words decides alone. Without it a missing model means that every text of a stranger waits (test/waits.test.mjs). */
export async function fakeEnv(more = {}) {
  return { WORDS_ONLY: true, PUBLIC: fakeD1('public'), SECRET: fakeD1('secret'), PAGES: fakeBucket(), HASH_KEY: 'only-for-tests', HOST: new URL(BASE).host, TELL_ERRORS: true, ...more };
}

/** Runs the worker as a visitor would. @param init like fetch, also `json`, `form`, `key`, `ip`. Gives { status, text, json, headers }. */
export async function call(env, path, { json, form, key, ip = '203.0.113.5', ...init } = {}) {
  const { default: worker } = await import('../src/worker.mjs');
  const headers = new Headers(init.headers);
  headers.set('cf-connecting-ip', ip);
  if (key) headers.set('authorization', `Bearer ${key}`);
  if (json !== undefined) { init.method ??= 'POST'; init.body = JSON.stringify(json); headers.set('content-type', 'application/json'); }
  if (form) { init.method ??= 'POST'; init.body = new URLSearchParams(form); }
  if (!headers.has('accept') && !json) headers.set('accept', 'text/markdown');
  const r = await worker.fetch(new Request(path.startsWith('http') ? path : BASE + path, { ...init, headers }), env, { waitUntil() {} });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { /* a page */ }
  return { status: r.status, text, json: data, headers: r.headers };
}
/** The first address on a page that holds these words. */
export const addressOf = (text, part) => text.match(new RegExp(`${BASE.replace(/[.]/g, '\\.')}[^\\s<"|)]*${part}[^\\s<"|)]*`))?.[0];
