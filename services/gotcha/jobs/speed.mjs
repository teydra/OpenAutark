// How much computing time does a call need? Cloudflare's free plan gives 10 ms, and waiting for the database does not count.
//   node jobs/speed.mjs [number of made-up texts]
import { insertText, addReport, recompute } from '../src/store.mjs';
import { tidy } from '../src/fields.mjs';
import { houseProfile } from '../src/make.mjs';
import { timer } from '../src/cron.mjs';
import { publish } from '../src/publish.mjs';
import { DAY, TOPICS } from '../src/config.mjs';
import { call, fakeEnv } from '../test/fakes.mjs';

const many = Number(process.argv[2]) || 2000, now = Date.now();
const WORDS = ('error module resolve timeout connection refused undefined function import package version build failed permission denied database query index lock thread memory socket certificate expired token header stream buffer '
  + 'windows linux docker python node postgres electron android kernel cache proxy config schema migration worker browser session cookie driver compile linker symbol runtime').split(' ');
let seed = 7;
const pick = (list) => { seed = (seed * 48271) % 2147483647; return list[seed % list.length]; };
const say = (n) => Array.from({ length: n }, () => pick(WORDS)).join(' ');

const env = await fakeEnv({ TELL_ERRORS: true });
await houseProfile(env, now);
for (let i = 1; i <= many; i++) {
  const { fields } = tidy({ title: `${say(6)} E${1000 + i}`, short: say(18), got: say(40), why: say(60), fix: say(80), applies: say(5), sources: ['https://nodejs.org/api/fs.html'], tags: [pick(WORDS), pick(WORDS)], topic: pick(TOPICS), kind: i % 20 ? 'gotcha' : 'question' }, { house: true });
  const n = await insertText(env, fields, { author: 'house', via: 'house', now: now - (many - i) * 60000, checked: 1 });
  if (i % 3 === 0) { await addReport(env, { text: n, result: 'worked', weight: 0.2, who: `w${i}`, at: now }); await recompute(env, n, now); }
}
const text = { title: 'TypeError: cannot read properties of undefined in the runtime', got: say(60), fix: say(120), applies: 'node 24', why: say(80) };

/** Runs it often and measures what is left when the time inside the database is taken away. */
async function measure(name, run, times = 40) {
  const took = [];
  for (let i = 0; i < times; i++) {
    const db = env.PUBLIC.ms + env.SECRET.ms, from = performance.now();
    await run(i);
    took.push(performance.now() - from - (env.PUBLIC.ms + env.SECRET.ms - db));
  }
  const first = took[0], s = took.slice(3).sort((a, b) => a - b);
  const f = (x) => x.toFixed(2).padStart(7);
  console.log(`${name.padEnd(44)} first ${f(first)}   middle ${f(s[s.length >> 1])}   95 % ${f(s[Math.floor(s.length * 0.95)])} ms`);
}
console.log(`${many} texts, node ${process.version}`);
const html = { headers: { accept: 'text/html' } };
await measure('search page, 4 words', () => call(env, `/find/${say(4).replaceAll(' ', '-')}`, html));
await measure('search page, 40 words', () => call(env, `/find/${say(40).replaceAll(' ', '-')}`, html));
await measure('search as data', () => call(env, `/api/v1/find?q=${encodeURIComponent(say(6))}`));
await measure('publish one text (page, md, json)', (i) => publish(env, 10 + i));
await measure('write by data, with its page', (i) => call(env, '/api/v1/write', { json: { ...text, title: `${text.title} ${say(5)} ${i}` }, ip: `198.51.${i}.7` }));
await measure('write, 6,000 characters', (i) => call(env, '/api/v1/write', { json: { ...text, title: `${say(5)} ${i}`, fix: say(1000).slice(0, 5990) }, ip: `198.52.${i}.7` }));
await measure('report "worked" with its page', (i) => call(env, '/api/v1/did', { json: { number: 5 + i, result: 'worked' }, ip: `198.53.${i}.7` }));
await measure('draft by address', (i) => call(env, `/do/new/${say(6).replaceAll(' ', '-')}/${say(20).replaceAll(' ', '-')}`, { ip: `198.54.${i}.7` }));
await measure('all, newest first', () => call(env, '/all', html));
await measure('open questions', () => call(env, '/open', html));
const hour = now - (now % 3600000) + 5 * 3600000;
for (const [slot, name] of ['front page and index', 'four pages of the index', 'human page, live.json, sitemap', 'three texts', 'three texts'].entries()) await measure(`timer: ${name}`, (i) => timer(env, hour + slot * 600000 + (i % 3) * DAY), 20);
