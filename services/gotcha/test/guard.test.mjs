// The brake and its rules, against a made-up Cloudflare. No network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FAST, FILES, isFile, NO_CRAWLERS } from '../guard/addresses.mjs';
import { guardByLogin } from '../guard/by-login.mjs';
import { ALIVE, decide, LIMITS, NOTE, readCalls, readDecision } from '../guard/decide.mjs';
import { guardSettings } from '../guard/deploy.mjs';
import { busyRule, crawlersIn, setupRules } from '../guard/rule-texts.mjs';
import { applyRules, frontIsFile } from '../guard/rules.mjs';
import guard, { look } from '../guard/worker.mjs';
import { names } from '../jobs/cloud.mjs';

const at = (time) => new Date(`2026-12-24T${time}Z`);
const n = names('gotcha-test');

/** Routes, rules, files and statistics of one account, with the answers the real API gives. */
function cloud({ calls = 0, others = 0, speed = 0, rowsRead = 0, rowsWritten = 0, sets = {} } = {}) {
  const me = { calls, others, speed, rowsRead, rowsWritten, sent: [], files: new Map(), sets, routes: ['/*', '/'].map((p, i) => ({ id: `r${i}`, pattern: n.host + p, script: n.worker })) };
  me.graphql = async (query, v) => {
    if (query.includes('d1AnalyticsAdaptiveGroups')) {
      if (me.rowsError) throw me.rowsError;
      return { viewer: { accounts: [{ rows: me.rows ?? [{ sum: { rowsRead: me.rowsRead, rowsWritten: me.rowsWritten } }] }] } };
    }
    if (me.callsError) throw me.callsError;
    return { viewer: { accounts: [{
      day: [{ dimensions: { scriptName: v.script }, sum: { requests: me.calls } }, { dimensions: { scriptName: 'openautark' }, sum: { requests: me.others } }],
      minutes: me.speed ? [{ dimensions: { datetimeMinute: v.from }, sum: { requests: me.speed } }] : [],
    }] } };
  };
  me.zone = async () => ({ zone: 'z', account: 'a' });
  me.raw = async (method, path, { body } = {}) => {
    const key = path.split('/objects/')[1];
    if (method === 'GET') return me.files.has(key) ? new Response(me.files.get(key)) : new Response('', { status: 404 });
    me.files.set(key, body);
    return new Response('{}');
  };
  me.json = async (method, path, body) => {
    if (method !== 'GET') me.sent.push([method, path, body]);
    const [, phase] = /phases\/(\w+)\/entrypoint/.exec(path) ?? [];
    if (phase) return me.sets[phase] ?? null;
    if (path.endsWith('/workers/routes')) return structuredClone(me.routes);
    if (path.includes('/workers/routes/')) { const r = me.routes.find((x) => path.endsWith(x.id)); delete r.script; Object.assign(r, body); return r; }
    const [, set, rule] = /rulesets\/(\w+)\/rules(?:\/(\w+))?/.exec(path) ?? [];
    const rules = set && Object.values(me.sets).find((s) => s.id === set).rules;
    if (method === 'PATCH') return Object.assign(rules.find((r) => r.id === rule), body);
    if (method === 'DELETE') return rules.splice(rules.findIndex((r) => r.id === rule), 1);
    if (method === 'POST' && rules) return rules.push({ id: `n${rules.length}`, ...body });
    if (method === 'POST') { me.sets[body.phase] = { id: body.phase, rules: body.rules.map((r, i) => ({ id: `n${i}`, ...r })) }; return me.sets[body.phase]; }
    throw new Error(`the made-up Cloudflare does not know ${method} ${path}`);
  };
  return me;
}

test('decide: open below the limit, rests at it until midnight UTC', () => {
  const now = at('10:00:00');
  assert.deepEqual([decide({ calls: 29_999, total: 40_000, now }).open, decide({ calls: 30_000, total: 40_000, now }).open], [true, false]);
  assert.equal(decide({ calls: 30_000, total: 40_000, now }).until, '2026-12-25T00:00:00.000Z');
});

test('decide: the calls of the other programs count too', () => {
  assert.equal(decide({ calls: 10, total: 70_000, now: at('10:00:00') }).open, false);
});

