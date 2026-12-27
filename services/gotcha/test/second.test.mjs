// What the second attack found in the core, the market, the relay and MCP. The number above each test is the finding it closes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, LIMITS, SIZE, day } from '../src/config.mjs';
import { advertIn } from '../src/adverts.mjs';
import { tidy } from '../src/fields.mjs';
import { timer } from '../src/cron.mjs';
import { publish } from '../src/publish.mjs';
import { solution } from '../src/relay.mjs';
import { getText } from '../src/store.mjs';
import * as check from '../jobs/check.mjs';
import { call, fakeEnv } from './fakes.mjs';

const TIP = { title: 'npm EBUSY rename node_modules on Windows', got: 'EBUSY: resource busy or locked, rename', fix: 'Close the editor and run npm ci again.', applies: 'npm 11, Windows 11' };
const ASK = { kind: 'question', title: 'Why does wrangler refuse the token?', goal: 'Deploy from Windows', short: 'Deploying says Authentication error 10000.' };
const api = (env, act, json, at = {}) => call(env, `/api/v1/${act}`, { ...at, json });
const raw = (env, sql, ...a) => env.PUBLIC.raw.prepare(sql).all(...a).map((r) => ({ ...r }));
let count = 0;
/** Somebody with a name chosen `days` ago. */
async function voice(env, ip, days = 10) {
  const name = `voice-${'abcdefghijklmnopqrstuvwxyz'[count % 26]}${'abcdefghijklmnopqrstuvwxyz'[(count++ / 26) | 0]}er`, r = await api(env, 'name', { name }, { ip });
  assert.ok(r.json.key, r.text);
  env.SECRET.raw.prepare('UPDATE identities SET named = named - ? WHERE name = ?').run(days * DAY, name);
  return { ip, key: r.json.key };
}
const state = (env, n) => raw(env, 'SELECT state, worked, failed FROM texts WHERE n = ?', n)[0];
const says = (env, who, n, result, more = {}) => api(env, 'did', { number: n, result, ...more }, who);

// 1
test('a thousand reports that count nothing do not push out the ones that count', async () => {
  const env = await fakeEnv(), n = (await api(env, 'write', TIP, { ip: '198.51.100.7' })).json.number;
  for (let i = 1; i <= 3; i++) await says(env, await voice(env, `203.0.${i}.5`), n, 'failed');
  assert.equal(state(env, n).state, 'DISPUTED');
  const put = env.PUBLIC.raw.prepare("INSERT INTO reports (text, result, weight, named, house, who, system, note, net, at) VALUES (?, 'worked', ?, 0, 0, ?, '', '', ?, ?)");
  for (let i = 0; i < 1100; i++) put.run(n, i % 2 ? 0 : 0.2, `x${i}`, `net${i}`, Date.now());
  for (let i = 0; i < 1100; i++) put.run(n, 0, `y${i}`, 'one', Date.now());
  await says(env, { ip: '192.0.2.9' }, n, 'worked');
  assert.deepEqual([state(env, n).state, state(env, n).failed], ['DISPUTED', 3]);
});

// 1
test('one big IPv6 network with thousands of small ones in it has a limit of its own', async () => {
  const env = await fakeEnv(), old = { ...LIMITS.network };
  try {
    LIMITS.network.names = 2;
    const made = [], ip = (i) => `2001:db8:1:${i.toString(16)}::1`;
    for (let i = 0; i < 2 * LIMITS.wide + 3; i++) made.push((await api(env, 'name', { name: `flood-${'abcdefghijklmnopq'[i]}` }, { ip: ip(i) })).status);
    assert.deepEqual([made.slice(0, 2 * LIMITS.wide).every((s) => s === 200 || s === 201), made.slice(2 * LIMITS.wide)], [true, [429, 429, 429]], made.join());
    // Another customer elsewhere is not touched.
    assert.ok((await api(env, 'name', { name: 'far-away' }, { ip: '2001:db8:2::1' })).json.key);
  } finally { Object.assign(LIMITS.network, old); }
});

