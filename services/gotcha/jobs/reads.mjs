// How often each text was read. The pages are files, so no program counts; Cloudflare's own statistics do.
//   node jobs/reads.mjs --name gotcha [--days 3]
// Writes only `reads` and `ai_reads` of the table `counts`. No address of a visitor is asked for or stored.
//   node jobs/reads.mjs --name <test name> --rows [--ask "words"] [--tag node] [--author <id>] [--text <number>]
// How many rows the database itself counts for each of the program's own questions. Reads only.
import { pathToFileURL } from 'node:url';
import { client, cloudEnv, names, option } from './cloud.mjs';

// Opened because a person or an agent asked for it right now. These count as readers.
const AI = /ChatGPT-User|Claude-User|Claude-Code|Perplexity-User|MistralAI-User|Gemini-Deep-Research|DuckAssistBot|meta-externalfetcher/i;
// Collects for itself. These do not count.
const CRAWLER = /bot\b|crawl|indexer|spider|slurp|preview|externalhit|monitor|scan|Googlebot|GPTBot|ClaudeBot|CCBot|Bytespider/i;
const NUMBER = /^\/([1-9]\d{0,8})(?:\.md|\.json)?$/;

const QUERY = `query ($zone: string!, $host: string!, $from: Time!, $to: Time!, $after: string!) { viewer { zones(filter: { zoneTag: $zone }) {
  rows: httpRequestsAdaptiveGroups(limit: 5000, orderBy: [clientRequestPath_ASC], filter: { datetime_geq: $from, datetime_lt: $to, clientRequestHTTPHost: $host, clientRequestHTTPMethodName: "GET", edgeResponseStatus: 200, clientRequestPath_gt: $after, clientRequestPath_lt: "/:" }) {
    count dimensions { clientRequestPath userAgent } }
} } }`;

/** @returns Map number -> { reads, ai } */
export function countRows(rows) {
  const out = new Map();
  for (const { count, dimensions: d } of rows) {
    const n = Number(NUMBER.exec(d.clientRequestPath)?.[1] ?? 0);
    const ai = AI.test(d.userAgent);
    if (!n || (!ai && CRAWLER.test(d.userAgent))) continue;
    const sum = out.get(n) ?? { reads: 0, ai: 0 };
    sum.reads += count;
    if (ai) sum.ai += count;
    out.set(n, sum);
  }
  return out;
}

export async function readsOf(cf, { zone, host, day }) {
  const from = `${day}T00:00:00Z`, to = new Date(Date.parse(from) + 864e5).toISOString().slice(0, 19) + 'Z';
  const rows = [];
  for (let after = '/0'; ;) {
    const page = (await cf.graphql(QUERY, { zone, host, from, to, after })).viewer.zones[0].rows;
    if (page.length < 5000) { rows.push(...page); return countRows(rows); }
    // The last path may be cut in the middle: leave it for the next round.
    const last = page.at(-1).dimensions.clientRequestPath;
    const whole = page.filter((r) => r.dimensions.clientRequestPath !== last);
    rows.push(...(whole.length ? whole : page));
    after = (whole.at(-1) ?? page.at(-1)).dimensions.clientRequestPath;
  }
}

export async function saveReads(env, day, counts) {
  const have = new Set((await env.PUBLIC.prepare('SELECT n FROM texts').all()).results.map((r) => r.n));
  const list = [...counts].filter(([n]) => have.has(n)).map(([n, c]) => env.PUBLIC
    .prepare('INSERT INTO counts (text, day, reads, ai_reads) VALUES (?, ?, ?, ?) ON CONFLICT (text, day) DO UPDATE SET reads = excluded.reads, ai_reads = excluded.ai_reads')
    .bind(n, day, c.reads, c.ai));
  for (let i = 0; i < list.length; i += 50) await env.PUBLIC.batch(list.slice(i, i + 50));
  return list.length;
}

/** Asks as the program asks and adds up what the database says it read. @returns [{ what, rows, ms, asked: number of statements }] */
export async function rowsRead(env, { ask = 'error in file', tag = 'node', author = '', text = 1, now = Date.now() } = {}) {
  const [store, { find }, cq] = [await import('../src/store.mjs'), await import('../src/search.mjs'), await import('../src/cq.mjs')], out = [], asked = new URL(`https://x/cq/v1/knowledge?domains=${encodeURIComponent(tag)}`);
  const add = (sum, r) => { for (const { meta } of [r].flat()) { sum.rows += meta?.rows_read ?? 0; sum.ms += meta?.duration ?? 0; sum.asked++; } return r; };
  const watched = (sum) => {
    const wrap = (s) => ({ inner: s, bind: (...v) => wrap(s.bind(...v)), all: async () => add(sum, await s.all()), run: async () => add(sum, await s.run()), first: async () => add(sum, await s.all()).results[0] ?? null });
    return { ...env, PUBLIC: { prepare: (sql) => wrap(env.PUBLIC.prepare(sql)), batch: async (list) => add(sum, await env.PUBLIC.batch(list.map((s) => s.inner))) } };
  };
  const prints = (await env.PUBLIC.prepare('SELECT print FROM prints WHERE text = ?').bind(text).all()).results.map((r) => r.print);
  for (const [what, act] of Object.entries({
    find: (e) => find(e, { q: ask, now }),
    cq: (e) => cq.openCq({ request: new Request(asked), env: e, url: asked, who: {} }),
    same: (e) => store.same(e, prints, text), byAuthor: (e) => store.byAuthor(e, author), newest: (e) => store.newest(e), numbers: (e) => store.numbers(e, now),
  })) {
    const sum = { what, rows: 0, ms: 0, asked: 0 };
    await act(watched(sum));
    out.push(sum);
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const n = names(option('name')), cf = client(), env = await cloudEnv(n.name, cf), { zone } = await cf.zone(n.zone);
    if (process.argv.includes('--rows')) console.table(await rowsRead(env, { ask: option('ask', 'error in file'), tag: option('tag', 'node'), author: option('author', ''), text: Number(option('text', 1)) }));
    else for (let back = Number(option('days', 3)) - 1; back >= 0; back--) {
      const day = new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
      console.log(`${day}: ${await saveReads(env, day, await readsOf(cf, { zone, host: n.host, day }))} texts were read`);
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