test('database limits are inclusive, and take priority over a temporary surge', () => {
  const low = { calls: 1, total: 1, rowsRead: 2_999_999, rowsWritten: 59_999, now: at('23:59:59') };
  assert.equal(decide(low).open, true);
  for (const full of [{ rowsRead: 3_000_000 }, { rowsWritten: 60_000 }]) {
    const want = decide({ ...low, ...full, speed: 20_000 });
    assert.equal(want.open, false);
    assert.equal(want.until, '2026-12-25T00:00:00.000Z');
  }
});

test('the two requests use the same UTC day and the database query has one account-wide sum', async () => {
  const cf = cloud({ calls: 1 }), sent = [];
  const graphql = async (q, v) => { sent.push([q, v]); return cf.graphql(q, v); };
  const now = new Date('2026-12-25T00:59:59+01:00');
  assert.equal((await readDecision(graphql, { account: 'a', script: n.worker, now })).open, true);
  assert.equal(sent.length, 2);
  assert.ok(sent.every(([, v]) => v.day === '2026-12-24'));
  const [query, variables] = sent.find(([q]) => q.includes('d1AnalyticsAdaptiveGroups'));
  assert.deepEqual(variables, { account: 'a', day: '2026-12-24' });
  assert.equal(query.replace(/\s/g, ''), 'query($account:string!,$day:Date!){viewer{accounts(filter:{accountTag:$account}){rows:d1AnalyticsAdaptiveGroups(limit:1,filter:{date:$day}){sum{rowsReadrowsWritten}}}}}');
});

test('decide: a flood is stopped before the limit, and quiet high numbers are not a flood', () => {
  const now = at('10:00:00');
  assert.equal(decide({ calls: 5_000, total: 6_000, speed: 11_000, now }).open, false);
  assert.equal(decide({ calls: 100, total: 65_000, speed: 0, now }).open, true);
});

test('readCalls: throws when the numbers cannot be true, instead of opening', async () => {
  const empty = async () => ({ viewer: { accounts: [{ day: [], minutes: [] }] } });
  await assert.rejects(readCalls(empty, { account: 'a', script: 'x', now: at('10:00:00') }), /empty/);
  assert.equal((await readCalls(empty, { account: 'a', script: 'x', now: at('00:05:00') })).calls, 0);
  await assert.rejects(readCalls(async () => ({ viewer: { accounts: [] } }), { account: 'a', script: 'x' }), /no numbers/);
});

test('by login: takes the program out of both routes at 30,000, once, and puts it back the next day', async () => {
  const cf = cloud();
  const run = (calls, now) => guardByLogin(cf, n.name, { pretend: { calls, total: calls, speed: 0, now } });
  assert.equal((await run(29_999, at('10:00:00'))).changed, false);
  assert.equal((await run(30_000, at('10:05:00'))).changed, true);
  assert.deepEqual(cf.routes.map((r) => r.script), [undefined, undefined]);
  assert.equal(JSON.parse(cf.files.get('a/brake.json')).open, false);
  assert.equal((await run(31_000, at('10:10:00'))).changed, false);
  assert.equal(JSON.parse(cf.files.get(ALIVE)).checked, at('10:10:00').toISOString());
  await run(3, new Date('2026-12-25T00:05:00Z'));
  assert.deepEqual(cf.routes.map((r) => r.script), [n.worker, n.worker]);
  assert.ok(cf.routes.every((r) => r.request_limit_fail_open));
  assert.equal(JSON.parse(cf.files.get('a/brake.json')).open, true);
});

const closed = (cf) => cf.routes.every((r) => !r.script);

test('by login: database alone can close both routes, never reopen on a gap, and resume the next day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: at('10:00:00').getTime() });
  const cf = cloud({ rowsWritten: 60_000 });
  cf.callsError = new Error('call counts gone');
  const full = await guardByLogin(cf, n.name);
  assert.ok(full.changed && closed(cf));
  const held = cf.files.get(NOTE);
  assert.deepEqual(JSON.parse(held), { open: false, since: at('10:00:00').toISOString(), until: '2026-12-25T00:00:00.000Z' });
  cf.rowsWritten = 1;
  await assert.rejects(guardByLogin(cf, n.name), /call counts gone/);
  assert.equal((await guardByLogin(cf, n.name, { failures: 2 })).until, full.until);
  assert.equal(cf.files.get(NOTE), held);
  cf.callsError = null; cf.calls = 2;
  await assert.rejects(guardByLogin(cf, n.name), /same day/);
  t.mock.timers.setTime(Date.parse('2026-12-25T00:05:00Z'));
  cf.rows = [];
  assert.ok((await guardByLogin(cf, n.name, { failures: 3 })).waiting);
  assert.ok(closed(cf));
  assert.equal(cf.files.get(NOTE), held);
  cf.rows = undefined;
  assert.ok((await guardByLogin(cf, n.name)).open);
  assert.ok(cf.routes.every((route) => route.script === n.worker));
});