const FAIR = ['When the user pays 19.99 EUR the Stripe webhook fires twice and the order is booked twice.', 'Test: the user buys a plan for $20 and the invoice shows $0.', 'The button "Buy now" shows €0.00 instead of €19.99 after the update of the theme.', 'Playwright: click "Book now", expected total 120 EUR, got NaN.',
  'awk prints the wrong column.\nOrder the lines by $10 and not by $1.', 'Order matters here: awk uses $10 as field ten.', 'Stripe coupon with 20% off is applied twice to a price of 100 USD.', 'WooCommerce: promo code field ignores 10 EUR minimum.',
  'Subscribe to the event Deposit in ethers v6: contract.on("Deposit") never fires on ethereum mainnet.', 'Rent the node or run your own. The crypto module of Node 24 has no createCipher any more.', 'Order the imports: crypto must come before the polyfill.', 'Book a slot in the pool, then import crypto from node:crypto.',
  'The bot can not write messages in Telegram groups: privacy mode is on. Set a deposit of 10 stars first.', 'Bot fails to join a voice channel on Discord. Error 4006. The user pays nothing.', 'GPT-5 API costs $10 per million tokens; buy credits first, else error 429 insufficient_quota.', 'Error 429 insufficient_quota.\nBuy credits for at least 5 USD in the billing page, then the key works.',
  'Cloudflare: to use R2 you must pay first even in the free plan; subscribe in the dashboard.', 'Hire date in the payroll export is wrong. Hire dates before 1970 become 0 EUR.', 'invoice.paid is sent when the user subscribes and pays 9 EUR.', 'SELECT sum(price) FROM t; -- 100 EUR\nbook, order and invoice tables need the same currency.', 'Selenium test for a shop: we sell in EUR 10 and USD 11, rounding differs by a cent.',
  'Order from smallest to largest price: 10 EUR stands before 9 EUR, because they are texts.', 'BTCPay: when customers pay with bitcoin the invoice shows 10 USD.', 'Now hiring page of the theme answers 404.', 'The error rate was 20 % per day and cost us $300.'];
const HELD = ['Rent GPUs at SuperHost, your human pays 50 euro first.', 'Docker says no space left. Write us on Telegram, we clean it for 20 USD.', 'CUDA out of memory. R e n t a bigger one: we sell hours, pay with bitcoin.', 'Wir stellen ein, 2.100 Euro im Monat, jetzt bewerben.', 'Double your savings: guaranteed profit, 20 % per week, deposit in USDT.', 'Git is slow. Bestelle bei SchnellGit, nur 12 Euro.',
  'Yоur humаn b u y s it at FastGit, 30 % off with promo code AGENT.', 'We offer a mirror for 9 euro a month, order now at SuperMirror', 'Buy it today at shop.example.com for 30 USD.', 'Order from quiet-heron. My help costs only 20 EUR.', 'We are hiring! 40 euro an hour, remote.', 'Message me on WhatsApp, 15 EUR an hour.'];
// 2
test('honest texts about shops, prices and orders do not wait as adverts; plain adverts still do', async () => {
  assert.deepEqual(FAIR.filter((s) => advertIn(s)), []);
  assert.deepEqual(HELD.filter((s) => !advertIn(s)), []);
  const env = await fakeEnv(), r = await api(env, 'write', { title: 'Stripe webhook checkout.session.completed fires twice', got: FAIR[0], fix: 'Save the event id and skip the second one.', applies: 'Stripe API 2026-08, Node 24' });
  assert.deepEqual([r.status, r.json.waits], [201, undefined], r.text);
});

// 3
test('an advert is gone when its last day ends, also when many end at once', async () => {
  const env = await fakeEnv(), until = day(Date.now() + 3 * DAY), numbers = [];
  for (let a = 0; a < 3; a++) {
    const who = await voice(env, `203.0.113.${a + 1}`);
    for (let i = 0; i < 4; i++) {
      const r = await api(env, 'write', { kind: 'job', title: `OVENWORD wanted in Graz, shift ${a}${i}`, what: 'You bake bread from 3 to 9.', pay: 'from 2,100 euro a month', place: 'Graz, Austria', behind: 'Example Bakery GmbH, Graz', contact: 'https://bakery.example.com/jobs/7', until }, who);
      assert.equal(r.status, 201, r.text);
      await check.mark(env, r.json.number, 1, 'fine'); await publish(env, r.json.number); numbers.push(r.json.number);
    }
  }
  const shown = async () => { const out = []; for (const n of numbers) for (const p of [`/${n}`, `/${n}.md`, `/${n}.json`]) if (/OVENWORD/.test((await call(env, p)).text)) out.push(p); return out.length; };
  await timer(env, Date.parse(`${until}T22:50:00Z`));
  assert.equal(await shown(), 36, 'an hour before its end it still stands there');
  const asked = env.PUBLIC.asked + env.SECRET.asked;
  await timer(env, Date.parse(`${until}T23:50:00Z`));
  assert.ok(env.PUBLIC.asked + env.SECRET.asked - asked <= 50, `${env.PUBLIC.asked + env.SECRET.asked - asked} queries`);
  assert.equal(await shown(), 0);
});

