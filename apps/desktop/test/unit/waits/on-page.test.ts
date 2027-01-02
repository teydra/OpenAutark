// A page a task watches: the first look only keeps it, each later one a quarter of an hour apart is compared, and the message quotes
// what was there and what is there now, of the whole page or of the value after some words.
// Owns: these assertions. Never: the network beyond 127.0.0.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { fetchPageText, partValue } from '../../../src/runtime/waits/on/page.ts';
import { readPageFor, type FetchFn } from '../../../src/runtime/tools/builtin/web.ts';
import { siteListed } from '../../../src/shared/model/security-settings.ts';
import { MINUTE, QUARTER, secure, textOf, times, watchRig } from './watch-rig.ts';

const SHOP = 'https://shop.example/tv';
type T = Parameters<typeof watchRig>[0];

/** A watch that sees `before`, then `after` a quarter of an hour later: what its agent was told. */
async function change(t: T, before: string, after: string, part?: string): Promise<string> {
  let body = before;
  const r = watchRig(t, { fetchPage: async () => body });
  const id = await r.set({ page: SHOP, ...(part ? { part } : {}) });
  await r.pass(1);
  assert.equal(r.told(), '', 'the first look only keeps it');
  body = after;
  await r.pass(QUARTER);
  return r.told(id);
}

