import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CalendarSourcesImpl } from '../../../src/runtime/calendar/sources/index.ts';
import { SCOPE_READ } from '../../../src/runtime/calendar/sources/google.ts';
import { tick } from './fixture.ts';
import { FakeGoogle } from './google-fake.ts';
import { setup, timed } from './google-world.ts';

const event = (id: string) => timed(id, '2026-10-28', '10:00', '11:00');
const hour = 3_600_000;

/** Freeze the next matching fake response after the fake took its snapshot. */
async function fixture() {
  const google = new FakeGoogle();
  google.grantedScope = `${SCOPE_READ} openid`;
  google.put(event('original'));
  const fetch = google.fetch;
  let pause: { match: string; reached(): void; wait: Promise<void> } | undefined;
  function defer(match = '/primary/events') {
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    pause = { match, reached: reached.resolve, wait: release.promise };
    return { reached: reached.promise, release: release.resolve };
  }
  google.fetch = async (url, init) => {
    const response = await fetch(url, init);
    if (pause && url.includes(pause.match)) {
      const gate = pause;
      pause = undefined;
      gate.reached();
      await gate.wait;
    }
    return response;
  };
  const { w, connect } = await setup({ google });
  const { source: { id } } = await connect();
  const repo = w.sources.repo;
  const snapshot = () => ({ source: repo.get(id), state: repo.state(id), rows: w.eventRows(id) });
  const restart = () => new CalendarSourcesImpl(w.s, { fetch: google.fetch, timers: w.timers, loopback: w.loopback.factory, env: {} });
  async function finishStale(gate: ReturnType<typeof defer>, run: Promise<unknown>) {
    const before = snapshot();
    w.events.length = 0;
    w.clock.advance(60_000);
    gate.release();
    await run;
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(w.events.filter(({ event }) => event.startsWith('calendar.')), []);
  }
  return { google, w, connect, id, repo, defer, restart, finishStale };
}

for (const same of [true, false]) {
  test(`deferred ${same ? 'incremental' : 'full'} read cannot publish after consent to ${same ? 'the same' : 'another'} account`, async () => {
    const { google, w, connect, id, repo, defer, finishStale } = await fixture();
    const first = repo.state(id);
    assert.ok(first.generation);
    google.cancel('original');
    google.put(event('late'));
    w.clock.advance(same ? 60_000 : 9 * 24 * hour);
    const old = defer();
    const run = w.sources.human.sync(id);
    await old.reached;
    assert.equal(google.calls.at(-1)!.url.includes('syncToken='), same);
    if (!same) google.sub = 'other-account';
    google.primary.clear();
    google.put(event('current'));
    w.clock.advance(24 * hour);
    const fresh = defer();
    const connecting = connect();
    await fresh.reached;
    assert.equal(repo.state(id).account, google.sub);
    assert.ok(repo.state(id).generation);
    assert.notEqual(repo.state(id).generation, first.generation);
    assert.deepEqual([w.eventRows(id), repo.get(id)?.syncToken, repo.state(id).horizon, repo.get(id)?.lastSyncAt], [[], undefined, undefined, undefined]);
    fresh.release();
    assert.equal((await connecting).source.status, 'ok');
    assert.deepEqual(w.eventRows(id).map((row) => row.external_id), ['current']);
    await finishStale(old, run);
  });
}

test('the verified account must still match at publication even when the generation field is untouched', async () => {
  const { w, google, id, repo, defer, finishStale } = await fixture();
  google.put(event('late'));
  w.clock.advance(60_000);
  const old = defer();
  const run = w.sources.human.sync(id);
  await old.reached;
  repo.setState(id, { ...repo.state(id), account: 'different' }, w.clock.now());
  await finishStale(old, run);
});

test('a superseded consent exchange cannot replace the later grant or its vault slot', async () => {
  const { w, google, id, connect, repo, defer, finishStale } = await fixture();
  const old = defer('/token');
  const first = connect();
  await old.reached;
  google.sub = 'new-account';
  await connect();
  assert.equal(repo.state(id).account, google.sub);
  await finishStale(old, first.then(tick));
  assert.equal(w.secretRows().filter((row) => row.label === 'Google Calendar sign-in').length, 1);
});

