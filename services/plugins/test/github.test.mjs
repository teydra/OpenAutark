// The client alone, against a fetch that answers what a test wants: when it asks again, when it stops, and which of the
// three answers ("there", "not there", "no clear answer") it makes of what comes back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { github, rawAddress, Unsure } from '../github.mjs';

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
/** A client whose calls are answered one after another; the last answer stays. */
function client(answers, options = {}) {
  const asked = [];
  const pauses = [];
  const fetchImpl = async (address, init) => {
    asked.push({ address, init });
    const next = answers[Math.min(asked.length, answers.length) - 1];
    return next instanceof Error ? Promise.reject(next) : next();
  };
  return { asked, pauses, hub: github({ token: 'the-token', fetchImpl, pause: async (ms) => { pauses.push(ms); }, ...options }) };
}
const COMMIT = 'a'.repeat(40);
const blob = (text) => ({ path: 'a b.txt', size: Buffer.byteLength(text), sha: createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex') });

test('a question is asked again when the answer says nothing, a change never', async () => {
  const limited = () => json({}, 403, { 'x-ratelimit-remaining': '0' });
  for (const nothing of [() => json({}, 502), () => json({}, 429), limited, new Error('connection lost')]) {
    const once = client([nothing, () => json({ ok: 1 })]);
    assert.deepEqual(await once.hub.get('/x'), { ok: 1 });
    assert.equal(once.pauses.length, 1);
    const never = client([nothing]);
    await assert.rejects(never.hub.get('/x'), Unsure);
    assert.equal(never.asked.length, 3);
    const change = client([nothing, () => json({ ok: 1 })]);
    await assert.rejects(change.hub.rest('PUT', '/x', { body: {} }), Unsure);
    assert.equal(change.asked.length, 1, 'a second try could merge or write twice');
  }
  const no = client([() => json({}, 403)]);
  assert.equal((await no.hub.rest('GET', '/x')).status, 403);
  assert.equal(no.asked.length, 1, 'a plain no is an answer');
});

test('the calls of a run are counted, and at the limit the client stops by itself', async () => {
  const { hub, asked } = client([() => json({})], { budget: 2 });
  await hub.get('/1');
  await hub.get('/2');
  await assert.rejects(hub.get('/3'), Unsure);
  assert.equal(asked.length, 2);
});

test('only an error that GitHub ties to the repository itself says that it is gone', async () => {
  const state = async (body) => (await client([() => json(body)]).hub.heads([{ repo: 'a/b' }]))[0].state;
  const error = (type, path) => ({ type, message: '', ...(path ? { path } : {}) });
  assert.equal(await state({ data: { r0: null }, errors: [error('NOT_FOUND', ['r0'])] }), 'gone');
  assert.equal(await state({ data: { r0: null }, errors: [error('FORBIDDEN', ['r0'])] }), 'unsure');
  assert.equal(await state({ data: { r0: null }, errors: [error('NOT_FOUND', ['r0', 'owner'])] }), 'unsure');
  assert.equal(await state({ data: { r0: null }, errors: [error('NOT_FOUND')] }), 'unsure');
  assert.equal(await state({ data: { r0: null } }), 'unsure');
  assert.equal(await state({ errors: [error('NOT_FOUND', ['r0'])] }), 'unsure');
});

test('repositories are asked 50 at a time, a name only as a variable, and a batch without an answer takes no other with it', async () => {
  const items = Array.from({ length: 120 }, (_, n) => ({ repo: `o/r"){x}${n}` }));
  const bodies = [];
  const hub = github({
    token: 't', pause: async () => {},
    fetchImpl: async (_, init) => {
      const { query, variables } = JSON.parse(init.body);
      bodies.push(query);
      if (variables.n0.endsWith('}50')) return json({}, 502);
      const data = Object.fromEntries(Object.keys(variables).filter((key) => key[0] === 'n').map((key) => [`r${key.slice(1)}`, { id: key, databaseId: 1, nameWithOwner: 'o/r', isPrivate: false, owner: { login: 'o' } }]));
      return json({ data });
    },
  });
  const states = (await hub.heads(items)).map(({ state }) => state);
  assert.deepEqual(states, items.map((_, n) => (n >= 50 && n < 100 ? 'unsure' : 'ok')));
  assert.ok(bodies.every((query) => !query.includes('{x}')));
});

test('a file is taken only when its bytes are the ones the tree means, and never from another address', async () => {
  const file = blob('hello');
  const good = client([() => new Response('hellO'), () => new Response('hell'), () => new Response('hello')]);
  assert.equal(String(await good.hub.bytes('o/r', COMMIT, 'my folder', file)), 'hello');
  assert.equal(good.asked[0].address, `https://raw.githubusercontent.com/o/r/${COMMIT}/my%20folder/a%20b.txt`);
  assert.equal(good.asked[0].init.redirect, 'error');
  assert.equal(good.asked[0].init.headers, undefined, 'the token stays with the API');
  for (const wrong of [() => new Response('hellO'), () => new Response('hello'.repeat(9)), () => new Response('', { status: 404 }), new Error('redirect')]) {
    await assert.rejects(client([wrong]).hub.bytes('o/r', COMMIT, '', file), Unsure);
  }
});

test('a download ends one step after the size the tree names, however long it would go on', async () => {
  let sent = 0;
  const endless = () => new Response(new ReadableStream({ pull(control) { sent += 1; control.enqueue(new Uint8Array(1000)); } }, { highWaterMark: 0 }));
  await assert.rejects(client([endless]).hub.bytes('o/r', COMMIT, '', blob('hello')), Unsure);
  assert.ok(sent <= 9, `${sent} parts were read in three tries`);
});

test('an address: each part encoded on its own, an empty path adds nothing', () => {
  assert.equal(rawAddress('o/r', COMMIT, '', 'a/b c.html'), `https://raw.githubusercontent.com/o/r/${COMMIT}/a/b%20c.html`);
});