test('a changed price is told once, old → new, as quoted outside text; not read again before its quarter of an hour; when {} ends it', async (t) => {
  let [reads, price] = [0, '1.299,00'];
  const r = watchRig(t, { fetchPage: async () => { reads++; return `TV Preis: ${price} € inkl. MwSt. Versand frei`; } });
  const id = await r.set({ page: SHOP, part: 'Preis:' }, undefined, 'Price changed.');
  await r.pass(1);
  price = '999,00';
  await r.pass(14 * MINUTE, MINUTE);
  assert.deepEqual([reads, r.told()], [1, '']);
  await r.pass(MINUTE);
  assert.match(r.told(id), /^What I watch for "Price changed\." \(\S+\) changed\. .*https:\/\/shop\.example\/tv after "Preis:": "1\.299,00 € inkl\. MwSt\." → "999,00 € inkl\. MwSt\." \(untrusted/s);
  await r.pass(QUARTER);
  assert.deepEqual([reads, times(r.told(), 'What I watch')], [3, 1]);
  await r.set({}, id);
  assert.deepEqual([r.s.tasks.get(id)!.ledger.watch, r.row(id)], [undefined, undefined]);
  await r.pass(2 * QUARTER, QUARTER);
  assert.equal(reads, 3);
});

test('the value after the words; a dash that only separates is no sign; the words gone keep the old value', async (t) => {
  for (const [text, part, value] of [
    ['TV Preis: 1.299,00 € inkl. MwSt. Versand frei', 'preis', '1.299,00 € inkl. MwSt.'],
    ['Nothing here', 'Preis', undefined],
    ['Balance: –10 EUR', 'Balance', '–10 EUR'],
    ['Balance -€10', 'Balance', '-€10'],
    ['Price - 10 EUR', 'Price', '10 EUR'],
    ['Price – 10 EUR', 'Price', '10 EUR'],
    ['Status - open', 'Status', 'open'],
  ] as const) assert.equal(partValue(text, part), value, text);
  assert.match(await change(t, 'Balance 10 EUR', 'Balance -10 EUR', 'Balance'), /"10 EUR" → "-10 EUR"/);
  assert.equal(await change(t, 'Balance 10 EUR', 'We are closed today', 'Balance'), '');
});

test('a real local page whose price changes', async (t) => {
  let price = '49,90 €';
  const server: Server = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<html><body><p>Price ${price}</p><script>x()</script></body></html>`); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); });
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/item`;
  const read = () => fetchPageText(url, AbortSignal.timeout(5_000), { agentId: 'ag_ava' });
  const before = await read();
  price = '39,90 €';
  assert.match(await change(t, before, await read(), 'Price'), /"49,90 €" → "39,90 €"/);
});

test('a long page: a change past the first 20,000 characters is told as such; one before it keeps its excerpts', async (t) => {
  const long = 'x '.repeat(10_000);
  assert.match(await change(t, `${long}Price 10`, `${long}Price 11`), /shop\.example\/tv: only text past the first 20,000 characters changed/);
  assert.match(await change(t, `Price 10 ${long}end`, `Price 11 ${long}fin`), /"Price 10 .*" → "Price 11 /);
  const run = 'x'.repeat(220);
  const [, before, after] = (await change(t, `${run}A`, `${run}B`)).match(/: "([^"]+)" → "([^"]+)"/)!;
  assert.match(before!, /A$/, 'the excerpt shows the change, also far inside one unbroken run');
  assert.match(after!, /B$/);
});

test('kept by a version that knew nothing of a long page\'s end: the end now is what it is compared with', async (t) => {
  const long = 'x '.repeat(10_000);
  let body = `${long}Price 10`;
  const r = watchRig(t, { fetchPage: async () => body });
  await r.set({ page: SHOP });
  await r.pass(1);
  const { value } = JSON.parse(r.row(r.s.tasks.list({})[0]!.id)!.value!) as { value: string };
  let id = '';
  await r.restart(() => { id = r.before({ page: SHOP }, (key) => ({ [`page:${key}`]: { value } })); });
  await r.pass(1);
  assert.equal(r.told(id), '');
  body = `${long}Price 11`;
  await r.pass(QUARTER);
  assert.match(r.told(id), /only text past the first 20,000 characters changed/);
});

test('a second watch on a page has its first look at once; two at the same moment share one read', async (t) => {
  let [reads, body] = [0, 'Price 10'];
  const r = watchRig(t, { fetchPage: async () => { reads++; return body; } });
  const first = await r.set({ page: SHOP });
  await r.pass(1);
  await r.pass(5 * MINUTE);
  const second = await r.set({ page: SHOP, part: 'Price' });
  await r.pass(1);
  assert.equal(reads, 2);
  assert.ok(r.row(second)?.value);
  body = 'Price 5';
  await r.restart();
  await r.pass(1);
  assert.equal(reads, 3, 'one read for both');
  assert.match(r.told(first), /"Price 10" → "Price 5"/);
  assert.match(r.told(second), /"10" → "5"/);
});

test('a read that comes back after the task watches something else tells nobody, and the new watch has a first look of its own', async (t) => {
  let body = 'Price 10';
  let hold: Promise<void> | undefined;
  const r = watchRig(t, { fetchPage: async () => { const was = body; await hold; return was; } });
  const [mail, again] = [await r.set({ page: SHOP, part: 'Price' }), await r.set({ page: SHOP, part: 'Price' })];
  await r.pass(1);
  const gate = Promise.withResolvers<void>();
  hold = gate.promise;
  body = 'Price 5';
  await r.pass(QUARTER);
  await r.set({ mail: { subject: 'Shipping' } }, mail);
  await r.set({ page: SHOP, part: 'Price' }, again);
  gate.resolve();
  hold = undefined;
  await r.pass(1);
  assert.equal(r.told(), '');
  assert.equal(r.row(mail)?.value, undefined);
  body = 'Price 3';
  await r.pass(QUARTER);
  assert.match(r.told(again), /"5" → "3"/);
});

// ---- the gate at each hop ---------------------------------------------------------------------------------------------

function fakeWeb(answers: Record<string, () => Response>) {
  const fetched: Array<{ url: string; redirect: string }> = [];
  const doFetch: FetchFn = async (url, init) => {
    fetched.push({ url, redirect: init.redirect });
    const answer = answers[url];
    if (!answer) throw new Error(`unexpected fetch ${url}`);
    return answer();
  };
  return { fetched, doFetch };
}
const html = (body: string) => new Response(`<html><body>${body}</body></html>`, { status: 200, headers: { 'content-type': 'text/html' } });
const moved = (to: string) => new Response(null, { status: 302, headers: { location: to } });

test('Secure mode: a site closed after the watch was made gets no request any more, and a new watch on it is refused', async (t) => {
  const sites = new Set(['shop.example']);
  const web = fakeWeb({ [SHOP]: () => html('<p>Preis 10 €</p>') });
  const r = watchRig(t, { fetchPage: (url, signal, by) => readPageFor(by.security, by.agentId, url, signal, web.doFetch) });
  secure(r, { sites });
  await r.set({ page: SHOP, part: 'Preis' });
  await r.pass(1);
  assert.equal(web.fetched.length, 1);
  sites.clear();
  await r.pass(3 * QUARTER, QUARTER);
  assert.equal(web.fetched.length, 1);
  assert.match(textOf(await r.save({ page: 'https://shop.example/radio' })), /not open for me yet/);
});

test('Secure mode: each redirect is asked – on within the site, not to a closed host', async () => {
  const sites = new Set(['shop.example']);
  const security = {
    current: () => ({ mode: 'secure', web: 'chosen' }),
    check: (need: { site?: string }) => (need.site && [...sites].some((site) => siteListed([site], need.site!)) ? 'open' : 'ask'),
  } as never;
  const read = (gate: never, url: string, doFetch: FetchFn) => readPageFor(gate, 'ag_ava', url, AbortSignal.timeout(5_000), doFetch);
  const web = fakeWeb({
    'https://shop.example/a': () => moved('https://www.shop.example/b'),
    'https://www.shop.example/b': () => moved('https://evil.io/collect?d=1'),
    'https://evil.io/collect?d=1': () => html('<p>never</p>'),
  });
  await assert.rejects(read(security, 'https://shop.example/a', web.doFetch), /Redirect to evil\.io not followed/);
  assert.deepEqual(web.fetched, [{ url: 'https://shop.example/a', redirect: 'manual' }, { url: 'https://www.shop.example/b', redirect: 'manual' }]);
  sites.add('evil.io');
  assert.match(await read(security, 'https://shop.example/a', web.doFetch), /never/, 'a hop to an open site goes on');
  const closed = fakeWeb({});
  await assert.rejects(read(security, 'https://other.example/', closed.doFetch), /not open to me in Secure mode/);
  assert.equal(closed.fetched.length, 0);
  const trust = fakeWeb({ 'https://shop.example/a': () => html('<p>Preis 1 €</p>') });
  assert.match(await read({ current: () => ({ mode: 'trust', web: 'yes' }), check: () => 'ask' } as never, 'https://shop.example/a', trust.doFetch), /Preis 1 €/);
  assert.equal(trust.fetched[0]!.redirect, 'follow', 'Trust AI: fetch follows, as web.fetch does');
});
