import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { LoopbackHandler } from '../../../src/runtime/apps/oauth/loopback.ts';
import { Bus } from '../../../src/runtime/bus.ts';
import { CalendarSourcesImpl, type SourcesDeps } from '../../../src/runtime/calendar/sources/index.ts';
import { SCOPE_READ } from '../../../src/runtime/calendar/sources/google.ts';
import type { FetchFn } from '../../../src/runtime/calendar/sources/http.ts';
import { onUnitChange } from '../../../src/runtime/calendar/writer-record.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { FakeTimers } from '../apps/oauth-fixture.ts';
import { ManualClock } from '../fakes.ts';

function gate() {
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  return { entered: entered.promise, resume: resume.resolve, pause: () => { entered.resolve(); return resume.promise; } };
}

// In-memory SQLite and the real vault, with an invented account and no network or system keychain.
async function fixture(t: TestContext, elapsed = 7_200_000, decision?: symbol) {
  const db = new Db(':memory:');
  t.after(() => db.close());
  migrate(db);
  const bus = new Bus();
  const clock = new ManualClock();
  const fake = {
    read: async () => Response.json({ nextSyncToken: 'cursor', items: [{ id: 'example', start: { date: '2026-10-19' }, end: { date: '2026-10-20' } }] }),
    refresh: async () => Response.json({ access_token: 'renewed', refresh_token: 'rotated' }),
    revoke: async () => Response.json({}),
    encrypt: async (value: string) => Buffer.from(value),
    decrypt: async (value: Uint8Array) => Buffer.from(value).toString(),
  };
  const secrets = new SecretVault({ db, clock, host: fake });
  const settings = { calendarRangeDecision: () => decision, get: () => ({ profile: { timezone: 'UTC' } }) } as unknown as SourcesDeps['settings'];
  let callback: LoopbackHandler;
  const calls: string[] = [];
  const fetch: FetchFn = async (url, init) => {
    const form = new URLSearchParams(init.body);
    if (url.endsWith('/revoke')) { calls.push('revoke'); return fake.revoke(); }
    if (form.get('grant_type') === 'authorization_code') {
      const claims = Buffer.from(JSON.stringify({ iss: 'accounts.google.com', aud: 'fixture', sub: 'invented' })).toString('base64url');
      return Response.json({ access_token: 'first', refresh_token: 'initial', scope: SCOPE_READ, id_token: `a.${claims}.b` });
    }
    if (url.endsWith('/token')) { calls.push(form.get('refresh_token')!); return fake.refresh(); }
    calls.push('read');
    return fake.read();
  };
  const restart = () => new CalendarSourcesImpl({ db, bus, clock, secrets, settings }, {
    fetch, timers: new FakeTimers(), env: { WORKFORCE_OAUTH_BUILT_IN: 'off' },
    loopback: (handler) => { callback = handler; return { listen: async () => 51234, close() {} }; },
  });
  const sources = restart();
  if (decision) { sources.start(); t.after(() => sources.stop()); }
  const connect = async () => {
    const { authUrl } = await sources.connectGoogle('fixture');
    const state = new URL(authUrl).searchParams.get('state');
    callback({ method: 'GET', headers: { host: '127.0.0.1:51234' }, url: `/?code=invented&state=${state}` }, { writeHead() {}, end() {} });
    await setImmediate();
    assert.equal(sources.google().error, undefined);
    assert.equal(sources.list('human')[0]?.status, 'ok');
  };
  await connect();
  const { repo } = sources;
  const [original] = repo.list();
  assert.ok(original.generation && original.secretId && original.syncToken && original.lastSyncAt && repo.state(original.id).horizon);
  const id = original.id;
  assert.equal(sources.rows.calendar.bySource(id).length, 1);
  const snapshot = () => [repo.get(id), repo.state(id), sources.rows.calendar.bySource(id), secrets.list().map((entry) => entry.id)];
  const lost = () => {
    const next = restart().repo;
    assert.equal(next.get(id)?.status, 'reconnect');
    assert.deepEqual([next.state(id).generation, next.state(id).horizon, next.get(id)?.syncToken, next.get(id)?.lastSyncAt], Array(4).fill(undefined));
  };
  calls.length = 0;
  clock.advance(elapsed);
  return { db, bus, clock, sources, repo, connect, restart, original, id, secrets, fake, calls, snapshot, lost };
}

