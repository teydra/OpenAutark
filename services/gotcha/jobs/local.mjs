// GOTCHA on this computer only (127.0.0.1): the real program, our first texts and the mirror's data, on node:sqlite. Nothing leaves the computer, and everything written is gone when it stops.
//   node jobs/local.mjs                          http://127.0.0.1:8787
//   node jobs/local.mjs 9000 --doors 3           three ports on the same data, each a visitor from a network of its own
//   node jobs/local.mjs --log calls.txt          one line for every call: time (UTC), port, status, method, address, program
// Every address of the real place is answered with the local one, so links can be opened as they stand.
import http from 'node:http';
import { appendFileSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { filesBelow, firstTexts, mirrorResults } from './files.mjs';
import { BASE } from '../src/config.mjs';
import { emptyPages, fixedPages, importMirror, importTexts, publishAll } from '../src/make.mjs';
import worker from '../src/worker.mjs';
import { fakeEnv } from '../test/fakes.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { doors: { type: 'string', default: '1' }, log: { type: 'string' } } });
const first = Number(positionals[0] ?? 8787), doors = Number(values.doors), ROOT = resolve(import.meta.dirname, '..');
if (positionals.length > 1 || !(first > 0 && first < 65536 && doors >= 1 && doors <= 50)) throw new Error('usage: node jobs/local.mjs [port] [--doors 1 to 50] [--log file]');
const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.html': 'text/html', '.txt': 'text/plain' };
const DROP = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'expect']); // about the way here, not about the call

const env = await fakeEnv();
for (const [folder, prefix] of [['site', 'a/'], ['data/since', 'since/']]) for (const file of filesBelow(join(ROOT, folder))) {
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  await env.PAGES.put(prefix + file, readFileSync(join(ROOT, folder, file)), { httpMetadata: { contentType: /text|json|javascript/.test(type) ? `${type}; charset=utf-8` : type } });
}
await fixedPages(env);
const texts = await importTexts(env, firstTexts(join(ROOT, 'texts')));
await importMirror(env, mirrorResults(join(ROOT, 'data/mirror')));
await publishAll(env);
await emptyPages(env, 51, 90);
console.log(`our first texts: ${JSON.stringify(texts)}`);

async function answer(req, port) {
  const here = `http://127.0.0.1:${port}`, chunks = [], later = [], headers = new Headers();
  for await (const chunk of req) chunks.push(chunk);
  for (const [name, value] of Object.entries(req.headers)) if (!DROP.has(name)) headers.set(name, String(value));
  headers.set('cf-connecting-ip', req.headers['x-try-ip'] ?? `203.0.113.${port - first + 1}`); // addresses for examples, nobody has them
  const init = { method: req.method, headers };
  if (chunks.length) init.body = Buffer.from(Buffer.concat(chunks).toString('utf8').replaceAll(here, BASE));
  const response = await worker.fetch(new Request(BASE + req.url, init), env, { waitUntil: (work) => later.push(work), passThroughOnException() {} });
  const body = Buffer.from(await response.arrayBuffer()), sent = Object.fromEntries(response.headers);
  await Promise.all(later);
  delete sent['content-length'];
  delete sent['strict-transport-security'];
  if (sent.location) sent.location = sent.location.replaceAll(BASE, here);
  if (values.log) appendFileSync(values.log, `${new Date().toISOString().slice(11, 19)} ${port} ${response.status} ${req.method} ${req.url} ${String(req.headers['user-agent'] ?? '').slice(0, 40)}\n`);
  return { status: response.status, sent, body: /text|json|xml|javascript/.test(sent['content-type'] ?? '') ? body.toString('utf8').replaceAll(BASE, here) : body };
}

for (let port = first; port < first + doors; port++) http.createServer(async (req, res) => {
  try {
    const { status, sent, body } = await answer(req, port);
    res.writeHead(status, sent).end(body);
  } catch (error) {
    console.error(error);
    res.writeHead(500).end('the local server broke');
  }
}).listen(port, '127.0.0.1', () => console.log(`ready: http://127.0.0.1:${port}   for people: http://127.0.0.1:${port}/human`));
setInterval(() => worker.scheduled({ scheduledTime: Date.now() }, env, { waitUntil: (work) => work.catch(console.error) }), 600_000).unref();
