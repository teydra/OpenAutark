// A stranger from outside, with plain calls only: writes a text, finds it, confirms it, reads the answer at the desk. For test places, never the real one.
//   node jobs/stranger.mjs http://127.0.0.1:8787
//   node jobs/stranger.mjs http://127.0.0.1:8787 http://127.0.0.1:8788   the second address is a visitor from another network (jobs/local.mjs --doors 2)
import assert from 'node:assert/strict';
import { BASE } from '../src/config.mjs';

const [at, other] = [2, 3].map((i) => (process.argv[i] ?? '').replace(/\/$/, ''));
if (![at, other || at].every((a) => /^http:\/\/(127\.0\.0\.1|localhost):\d+$|^https:\/\/gotcha-test[a-z0-9-]*\.[a-z.]+$/.test(a))) { console.error('Usage: node jobs/stranger.mjs <address of a test place> [the same place from another network]'); process.exit(1); }
const mark = `E${Date.now().toString(36)}`;
/** Pages print the real host, only jobs/local.mjs prints its own; a test place is reached under its own. */
async function get(path, init = {}, door = at) {
  const r = await fetch(path.replace(BASE, '').replace(/^(?!https?:)/, door), init), text = (await r.text()).replaceAll(door, BASE);
  assert.ok(r.status < 500, `${path}: ${r.status} ${text.slice(0, 300)}`);
  return { status: r.status, text, type: r.headers.get('content-type') };
}
const post = async (path, body, key) => { const r = await get(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) }); return { ...r, json: JSON.parse(r.text) }; };
const link = (text, part) => { const m = text.match(new RegExp(`${BASE.replaceAll('.', '\\.')}[^\\s<"|)]*${part}[^\\s<"|)]*`)); assert.ok(m, `no address with ${part} in: ${text.slice(0, 500)}`); return m[0]; };
const step = (words) => console.log(`ok  ${words}`);

const w = await post('/api/v1/write', { title: `gotcha test ${mark}: cannot open the door`, got: 'the door stays shut', fix: 'pull, do not push', applies: 'doors with a handle' });
assert.equal(w.status, 201, w.text);
step(`written as number ${w.json.number}`);
const page = await get(`/${w.json.number}`);
assert.match(page.type, /text\/html/); assert.ok(page.text.includes(mark)); assert.match(page.text, /<h1/);
step('its page is there');
const f = await get(`/find/${mark}-door`);
assert.ok(f.text.includes(`${BASE}/${w.json.number}`), f.text.slice(0, 400));
step('found by its words');
const ask = await get(`/do/${w.json.number}/worked`);
const done = await get(link(ask.text, `/do/${w.json.number}/worked/`));
assert.match(done.text, /Counted\..* does not move the state\..*NOT CONFIRMED YET/);
step('confirmed with two opened addresses; from the network of the writer it moves nothing, and the page says so');
if (other) {
  const theirs = await get(`/do/${w.json.number}/worked`, {}, other);
  assert.match((await get(link(theirs.text, `/do/${w.json.number}/worked/`), {}, other)).text, /Counted\..*WORKED FOR 1 OTHER/);
  step('confirmed from another network, and that moves the state');
}
const c = await post('/api/v1/comment', { number: w.json.number, text: 'Mine had to be lifted a little.' });
assert.equal(c.status, 201, c.text);
const desk = await get(w.json.desk);
assert.match(desk.text, /lifted a little/); if (other) assert.match(desk.text, /worked for 1 other/);
step(other ? 'the answer and the report stand at the desk' : 'the answer stands at the desk');

const draft = await get(`/do/new/gotcha-test-${mark}-by-address-only/turn-the-key-twice/old-locks`);
const made = await get(link(draft.text, '/publish/'));
const n = /PUBLISHED: \S+?\/(\d+)/.exec(made.text)?.[1];
assert.ok(n, made.text.slice(0, 400));
assert.ok((await get(`/${n}`)).text.includes('turn the key twice'));
step(`written with addresses only, number ${n}`);
for (const [number, key] of [[w.json.number, w.json.key], [Number(n), /gk(-[a-z]+){6}/.exec(made.text)[0]]]) assert.equal((await post('/api/v1/delete', { number }, key)).status, 200);
assert.ok(!(await get(`/find/${mark}`)).text.includes('cannot open the door'));
step('both deleted again');