for (const failure of ['ABORT', 'IGNORE']) {
  test(`removal fails if local invalidation did not persist (${failure})`, async (t) => {
    const { db, sources, id, calls, snapshot } = await fixture(t);
    const before = snapshot();
    db.exec(`CREATE TEMP TRIGGER fail_loss BEFORE UPDATE ON kv WHEN OLD.ns='calendar-sources'
      BEGIN SELECT RAISE(${failure === 'ABORT' ? "ABORT, 'fixture'" : 'IGNORE'}); END`);
    await assert.rejects(sources.remove(id, 'human'));
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(calls, []);
  });
}

test('unreadable connection state cannot authorize revocation or deletion', async (t) => {
  const { db, sources, id, snapshot, calls } = await fixture(t);
  db.run("UPDATE kv SET value = '{' WHERE ns = 'calendar-sources' AND key = ?", [id]);
  const before = snapshot();
  await assert.rejects(sources.remove(id, 'human'));
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(calls, []);
});

test('removal rejects if the original generation is active again when revoke returns', async (t) => {
  const { sources, id, repo, clock, fake, original, snapshot } = await fixture(t);
  const state = repo.state(id);
  const before = snapshot();
  fake.revoke = async () => {
    repo.setState(id, state, clock.now());
    repo.patch(id, { status: 'ok', error: null, syncToken: original.syncToken, lastSyncAt: original.lastSyncAt });
    return Response.json({});
  };
  await assert.rejects(sources.remove(id, 'human'), { code: 'unavailable' });
  assert.deepEqual(snapshot(), before);
});

for (const phase of ['decrypt', 'revoke']) {
  test(`same-account reconnect during ${phase} keeps the replacement grant, slot and rows`, async (t) => {
    const { sources, connect, original, id, repo, snapshot, fake, lost, calls } = await fixture(t);
    const wait = gate();
    if (phase === 'decrypt') fake.decrypt = async (value) => { await wait.pause(); return Buffer.from(value).toString(); };
    else fake.revoke = async () => { await wait.pause(); return Response.json({}); };
    const removing = sources.remove(id, 'human');
    await wait.entered;
    lost();
    await connect();
    assert.notEqual(repo.get(id)?.generation, original.generation);
    assert.notEqual(repo.get(id)?.secretId, original.secretId);
    const replacement = snapshot();
    wait.resume();
    await removing;
    assert.equal(calls.includes('revoke'), phase === 'revoke');
    assert.deepEqual(snapshot(), replacement);
  });
}

test('remote failure still permits local removal and row listeners see the committed deletion', async (t) => {
  const { db, bus, sources, id, snapshot, fake } = await fixture(t);
  fake.revoke = async () => Response.json({}, { status: 503 });
  const seen: unknown[] = [];
  bus.on('calendar.removed', () => seen.push([db.raw.isTransaction, sources.repo.get(id)]));
  await sources.remove(id, 'human');
  assert.deepEqual(seen, [[false, undefined]]);
  assert.deepEqual(snapshot(), [undefined, {}, [], []]);
});