test('by login: database failure cannot prevent a Worker closure and otherwise follows the three-look rule', async () => {
  const cf = cloud({ calls: 1 });
  cf.rowsError = new Error('database counts gone');
  await assert.rejects(guardByLogin(cf, n.name, { failures: 1 }), /database counts gone/);
  assert.ok(!closed(cf));
  assert.ok((await guardByLogin(cf, n.name, { failures: 2 })).blind);
  assert.ok(closed(cf));
  cf.others = 69_999;
  assert.ok((await guardByLogin(cf, n.name)).until);
  assert.ok(JSON.parse(cf.files.get(NOTE)).until);
});

test('by login: numbers that fall within a day never open it, only midnight, a quiet flood or a person does', async () => {
  const cf = cloud();
  const run = (calls, now, more) => guardByLogin(cf, n.name, { pretend: { calls, total: calls, speed: 0, now, ...more } });
  await run(30_000, at('10:00:00'));
  await assert.rejects(run(5, at('10:05:00')), /fewer calls than before/);
  await assert.rejects(run(5, at('23:59:59')), /fewer calls than before/);
  assert.ok(closed(cf));
  await guardByLogin(cf, n.name, { release: true, pretend: { calls: 5, total: 5, now: at('10:10:00') } });
  assert.ok(!closed(cf));
  await run(100, at('11:00:00'), { speed: 20_000 });
  assert.ok(closed(cf));
  await run(20_000, at('11:05:00'));
  assert.ok(!closed(cf));
});

test('by login: an unreadable count leaves it as it is twice, then closes it, and never opens it', async () => {
  const cf = cloud(), good = cf.graphql;
  cf.graphql = async () => { throw new Error('statistics: gone'); };
  await assert.rejects(guardByLogin(cf, n.name, { failures: 0 }), /gone/);
  await assert.rejects(guardByLogin(cf, n.name, { failures: 1 }), /gone/);
  assert.ok(!closed(cf));
  const blind = await guardByLogin(cf, n.name, { failures: 2 });
  assert.deepEqual([blind.open, blind.blind, blind.changed, closed(cf)], [false, true, true, true]);
  await assert.rejects(guardByLogin(cf, n.name, { failures: 0 }), /gone/);
  assert.equal((await guardByLogin(cf, n.name, { failures: 9 })).changed, false);
  assert.ok(closed(cf));
  assert.equal(cf.files.has(ALIVE), false, 'a blind run is no sign of life');
  cf.graphql = good; cf.calls = 4;
  assert.equal((await guardByLogin(cf, n.name, {})).open, true);
  assert.ok(!closed(cf));
});

test('by login: a blind run keeps the note of a brake that rests until midnight', async () => {
  const cf = cloud();
  await guardByLogin(cf, n.name, { pretend: { calls: 30_000, total: 30_000, now: at('10:00:00') } });
  cf.graphql = async () => { throw new Error('gone'); };
  await guardByLogin(cf, n.name, { failures: 5 });
  assert.equal(JSON.parse(cf.files.get('a/brake.json')).until, '2026-12-25T00:00:00.000Z');
});

test('by login: one route that refuses does not save the other, a missing one is reported, and closing needs no bucket', async () => {
  const cf = cloud(), json = cf.json, raw = cf.raw;
  const full = { pretend: { calls: 30_000, total: 30_000, now: at('10:00:00') } };
  cf.json = async (method, path, body) => { if (method === 'PUT' && path.endsWith('r0')) throw new Error('answered 500'); return json(method, path, body); };
  await assert.rejects(guardByLogin(cf, n.name, full), /500/);
  assert.deepEqual(cf.routes.map((r) => r.script), [n.worker, undefined]);
  cf.json = json;
  cf.raw = async () => { throw new Error('bucket gone'); };
  await assert.rejects(guardByLogin(cf, n.name, full), /bucket gone/);
  assert.ok(closed(cf));
  await assert.rejects(guardByLogin(cf, n.name, { pretend: { calls: 1, total: 1, now: new Date('2026-12-25T00:05:00Z') } }), /bucket gone/);
  assert.ok(closed(cf), 'without the note it does not open');
  cf.raw = raw; cf.routes.pop();
  await assert.rejects(guardByLogin(cf, n.name, full), /missing/);
});