test('ordinary renewal keeps the grant and listeners see the entire committed read', async () => {
  const { w, google, id, repo, defer } = await fixture();
  const { generation, horizon } = repo.state(id);
  google.put(event('renewed'));
  w.clock.advance(9 * 24 * hour);
  const gate = defer('/token');
  const run = w.sources.human.sync(id);
  await gate.reached;
  assert.equal(google.tokenForms.at(-1)?.get('grant_type'), 'refresh_token');
  const seen: unknown[] = [];
  w.bus.on('calendar.upserted', () => seen.push([w.db.raw.isTransaction, repo.get(id)?.syncToken, repo.state(id).horizon, repo.get(id)?.lastSyncAt]));
  gate.release();
  await run;
  assert.equal(repo.state(id).generation, generation);
  assert.notEqual(repo.state(id).horizon, horizon);
  assert.deepEqual(seen, [[false, 'st-2', repo.state(id).horizon, w.clock.now()]]);
});

for (const failure of [false, true]) {
  test(`a late ${failure ? 'invalid_grant' : 'renewed bearer'} cannot replace the reconnected grant`, async () => {
    const { w, google, id, connect, defer, finishStale } = await fixture();
    w.clock.advance(2 * hour);
    if (failure) google.refreshError = 'invalid_grant';
    const old = defer('/token');
    const run = w.sources.human.sync(id);
    await old.reached;
    google.refreshError = undefined;
    await connect();
    const bearer = google.calls.at(-1)!.headers.authorization;
    await finishStale(old, run);
    const calls = google.calls.length;
    await w.sources.human.sync(id);
    assert.deepEqual(google.calls.slice(calls).map((call) => call.headers.authorization), [bearer]);
  });
}

for (const remove of [false, true]) {
  test(`${remove ? 'disconnect before remote revoke' : 'invalid_grant'} invalidates even across restart with a pending read`, async () => {
    const { w, google, id, repo, defer, restart, finishStale } = await fixture();
    w.clock.advance(60_000);
    google.put(event('late'));
    const old = defer();
    const run = w.sources.human.sync(id);
    await old.reached;
    const revoke = remove ? defer('/revoke') : undefined;
    google.refreshError = 'invalid_grant';
    const removal = remove ? w.sources.remove(id, 'human') : undefined;
    if (revoke) await revoke.reached;
    else await restart().human.sync(id);
    assert.equal(repo.get(id)?.status, 'reconnect');
    assert.deepEqual([repo.state(id).generation, repo.state(id).horizon, repo.get(id)?.syncToken, repo.get(id)?.lastSyncAt], Array(4).fill(undefined));
    const calls = google.calls.length;
    await restart().human.sync(id);
    assert.equal(google.calls.length, calls);
    await finishStale(old, run);
    revoke?.release();
    await removal;
    if (remove) assert.equal(repo.get(id), undefined);
  });
}

test('a late revoke response cannot remove a new connection', async () => {
  const { w, id, connect, defer, finishStale } = await fixture();
  const old = defer('/revoke');
  const removal = w.sources.remove(id, 'human');
  await old.reached;
  assert.equal((await connect()).source.status, 'ok');
  await finishStale(old, removal);
});

test('legacy or mismatched connection state cannot borrow the held bearer', async () => {
  const { w, google, id, repo } = await fixture();
  const state = repo.state(id);
  const calls = google.calls.length;
  for (const patch of [{ account: undefined }, { account: 'different' }, { generation: undefined }]) {
    repo.setState(id, { ...state, ...patch }, w.clock.now());
    repo.patch(id, { status: 'ok' });
    await w.sources.human.sync(id);
    assert.equal(repo.get(id)?.status, 'reconnect');
    assert.equal(google.calls.length, calls);
  }
});

test('a failed freshness update rolls back rows, cursor and horizon without row notifications', async () => {
  const { w, google, id, repo } = await fixture();
  const before = [w.eventRows(id), repo.state(id), repo.get(id)?.syncToken, repo.get(id)?.lastSyncAt];
  w.db.exec("CREATE TEMP TRIGGER fail_sync BEFORE UPDATE OF last_sync_at ON calendar_sources BEGIN SELECT RAISE(ABORT, 'fixture'); END");
  google.put(event('discard'));
  w.clock.advance(9 * 24 * hour);
  w.events.length = 0;
  await w.sources.human.sync(id);
  assert.equal(repo.get(id)?.status, 'error');
  assert.deepEqual([w.eventRows(id), repo.state(id), repo.get(id)?.syncToken, repo.get(id)?.lastSyncAt], before);
  assert.deepEqual([w.of('calendar.upserted'), w.of('calendar.removed')], [[], []]);
});