test('writer withdrawal and removal notify only after commit, including a retry after a failed commit', async (t) => {
  const { db, bus, sources, id, original, secrets, snapshot, lost } = await fixture(t);
  const pc = { key: 'fixture-pc', name: 'Desk', kind: 'pc', user: 1 };
  sources.s.numbers = { self: () => ({ device: 1, user: 1 }), device: () => pc, devices: () => [pc] } as unknown as SourcesDeps['numbers'];
  const { pcWriter } = sources;
  pcWriter.settle(original);
  const [key] = pcWriter.record.keys();
  const before = pcWriter.record.get(key);
  assert.ok(before?.proposal);
  const seen: unknown[] = [];
  t.after(onUnitChange(db, () => { throw new Error('fixture listener'); }));
  t.after(onUnitChange(db, (unit) => seen.push(['writer', unit, db.raw.isTransaction, sources.repo.get(id), !!pcWriter.record.get(unit)?.removed])));
  bus.onAny((event) => seen.push([event, db.raw.isTransaction, sources.repo.get(id)]));
  secrets.observe(() => seen.push(['vault', db.raw.isTransaction, sources.repo.get(id)]));
  // Let withdrawal and DELETE both finish, then fail SQLite's COMMIT.
  db.exec('CREATE TABLE fixture_ref (source TEXT REFERENCES calendar_sources(id) DEFERRABLE INITIALLY DEFERRED)');
  db.run('INSERT INTO fixture_ref VALUES (?)', [id]);
  await assert.rejects(sources.remove(id, 'human'), /FOREIGN KEY/);
  lost(); // grant invalidation precedes the best-effort revoke and stays committed
  assert.deepEqual(pcWriter.record.get(key), before);
  assert.equal(sources.rows.calendar.bySource(id).length, 1);
  assert.equal(secrets.list()[0]?.id, original.secretId);
  assert.deepEqual(seen, []);

  db.exec('DROP TABLE fixture_ref');
  await sources.remove(id, 'human');
  assert.deepEqual(snapshot(), [undefined, {}, [], []]);
  assert.deepEqual(seen, [
    ['writer', key, false, undefined, true], ['calendar.removed', false, undefined],
    ['vault', false, undefined], ['calendar.sources', false, undefined],
  ]);
});

for (const timing of ['before access', 'while awaiting access']) {
  test(`cached bearer cannot be sent if its vault slot disappears ${timing}`, async (t) => {
    const { sources, original, secrets, calls, lost } = await fixture(t, 60_000);
    const api = sources.googleClient.api(original);
    if (timing === 'before access') secrets.remove(original.secretId!);
    const pending = api.listCalendars();
    if (timing === 'while awaiting access') secrets.remove(original.secretId!);
    await assert.rejects(pending, { name: 'ReconnectNeeded' });
    assert.deepEqual(calls, []);
    assert.deepEqual(secrets.list(), []);
    lost();
  });
}

for (const phase of ['initial decrypt', 'response', 'response without rotation', 'slot recheck', 'slot recheck without rotation', 'encryption']) {
  test(`slot deleted during refresh ${phase} stays deleted and forces reconnect`, async (t) => {
    const { sources, original, id, secrets, fake, calls, lost } = await fixture(t);
    const wait = gate();
    if (phase === 'encryption') fake.encrypt = async (value) => { await wait.pause(); return Buffer.from(value); };
    else if (phase === 'initial decrypt') fake.decrypt = async (value) => { await wait.pause(); return Buffer.from(value).toString(); };
    else if (phase.startsWith('slot recheck')) {
      fake.refresh = async () => {
        fake.decrypt = async (value) => { await wait.pause(); return Buffer.from(value).toString(); };
        return Response.json({ access_token: 'late', refresh_token: phase === 'slot recheck' ? 'later' : undefined });
      };
    } else fake.refresh = async () => { await wait.pause(); return Response.json({ access_token: 'late', refresh_token: phase === 'response' ? 'late' : undefined }); };
    const pending = sources.human.sync(id);
    await wait.entered;
    secrets.remove(original.secretId!);
    wait.resume();
    await pending;
    assert.deepEqual(secrets.list(), []);
    assert.deepEqual(calls, phase === 'initial decrypt' ? [] : ['initial']);
    lost();
  });
}