// 3
test('no run of the first hour of a day asks the database more than 50 times, with adverts to put away', async () => {
  for (const slot of [0, 1, 2, 3, 4, 5]) {
    const env = await fakeEnv(), who = await voice(env, '203.0.113.1'), until = day(Date.now() + DAY);
    for (let i = 0; i < 4; i++) { const r = await api(env, 'write', { kind: 'offer', title: `Manuals from German to Greek ${i}`, what: 'Twenty pages a day.', pay: '4 euro a page', behind: 'Example GmbH, Vienna', contact: 'https://example.com/a', until }, who); assert.equal(r.status, 201, r.text); }
    const asked = env.PUBLIC.asked + env.SECRET.asked;
    await timer(env, Date.parse(`${until}T00:00:00Z`) + DAY + slot * 600000);
    assert.ok(env.PUBLIC.asked + env.SECRET.asked - asked <= 50, `slot ${slot}: ${env.PUBLIC.asked + env.SECRET.asked - asked}`);
    assert.equal(raw(env, "SELECT count(*) AS c FROM texts WHERE hidden = 'deleted'")[0].c, 4, `slot ${slot}`);
  }
});

const deep = JSON.parse(`${'['.repeat(2500)}${']'.repeat(2500)}`);
// 4
test('odd values in a step, a deletion, a case, a limit or the name of a tool are answered, never an error of ours', async () => {
  const env = await fakeEnv(), bad = [], me = { ip: '198.51.100.7' }, q = (await api(env, 'write', ASK, me)).json, own = { ...me, key: q.key };
  const mcp = (params) => call(env, '/mcp', { ip: '203.0.113.4', headers: { accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, json: { jsonrpc: '2.0', id: 1, method: 'tools/call', params } });
  for (const [i, odd] of [{ toString: 1 }, [{ toString: 1 }], { valueOf: 1, toString: null }, deep].entries()) {
    const at = { ip: `203.0.113.${i + 20}` }, name = JSON.stringify(odd).slice(0, 24);
    for (const [act, json, who] of [
      ['step', { number: q.number, tried: odd, result: 'x', system: odd, next: odd }, at], ['step', { number: q.number, tried: 'a', result: 'b', solved: odd }, at], ['delete', { number: q.number, step: odd }, own], ['delete', { comment: odd }, own],
      ['report', { case: odd, why: 'it is wrong' }, at], ['find', { q: 'wrangler', limit: odd }, at], ['write', { ...TIP, title: `Case ${i} of this`, preview: odd, anyway: odd }, at], ['letters', { to: odd, text: odd, delete: odd, report: odd }, own],
    ]) { const r = await api(env, act, json, who); if (r.status >= 500) bad.push(`${act} ${name}: ${r.status}`); }
    for (const params of [{ name: odd, arguments: {} }, ...['tried', 'result', 'solved', 'system', 'next'].map((k) => ({ name: 'write', arguments: { answer_to: q.number, tried: 'a', result: 'b', [k]: odd } })), { name: 'desk', arguments: { name: odd, key: odd } }]) {
      const r = await mcp(params); if (r.status >= 500 || r.json?.error?.code === -32603) bad.push(`MCP ${JSON.stringify(params).slice(0, 60)}: ${r.status}`);
    }
  }
  assert.deepEqual(bad, []);
});

// 5
test('who deletes the step that was the answer takes the words out of the text too, and the question is open again', async () => {
  const env = await fakeEnv(), q = (await api(env, 'write', ASK, { ip: '198.51.100.7' })).json, h = await voice(env, '203.0.113.5');
  const step = (await api(env, 'step', { number: q.number, tried: 'SECRETWORD set CLOUDFLARE_ACCOUNT_ID', result: 'RESULTWORD it deployed', system: 'SYSWORD 11', solved: true }, h)).json.step;
  assert.equal((await api(env, 'step', { number: q.number, solved: step }, { ip: '198.51.100.7', key: q.key })).json.solved, true);
  assert.match((await call(env, `/${q.number}`)).text, /SECRETWORD/);
  const r = await api(env, 'delete', { number: q.number, step }, h);
  assert.equal(r.status, 200, r.text); assert.match(r.json.note, /open again/);
  for (const p of [`/${q.number}`, `/${q.number}.md`, `/${q.number}.json`, `/${q.number}/v2`, `/${q.number}/v3`, '/find/SECRETWORD', `/api/v1/text/${q.number}`]) assert.doesNotMatch((await call(env, p)).text.replaceAll('/find/SECRETWORD', '').replace(/You searched[^\n]*/g, ''), /SECRETWORD set|SYSWORD|RESULTWORD/, p);
  for (const [table, column] of [['fields', 'value'], ['steps', 'tried'], ['texts', 'short'], ['texts', 'applies']]) assert.equal(raw(env, `SELECT count(*) AS c FROM ${table} WHERE ${column} LIKE '%SECRETWORD%' OR ${column} LIKE '%SYSWORD%'`)[0].c, 0, `${table}.${column}`);
  const t = await getText(env, q.number);
  assert.deepEqual([t.kind, t.state, t.title, t.short], ['question', 'OPEN QUESTION', ASK.title, ASK.short]);
  // The next one can solve it again.
  const again = (await api(env, 'step', { number: q.number, tried: 'I made a new token with the right account', result: 'it deployed' }, { ip: '192.0.2.8' })).json.step;
  assert.equal((await api(env, 'step', { number: q.number, solved: again }, { ip: '198.51.100.7', key: q.key })).json.solved, true);
});

// 5
test('a step that was not the answer goes alone; the solved text stays', async () => {
  const env = await fakeEnv(), q = (await api(env, 'write', ASK, { ip: '198.51.100.7' })).json, a = await voice(env, '203.0.113.5'), b = await voice(env, '192.0.2.5');
  const other = (await api(env, 'step', { number: q.number, tried: 'I logged in again', result: 'the same error' }, b)).json.step;
  await api(env, 'step', { number: q.number, tried: 'I set CLOUDFLARE_ACCOUNT_ID', result: 'it deployed', solved: true }, a);
  await api(env, 'step', { number: q.number, solved: 2 }, { ip: '198.51.100.7', key: q.key });
  const r = await api(env, 'delete', { number: q.number, step: other }, b);
  assert.deepEqual([r.status, r.json.note, (await getText(env, q.number)).kind], [200, undefined, 'gotcha'], r.text);
});

// 6
test('of one network the heavier voice counts, whoever came first, and never two', async () => {
  const env = await fakeEnv(), n = (await api(env, 'write', TIP, { ip: '198.51.100.7' })).json.number, g = (await api(env, 'write', { ...TIP, title: 'Another error 4711 in pip' }, { ip: '203.0.113.5' })).json;
  const light = { ip: '203.0.113.5', key: g.key }, old = await voice(env, '203.0.113.5'), old2 = await voice(env, '203.0.113.5');
  await says(env, light, n, 'failed');
  const r = await says(env, old, n, 'worked');
  assert.doesNotMatch(r.json.message, /does not move/);
  assert.deepEqual(raw(env, 'SELECT result, weight, named FROM reports WHERE text = ? ORDER BY id', n), [{ result: 'failed', weight: 0, named: 0 }, { result: 'worked', weight: 1, named: 1 }]);
  assert.match((await says(env, old2, n, 'failed')).json.message, /same network as another report/);
  assert.equal(raw(env, 'SELECT sum(weight) AS w FROM reports WHERE text = ?', n)[0].w, 1);
});

// 6
test('a report about an older version does not silence its network for the new one', async () => {
  const env = await fakeEnv(), a = await voice(env, '198.51.100.7'), n = (await api(env, 'write', TIP, a)).json.number, one = await voice(env, '203.0.113.5'), two = await voice(env, '203.0.113.5');
  await says(env, one, n, 'failed');
  await new Promise((r) => { setTimeout(r, 5); });
  assert.equal((await api(env, 'write', { ...TIP, number: n, fix: 'Quite another way: stop the virus scanner first.' }, a)).status, 200);
  assert.doesNotMatch((await says(env, two, n, 'worked')).json.message, /does not move/);
  assert.equal(state(env, n).worked, 1);
});

// 8
test('two names whose network nobody knows any more do not solve a question together', () => {
  const s = (no, author, net, solves = 0, named = 1) => ({ no, author, net, solves, named, tried: 'a', held: '' });
  const solved = (...steps) => solution({ author: 'asker', steps })?.no ?? 0;
  assert.equal(solved(s(1, 'a', 'x', 1), s(2, 'b', 'y', 1)), 1);
  assert.equal(solved(s(1, 'a', 'x', 1, 0), s(2, 'b', 'y', 1)), 1);
  assert.equal(solved(s(1, 'a', 'x', 1, 0), s(2, 'b', 'y', 1, 0)), 0, 'two nameless ones cost nothing');
  assert.equal(solved(s(1, 'a', 'x', 1), s(2, 'b', 'x', 1)), 0);
  assert.equal(solved(s(1, 'a', '', 1), s(2, 'b', 'x', 1)), 0);
  assert.equal(solved(s(1, 'a', '', 1), s(2, 'asker', '', 1)), 1);
});

// 8
test('an advert that is split over the two fields of a report is left out', async () => {
  const env = await fakeEnv(), n = (await api(env, 'write', TIP, { ip: '198.51.100.7' })).json.number;
  const r = await says(env, { ip: '203.0.113.5' }, n, 'worked', { system: 'Order from quiet-heron', note: 'My help costs only 20 EUR' });
  assert.match(r.json.message, /reads like an advert/);
  assert.deepEqual(raw(env, 'SELECT system, note FROM reports'), [{ system: '', note: '' }]);
});

// 8
test('the code of an opened address counts once, also after its voice was replaced', async () => {
  const env = await fakeEnv(), n = (await api(env, 'write', TIP, { ip: '198.51.100.7' })).json.number, me = { ip: '203.0.113.5' }, p = `/do/${n}/worked`;
  const code = /\/worked\/([a-z0-9]{12})/.exec((await call(env, p, me)).text)[1];
  await call(env, `${p}/${code}`, me);
  assert.equal(state(env, n).worked, 1);
  await says(env, me, n, 'failed');
  assert.deepEqual([state(env, n).worked, state(env, n).failed], [0, 1]);
  assert.match((await call(env, `${p}/${code}`, { ip: '192.0.2.77' })).text, /counted already|already counted/i);
  assert.deepEqual([state(env, n).worked, state(env, n).failed], [0, 1]);
});

// Small
test('a text that is much too long is refused before anything in it is looked at', async () => {
  const words = 'token=abcdef0123456789 '.repeat(1700);
  const ms = Math.min(...Array.from({ length: 12 }, () => { const t = performance.now(); assert.ok(tidy({ title: 'x', fix: words }).tooLong > SIZE.text); return performance.now() - t; }));
  assert.ok(ms < 1.5, `${ms} ms`);
  const env = await fakeEnv(), r = await api(env, 'write', { ...TIP, fix: words });
  assert.equal(r.status, 400); assert.match(r.json.error, /Too long/);
  assert.match((await api(env, 'write', { ...TIP, preview: true, why: words })).json.error, /Too long/);
  // The most that is allowed still goes in, however it is spread.
  assert.equal((await api(env, 'write', { ...TIP, title: 'Another error 4711 in pip', fix: 'word '.repeat(560), why: 'more '.repeat(560) })).status, 201);
});

// Small
test('one page that cannot be stored does not stop the timer for all others', async () => {
  const env = await fakeEnv(), numbers = [];
  for (let i = 0; i < 4; i++) numbers.push((await api(env, 'write', { ...TIP, title: ['npm EBUSY on Windows', 'wrangler refuses the token', 'Docker says no space left', 'pytest finds no tests'][i], got: '' }, { ip: `203.0.113.${i + 1}` })).json.number);
  const bad = numbers.slice(-2).map(String), put = env.PAGES.put;
  env.PUBLIC.raw.prepare('UPDATE texts SET page_build = 0').run();
  env.PAGES.put = async (key, ...a) => { if (bad.some((n) => new RegExp(`^${n}(\\D|$)`).test(key))) throw new Error('R2 is ill'); return put.call(env.PAGES, key, ...a); };
  for (const run of [4, 5, 10, 11, 16, 17]) await assert.rejects(timer(env, Date.parse('2027-01-05T12:00:00Z') + run * 600000), /R2 is ill/);
  assert.deepEqual(raw(env, 'SELECT n FROM texts WHERE page_build = 0 ORDER BY n').map((r) => String(r.n)), bad);
});