test('by login: made-up numbers never work on the real name', async () => {
  await assert.rejects(guardByLogin(cloud(), 'gotcha', { pretend: { calls: 30_000, total: 30_000, now: new Date() } }), /only for test names/);
});

test('by login: a daily hold survives a failed route and retries only that route even on low counts', async () => {
  const cf = cloud(), json = cf.json;
  const run = (calls, now) => guardByLogin(cf, n.name, { pretend: { calls, total: calls, now } });
  cf.json = async (method, path, body) => {
    if (method === 'PUT' && path.endsWith('r1')) throw new Error('one route failed');
    return json(method, path, body);
  };
  await assert.rejects(run(30_000, at('10:00:00')), /one route/);
  assert.deepEqual(cf.routes.map((r) => r.script), [undefined, n.worker]);
  assert.equal(JSON.parse(cf.files.get(NOTE)).until, '2026-12-25T00:00:00.000Z');
  cf.json = json; cf.sent.length = 0;
  await assert.rejects(run(1, at('10:01:00')), /same day/);
  assert.ok(closed(cf));
  assert.deepEqual(cf.sent.map(([, path]) => path.split('/').pop()), ['r1']);
  assert.ok(!cf.files.has(ALIVE));
  assert.ok((await run(1, new Date('2026-12-25T00:00:00Z'))).open);
  assert.ok(cf.routes.every((r) => r.script === n.worker));
});

function worker(options = {}) {
  const { phase, rule } = busyRule({ name: n.worker, host: n.host });
  const cf = cloud({ ...options, sets: { [phase]: { id: 'set', rules: [{ id: 'other', ref: 'somebody', enabled: true }, { id: 'mine', ...rule }] } } });
  const env = { SCRIPT: n.worker, HOST: n.host, ZONE: 'z', ACCOUNT: 'a', PAGES: { put: async (k, v) => cf.files.set(k, v), get: async (k) => (cf.files.has(k) ? new Response(cf.files.get(k)) : null) } };
  return { cf, env, phase, rule };
}

for (const stage of [1, 2]) {
  test(`stage ${stage}: failed note read or write after closing cannot turn a same-day low into a release`, async () => {
    for (const fail of ['get', 'put', 'both']) {
      const { cf, env, phase } = worker();
      const run = (now, calls, speed = 0) => {
        const numbers = { calls, total: calls, speed, now };
        return stage === 1 ? guardByLogin(cf, n.name, { pretend: numbers }) : look(env, { cf, now, numbers });
      };
      const rests = () => stage === 1 ? closed(cf) : cf.sets[phase].rules[1].enabled;
      if (fail === 'put') cf.files.set(NOTE, JSON.stringify({ open: true, since: at('09:00:00').toISOString(), until: null }));
      const raw = cf.raw, pages = env.PAGES;
      const unavailable = async () => { throw new Error('note unavailable'); };
      env.PAGES = { get: fail === 'put' ? pages.get : unavailable, put: fail === 'get' ? pages.put : unavailable };
      cf.raw = (method, ...args) => fail === 'both' || method === fail.toUpperCase() ? unavailable() : raw(method, ...args);
      await assert.rejects(run(at('10:00:00'), 30_000), /note unavailable/);
      assert.ok(rests());
      assert.ok(!cf.files.has(ALIVE));
      if (fail === 'both') assert.ok(!cf.files.has(NOTE));
      env.PAGES = pages; cf.raw = raw;
      if (fail === 'put') await run(at('10:01:00'), 1, 20_000); // not just a temporary surge
      await assert.rejects(run(at('10:02:00'), 1), /same day/);
      assert.ok(rests());
      assert.equal(JSON.parse(cf.files.get(NOTE)).until, '2026-12-25T00:00:00.000Z');
      assert.ok((await run(new Date('2026-12-25T00:00:00Z'), 1)).open);
      assert.ok(!rests());
    }
  });
}