for (const operation of ['rotation', 'sign-in']) {
  test(`a same-account reconnect supersedes a pending ${operation} during encryption with range consent on`, async (t) => {
    const decision = Symbol();
    const { sources, secrets, fake, original, id, connect, snapshot, repo, bus } = await fixture(t, 7_200_000, decision);
    const wait = gate();
    const encrypt = fake.encrypt;
    fake.encrypt = async (value) => { fake.encrypt = encrypt; await wait.pause(); return encrypt(value); };
    const pending = operation === 'rotation' ? sources.human.sync(id) : connect();
    await wait.entered;
    await connect();
    const live = repo.get(id)!;
    assert.notEqual(live.generation, original.generation);
    assert.notEqual(live.secretId, original.secretId);
    const replacement = snapshot();
    const writes: string[] = [];
    secrets.observe((id) => writes.push(id));
    bus.on('calendar.sources', () => writes.push('sources'));
    wait.resume();
    await pending;
    await setImmediate(); // completion of the sign-in callback runs independently of the browser
    assert.equal(sources.s.settings.calendarRangeDecision?.(), decision);
    assert.deepEqual(writes, []);
    assert.deepEqual(snapshot(), replacement);
    assert.deepEqual(await secrets.holding('initial'), [live.secretId]);
    assert.deepEqual(await secrets.holding('rotated'), []);
  });
}

test('a same-account reconnect during the final no-rotation decrypt keeps the new grant', async (t) => {
  const { sources, id, original, repo, fake, calls, connect, snapshot } = await fixture(t);
  const wait = gate();
  fake.refresh = async () => {
    fake.decrypt = async (value) => { await wait.pause(); return Buffer.from(value).toString(); };
    return Response.json({ access_token: 'late' });
  };
  const pending = sources.human.sync(id);
  await wait.entered;
  await connect();
  assert.notEqual(repo.get(id)?.generation, original.generation);
  assert.notEqual(repo.get(id)?.secretId, original.secretId);
  const replacement = snapshot();
  wait.resume();
  await pending;
  assert.deepEqual(snapshot(), replacement);
  assert.deepEqual(calls, ['initial', 'read']);
});

test('a cached request can retry a 401 without rotation and reuse the renewed bearer', async (t) => {
  const { sources, original, fake, calls, secrets, repo } = await fixture(t, 60_000);
  const read = fake.read;
  fake.read = async () => { fake.read = read; return Response.json({}, { status: 401 }); };
  fake.refresh = async () => Response.json({ access_token: 'renewed' });
  const api = sources.googleClient.api(original);
  await api.listCalendars();
  await api.listCalendars();
  assert.deepEqual(calls, ['read', 'initial', 'read', 'read']);
  assert.equal(repo.get(original.id)?.generation, original.generation);
  assert.deepEqual(secrets.list().map((entry) => entry.id), [original.secretId]);
});

test('an unreadable vault stops renewal without treating a local failure as revocation', async (t) => {
  const { sources, id, original, fake, calls, repo } = await fixture(t);
  fake.decrypt = async () => { throw new Error('fixture'); };
  await sources.human.sync(id);
  assert.deepEqual(calls, []);
  assert.equal(repo.get(id)?.status, 'error');
  assert.equal(repo.get(id)?.generation, original.generation);
  assert.equal(repo.get(id)?.lastSyncAt, original.lastSyncAt);
});

test('a late invalid_grant cannot invalidate the reconnected account', async (t) => {
  const { sources, id, fake, connect, snapshot } = await fixture(t);
  const wait = gate();
  fake.refresh = async () => { await wait.pause(); return Response.json({ error: 'invalid_grant' }, { status: 400 }); };
  const pending = sources.human.sync(id);
  await wait.entered;
  await connect();
  const replacement = snapshot();
  wait.resume();
  await pending;
  assert.deepEqual(snapshot(), replacement);
});