test('Worker: a refused switch leaves a daily hold so the next low count retries the rule', async () => {
  const { cf, env, phase } = worker({ calls: 30_000 }), json = cf.json;
  cf.json = async (method, ...args) => {
    if (method === 'PATCH') throw new Error('rule refused');
    return json(method, ...args);
  };
  await assert.rejects(look(env, { cf, now: at('10:00:00') }), /rule refused/);
  cf.calls = 1; cf.json = json;
  await assert.rejects(look(env, { cf, now: at('10:01:00') }), /same day/);
  assert.ok(cf.sets[phase].rules[1].enabled);
  assert.ok((await look(env, { cf, now: new Date('2026-12-25T00:00:00Z') })).changed);
  assert.ok(!cf.sets[phase].rules[1].enabled);
});

test('the program of the brake: switches only its own rule, and only when it differs', async () => {
  const { cf, env, phase, rule } = worker({ calls: 30_000 });
  assert.equal((await look(env, { cf, now: at('10:00:00') })).changed, true);
  assert.equal((await look(env, { cf, now: at('10:01:00') })).changed, false);
  assert.equal(cf.sent.length, 1);
  assert.match(cf.sent[0][1], /rulesets\/set\/rules\/mine$/);
  assert.equal(cf.sent[0][2].expression, rule.expression);
  cf.calls = 0; cf.others = 4;
  await assert.rejects(look(env, { cf, now: at('10:02:00') }), /fewer calls than before/);
  await look(env, { cf, now: new Date('2026-12-25T00:01:00Z') });
  assert.deepEqual(cf.sets[phase].rules.map((r) => r.enabled), [true, false]);
});

test('Worker: daily database hold survives a surge, an outage and late statistics; valid low counts reopen', async () => {
  const { cf, env } = worker({ calls: 1, rowsRead: 3_000_000 });
  const check = (now) => look(env, { cf, now });
  cf.callsError = new Error('calls unavailable');
  assert.ok((await check(at('11:00:00'))).changed);
  const held = cf.files.get(NOTE);
  const until = '2026-12-25T00:00:00.000Z';
  assert.deepEqual(JSON.parse(held), { open: false, since: at('11:00:00').toISOString(), until });
  cf.rowsRead = 0; cf.callsError = null; cf.speed = 15_000;
  cf.rowsError = new Error('rows unavailable');
  assert.equal((await check(at('11:05:00'))).until, until);
  cf.speed = 0;
  await assert.rejects(check(at('11:10:00')), /rows unavailable/);
  cf.rowsError = null;
  await assert.rejects(check(at('11:15:00')), /same day/);
  const next = new Date('2026-12-25T00:10:00Z');
  cf.rows = [];
  assert.ok((await check(next)).waiting);
  cf.rows = undefined; cf.calls = 0;
  assert.ok((await check(next)).waiting);
  assert.equal(cf.files.get(NOTE), held);
  assert.equal(cf.sent.length, 1);
  cf.calls = 1;
  assert.ok((await check(next)).open);
  assert.equal(cf.sent.length, 2);
});

test('midnight delays leave the switch alone unless the other count already calls for closing', async () => {
  const { cf, env } = worker({ calls: 1 }), now = at('00:02:00');
  cf.rows = [];
  assert.ok((await look(env, { cf, now })).waiting);
  assert.equal(cf.sent.length, 0);
  cf.calls = 30_000;
  assert.ok((await look(env, { cf, now })).changed);
  const other = worker({ rowsRead: 3_000_000 });
  assert.ok((await look(other.env, { cf: other.cf, now })).changed);
});

test('one valid full database count still closes when the other is missing or invalid', async () => {
  for (const sum of [{ rowsRead: 3_000_000 }, { rowsRead: 'unknown', rowsWritten: 60_000 }]) {
    const { cf, env } = worker({ calls: 1 });
    cf.rows = [{ sum }];
    const full = await look(env, { cf, now: at('10:00:00') });
    assert.ok(full.changed && !full.open);
    assert.equal(full.until, '2026-12-25T00:00:00.000Z');
    cf.rows = [{ sum: { rowsRead: 1 } }];
    await assert.rejects(look(env, { cf, now: new Date(full.until) }), /invalid database counts/);
    assert.equal(cf.sent.length, 1);
  }
});

test('malformed, incomplete or missing counts cannot reopen a closed switch', async () => {
  const { cf, env } = worker({ calls: 1, speed: 20_000 });
  const check = () => look(env, { cf, now: at('10:00:00') });
  assert.ok((await check()).changed);
  cf.speed = 0;
  const good = { sum: { rowsRead: 0, rowsWritten: 0 } };
  for (const rows of [[], [good, good], [{}], [{ sum: { rowsRead: 0 } }], [{ sum: { rowsWritten: 0 } }]]) {
    cf.rows = rows;
    await assert.rejects(check(), /database/);
  }
  cf.rows = undefined;
  for (const key of ['rowsRead', 'rowsWritten', 'calls']) {
    const saved = cf[key];
    for (const value of [null, '0', -1, 0.1, Infinity, NaN]) {
      cf[key] = value;
      await assert.rejects(check(), /invalid/);
    }
    cf[key] = saved;
  }
  assert.equal(cf.sent.length, 1);
  assert.ok((await check()).open);
});

test('only a successful run of the real timer refreshes the public timestamp', async (t) => {
  const { cf, env, phase } = worker({ calls: 50 });
  t.mock.method(globalThis, 'fetch', async (url, { method, body }) => {
    if (method === 'POST' && url.endsWith('/graphql')) {
      const { query, variables } = JSON.parse(body);
      return Response.json({ data: await cf.graphql(query, variables) });
    }
    assert.equal(method, 'GET');
    assert.ok(url.endsWith('/' + phase + '/entrypoint'));
    return Response.json({ result: cf.sets[phase] });
  });
  await look(env, { cf, numbers: { calls: 5, total: 5 } });
  assert.equal(cf.files.has(ALIVE), false);
  const start = Date.now();
  await guard.scheduled({}, env);
  const good = JSON.parse(cf.files.get(ALIVE));
  assert.deepEqual(Object.keys(good), ['checked']);
  assert.ok(Date.parse(good.checked) >= start && Date.parse(good.checked) <= Date.now());
  cf.files.set(ALIVE, 'previous run');
  cf.rowsError = new Error('row counter unavailable');
  await assert.rejects(guard.scheduled({}, env), /row counter unavailable/);
  assert.equal(cf.files.get(ALIVE), 'previous run');
  cf.rowsError = null;
  cf.sets[phase].rules = [];
  await assert.rejects(guard.scheduled({}, env), /missing/);
  assert.equal(cf.files.get(ALIVE), 'previous run');
});

test('the program of the brake: complains when its rule is missing, and has no door', async () => {
  await assert.rejects(look({ SCRIPT: n.worker, HOST: n.host }, { cf: cloud({ calls: 4 }) }), /missing/);
  assert.deepEqual(Object.keys(guard), ['scheduled']);
  const s = guardSettings(n, { zone: 'z', account: 'a' });
  assert.deepEqual([s.name, s.workers_dev, s.preview_urls, s.routes, s.vars.HOST], ['gotcha-test-guard', false, false, undefined, n.host]);
});

test('rules: leaves the rules of others alone, and a second setup does not open the brake', async () => {
  const foreign = { id: 'x', ref: 'foreign', enabled: true };
  const cf = cloud({ sets: { http_request_dynamic_redirect: { id: 'set', rules: [foreign] } } });
  const list = setupRules({ name: n.name, host: n.host, robots: 'User-agent: GPTBot\nUser-agent: Google-Extended\nUser-agent: *\n' });
  const first = await applyRules(cf, 'z', list, 'on');
  assert.ok(first.every((l) => l.startsWith('made')), first.join());
  const busy = cf.sets.http_request_dynamic_redirect.rules[1];
  assert.equal(busy.enabled, false);
  busy.enabled = true;
  cf.sets.http_config_settings.rules[0].expression = 'old';
  const second = await applyRules(cf, 'z', list, 'on');
  assert.deepEqual(second.map((l) => l.split(' ')[0]), ['same', 'same', 'same', 'same', 'same', 'renewed']);
  assert.equal(cf.sets.http_request_dynamic_redirect.rules[1].enabled, true);
  await applyRules(cf, 'z', list, 'off');
  assert.deepEqual(cf.sets.http_request_dynamic_redirect.rules, [foreign]);
  assert.ok(!cf.sent.some(([method]) => method === 'PUT'));
});