test('rotation keeps the generation and slot, and a restarted provider uses the rotated value', async (t) => {
  const { sources, original, id, restart, calls, clock } = await fixture(t);
  await sources.human.sync(id);
  const next = restart();
  assert.equal(next.repo.get(id)?.generation, original.generation);
  assert.equal(next.repo.get(id)?.secretId, original.secretId);
  assert.equal(await next.refreshForWrite(id), false, 'agent preflight cannot use Google');
  clock.advance(60_000);
  await next.human.sync(id);
  assert.deepEqual(calls, ['initial', 'read', 'rotated', 'read']);
});

test('slot loss during a cached read rolls back publication and clears freshness', async (t) => {
  const { sources, original, id, secrets, fake, bus, lost, calls } = await fixture(t, 60_000);
  const before = sources.rows.calendar.bySource(id);
  const removed: string[] = [];
  bus.on('calendar.removed', (row) => removed.push(row.id));
  fake.read = async () => {
    secrets.remove(original.secretId!);
    return Response.json({ nextSyncToken: 'stale', items: [{ id: 'example', status: 'cancelled' }] });
  };
  await sources.human.sync(id);
  assert.deepEqual(calls, ['read']);
  assert.deepEqual(sources.rows.calendar.bySource(id), before);
  assert.deepEqual(removed, []);
  lost();
});

for (const change of ['account', 'generation']) {
  test(`an in-flight read cannot publish after a change of ${change}`, async (t) => {
    const { sources, id, repo, bus, connect, snapshot, fake } = await fixture(t);
    const wait = gate();
    const read = fake.read;
    fake.read = async () => {
      await wait.pause();
      return Response.json({ nextSyncToken: 'stale', items: [{ id: 'example', status: 'cancelled' }] });
    };
    const pending = sources.human.sync(id);
    await wait.entered;
    fake.read = read;
    if (change === 'generation') await connect();
    else repo.setState(id, { ...repo.state(id), account: 'different' }, sources.s.clock.now());
    const before = snapshot();
    const seen: string[] = [];
    bus.onAny((event) => seen.push(event));
    wait.resume();
    await pending;
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(seen, []);
  });
}

test('a failed freshness write rolls back the full read including rows, cursor and horizon', async (t) => {
  const { db, bus, clock, sources, id, repo, original, snapshot, fake } = await fixture(t);
  clock.advance(9 * 86_400_000);
  const [, state, rows] = snapshot();
  const removed: string[] = [];
  bus.on('calendar.removed', (row) => removed.push(row.id));
  db.exec("CREATE TEMP TRIGGER fail_sync BEFORE UPDATE OF last_sync_at ON calendar_sources BEGIN SELECT RAISE(ABORT, 'fixture'); END");
  fake.read = async () => Response.json({ nextSyncToken: 'discard', items: [] });
  await sources.human.sync(id);
  const live = repo.get(id);
  assert.deepEqual([live?.status, live?.lastSyncAt, live?.syncToken], ['error', original.lastSyncAt, original.syncToken]);
  assert.deepEqual([repo.state(id), sources.rows.calendar.bySource(id), removed], [state, rows, []]);
});

test('shared invalid_grant invalidates once before notifying, including for direct API callers', async (t) => {
  const { sources, original, id, bus, db, restart, fake, calls, lost } = await fixture(t);
  fake.refresh = async () => Response.json({ error: 'invalid_grant' }, { status: 400 });
  const seen: unknown[] = [];
  bus.on('calendar.sources', () => seen.push([db.raw.isTransaction, sources.repo.state(id).generation]));
  const api = sources.googleClient.api(original);
  await Promise.all([assert.rejects(api.listEvents('primary', {})), assert.rejects(api.listCalendars())]);
  lost();
  assert.deepEqual(seen, [[false, undefined]]);
  await restart().human.sync(id);
  assert.deepEqual(calls, ['initial']);
});