test('rules: show tells what would change and changes nothing', async () => {
  const cf = cloud({ sets: { http_request_dynamic_redirect: { id: 'set', rules: [{ id: 'x', ref: 'foreign' }] }, http_ratelimit: { id: 'rl', rules: [{ id: 'y', ref: 'foreign' }] } } });
  const list = setupRules({ name: n.name, host: n.host, robots: '' });
  const before = structuredClone(cf.sets);
  const lines = await applyRules(cf, 'z', list, 'show');
  assert.equal(cf.sent.length, 0);
  assert.deepEqual(cf.sets, before);
  assert.match(lines[0], /^would make .*_busy .*rules of others there: 1$/);
  assert.match(lines[1], /^would make .*_front .*no list yet/);
  assert.match(lines[4], /^NO ROOM/);
  delete cf.sets.http_ratelimit;
  await applyRules(cf, 'z', list, 'on');
  cf.sets.http_request_dynamic_redirect.rules[1].enabled = true; // the guard closed it: no difference for us
  cf.sets.http_request_transform.rules[0].enabled = false;
  cf.sent.length = 0;
  const again = await applyRules(cf, 'z', list, 'show');
  assert.equal(cf.sent.length, 0);
  assert.match(again[0], /^same/);
  assert.match(again[1], /^would renew .*differs in enabled$/);
  await assert.rejects(applyRules(cf, 'z', list, 'shwo'), /unknown mode/);
  assert.equal(cf.sent.length, 0);
});

test('rules: one that is refused does not stop the others, and then the front page stays with the program', async () => {
  const cf = cloud(), json = cf.json;
  cf.json = async (method, path, body) => { if (method === 'POST' && body.phase === 'http_request_transform') throw new Error('answered 403'); return json(method, path, body); };
  const lines = await applyRules(cf, 'z', setupRules({ name: n.name, host: n.host, robots: '' }), 'on');
  assert.deepEqual(lines.map((l) => l.split(' ')[0]), ['made', 'FAILED', 'made', 'made', 'made', 'made']);
  assert.equal(frontIsFile(lines), false);
  assert.equal(frontIsFile(['made        gotcha_test_front']), true);
});

test('rules: the only place for a rate limit is not taken from somebody else', async () => {
  const cf = cloud({ sets: { http_ratelimit: { id: 'rl', rules: [{ id: 'x', ref: 'foreign' }] } } });
  const list = setupRules({ name: n.name, host: n.host, robots: '' }).filter((r) => r.phase === 'http_ratelimit');
  assert.match((await applyRules(cf, 'z', list, 'on'))[0], /NO ROOM/);
});

test('rules: every one but the rate limit names our host, and the brake lets files and the front page through', () => {
  for (const { phase, rule } of setupRules({ name: n.name, host: n.host, robots: '' })) if (phase !== 'http_ratelimit') assert.ok(rule.expression.includes(`http.host eq "${n.host}"`), rule.ref);
  const { expression } = busyRule({ name: n.name, host: n.host }).rule;
  assert.match(expression, /and not \(\(http\.request\.uri\.path in \{"\/since" "\/"\} and http\.request\.uri\.query eq ""\) or .*path, "\/busy"/);
  assert.deepEqual(crawlersIn('User-agent: GPTBot\nuser-agent: Applebot-Extended\nUser-agent: *'), ['GPTBot']);
});

test('addresses: files are files, the program is the program', () => {
  for (const p of ['/7', '/7.md', '/7/1', '/busy', '/404', '/a/gotcha.css', '/on/python', '/llms.txt', '/index/2', '/how', '/.env', '/.well-known/x', '/wp-login.php']) assert.ok(isFile(p), p);
  for (const p of ['/', '/find/x', '/do/7', '/write', '/desk/a', '/since/', '/since/python', '/still/7', '/ask', '/mcp', '/cq', '/market', '/api/v1/texts']) assert.ok(!isFile(p), p);
  for (const p of ['/since', '/since.md']) assert.ok(isFile(p), p);
  for (const p of [...FAST, ...NO_CRAWLERS]) assert.ok(!isFile(p), p);
  assert.equal(new Set(FILES).size, FILES.length);
  assert.deepEqual(FILES.filter((f) => !f.endsWith('*')), ['/since'], 'without the star, the same address with ?x=1 is no file');
  assert.ok(!FILES.some((f) => f.startsWith('/.*') || f.startsWith('/*')), 'such a route takes every address away from the program');
});

test('no secret and no account number stands in the files of the brake', () => {
  for (const f of ['worker.mjs', 'by-login.mjs', 'rules.mjs', 'deploy.mjs', 'wrangler.jsonc']) assert.doesNotMatch(readFileSync(new URL(`../guard/${f}`, import.meta.url), 'utf8'), /\b[0-9a-f]{32}\b/);
  assert.equal(LIMITS.close, 30_000);
});
