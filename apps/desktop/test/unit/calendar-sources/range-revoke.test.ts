// Synthetic provider requests held across revocation. No account, loopback listener or network.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import { calendarConsent } from '../../../src/runtime/settings/calendar-consent.ts';
import { providerCall } from '../../../src/runtime/calendar/sources/consent.ts';
import { googleGeneration } from '../../../src/runtime/calendar/sources/repo.ts';
import { GOOGLE_PRESET } from '../../../src/runtime/calendar/sources/google.ts';
import { storeRefreshToken } from '../../../src/runtime/calendar/sources/oauth-account.ts';
import { mirrorId, WORKFORCE_CALENDAR } from '../../../src/runtime/calendar/sources/google-events.ts';
import { RANGE_CONSENT } from '../../../src/runtime/portability/machine-bound.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { event, meeting, setup, type WriterResponse } from './range-fixture.ts';

const settle = () => new Promise<void>((done) => setImmediate(done));
const primary = 'GET /calendar/v3/calendars/primary/events';
const mirror = '/calendar/v3/calendars/synthetic/events';
const calendars = 'GET /calendar/v3/users/me/calendarList';
const create = 'POST /calendar/v3/calendars';
const put = `PUT ${mirror}/${mirrorId('local-event')}`;
const refresh = 'POST /token';
const decisions = ['keep', 'revoke', 'reenable'] as const;

for (const decision of decisions) {
  test(`scheduled refresh checks the original decision after vault encryption, ${decision}`, async (t) => {
    const { sources, secrets, saved, pauseEncryption, held, human, calls, change, unchanged, of, time } = await setup(t, 'google', refresh);
    const tokens = sources.googleClient.tokens;
    const original = sources.repo.get('google')!;
    tokens.forget(original.generation!);
    const id = original.secretId!;
    const gate = pauseEncryption();
    held.resolve(Response.json({ access_token: 'renewed-access', refresh_token: 'rotated-refresh' }));
    const sync = human.sync('google');
    await gate.started;
    const before = secrets.list();
    if (decision !== 'keep') {
      change(false);
      tokens.hold(original.generation!, 'independent-access', time.now() + 3_600_000);
    }
    if (decision === 'reenable') change(true);
    const notifications = of('calendar.sources');
    gate.release();
    await sync;
    if (decision === 'keep') {
      assert.deepEqual(saved, [id, id]);
      assert.deepEqual(await secrets.holding('rotated-refresh'), [id]);
      assert.equal(await tokens.access('google', id, false, original.generation), 'renewed-access');
      assert.deepEqual(calls, [refresh, primary]);
      assert.equal(sources.repo.get('google')?.lastSyncAt, time.now());
    } else {
      assert.deepEqual(saved, [id]);
      assert.deepEqual(secrets.list(), before);
      assert.deepEqual(await secrets.holding('synthetic'), [id]);
      assert.equal(secrets.redact('rotated-refresh'), 'rotated-refresh');
      assert.equal(await tokens.access('google', id, false, original.generation), 'independent-access');
      assert.deepEqual(calls, [refresh]);
      assert.deepEqual(sources.repo.get('google'), original);
      assert.deepEqual(of('calendar.sources'), notifications);
      unchanged();
    }
  });
}

for (const account of ['google', 'another']) {
  test(`scheduled rotation cannot write after reconnect to ${account} during encryption with consent still on`, async (t) => {
    const { sources, secrets, saved, pauseEncryption, held, human, calls, settings, time, of } = await setup(t, 'google', refresh);
    const { repo, googleClient: { tokens } } = sources;
    const original = repo.get('google')!;
    const decision = settings.calendarRangeDecision();
    tokens.forget(original.generation!);
    const gate = pauseEncryption();
    held.resolve(Response.json({ access_token: 'stale-access', refresh_token: 'stale-rotation' }));
    const sync = human.sync('google');
    await gate.started;
    // Keep the old slot intact: neither updateOnly nor comparing ciphertext can detect this change.
    const generation = googleGeneration(HUMAN_ID, account)!;
    repo.setState('google', { ...repo.state('google'), account, generation }, time.now());
    if (account !== 'google') {
      const replacement = await secrets.save({ label: 'Replacement', kind: 'token', value: 'replacement-refresh' });
      repo.patch('google', { secretId: replacement.id });
    }
    const live = repo.get('google')!;
    assert.notEqual(live.generation, original.generation);
    tokens.hold(generation, 'replacement-access', time.now() + 3_600_000);
    const snapshot = () => [repo.get('google'), repo.state('google'), secrets.list(), [...saved], of('calendar.sources')];
    const before = snapshot();
    gate.release();
    await sync;
    assert.ok(decision && settings.calendarRangeDecision() === decision);
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(await secrets.holding('synthetic'), [original.secretId]);
    if (account !== 'google') assert.deepEqual(await secrets.holding('replacement-refresh'), [live.secretId]);
    assert.deepEqual(await secrets.holding('stale-rotation'), []);
    assert.equal(secrets.redact('stale-rotation'), 'stale-rotation');
    assert.equal(await tokens.access('google', live.secretId!, false, generation), 'replacement-access');
    assert.deepEqual(calls, [refresh]);
  });
}

test('a grouped save checks the initiating Google grant after encryption even with consent still on', async (t) => {
  const { sources, secrets, saved, pauseEncryption, settings, time } = await setup(t, 'google');
  const group = await secrets.saveGroup({ label: 'Synthetic group', fields: [{ field: 'refresh', kind: 'token', value: 'grouped-refresh' }] });
  // Grouped fields are never renewal slots. Exercise the same callback on the grouped save path.
  const source = sources.repo.get('google')!;
  const checkAccount = () => sources.googleClient.tokens.check(source.id, source.secretId!, source.generation);
  checkAccount();
  const decision = settings.calendarRangeDecision();
  const gate = pauseEncryption();
  const before = [secrets.list(), [...saved]];
  const save = providerCall(() => settings.calendarRangeDecision() === decision,
    () => storeRefreshToken(secrets, GOOGLE_PRESET, 'stale-grouped', group.fields[0].id, { checkAccount }));
  await gate.started;
  sources.repo.setState(source.id, { ...sources.repo.state(source.id), generation: googleGeneration(HUMAN_ID, 'google') }, time.now());
  gate.release();
  await assert.rejects(save, { code: 'conflict' });
  assert.deepEqual([secrets.list(), saved], before);
  assert.deepEqual(await secrets.holding('grouped-refresh'), [group.fields[0].id]);
  assert.deepEqual(await secrets.holding('stale-grouped'), []);
  assert.equal(secrets.redact('stale-grouped'), 'stale-grouped');
});

for (const entry of ['new', 'grouped']) {
  test(`re-enabling during vault encryption cannot authorize a ${entry} entry from the old decision`, async (t) => {
    const { secrets, saved, pauseEncryption, settings, change } = await setup(t, 'google');
    const group = entry === 'grouped' ? await secrets.saveGroup({
      label: 'Synthetic group', fields: [{ field: 'refresh', kind: 'token', value: 'grouped-refresh' }],
    }) : undefined;
    const decision = settings.calendarRangeDecision();
    const before = secrets.list();
    const notifications = saved.length;
    const gate = pauseEncryption();
    const save = providerCall(() => settings.calendarRangeDecision() === decision,
      () => storeRefreshToken(secrets, GOOGLE_PRESET, 'new-refresh', group?.fields[0].id));
    await gate.started;
    change(false);
    change(true);
    gate.release();
    await assert.rejects(save, { code: 'unavailable' });
    assert.deepEqual(secrets.list(), before);
    assert.equal(saved.length, notifications);
    assert.deepEqual(await secrets.holding('new-refresh'), []);
    assert.equal(secrets.redact('new-refresh'), 'new-refresh');
  });
}

async function writerSetup(t: TestContext, defer: string, respond: WriterResponse = () => undefined) {
  const w = await setup(t, 'google', defer, respond);
  if (defer !== calendars && defer !== create) w.sources.repo.patch('google', { writeCalendarId: 'synthetic' });
  w.sources.pcWriter.settle(w.sources.repo.get('google')!);
  assert.equal(w.sources.mirror.writer()?.id, 'google');
  return w;
}

test('an independent mirror save can rotate its token with range sync off', async (t) => {
  const { sources, secrets, pauseEncryption, held, human, calls, change, local } = await writerSetup(t, refresh);
  change(false);
  sources.googleClient.tokens.forget(sources.repo.get('google')!.generation!);
  const gate = pauseEncryption();
  held.resolve(Response.json({ access_token: 'mirror-access', refresh_token: 'mirror-refresh' }));
  local({ removed: 'independent' });
  human.saved();
  await gate.started;
  gate.release();
  await settle();
  assert.deepEqual(await secrets.holding('mirror-refresh'), [sources.repo.get('google')!.secretId]);
  assert.deepEqual(calls, [refresh, `DELETE ${mirror}/${mirrorId('independent')}`]);
});

for (const decision of decisions) {
  test(`scheduled Google reconciliation checks the original decision before mirror page two, ${decision}`, async (t) => {
    const { human, held, change, calls, sources, time } = await writerSetup(t, `GET ${mirror}`);
    const sync = human.sync('google');
    await settle();
    assert.deepEqual(calls, [primary, `GET ${mirror}`]);
    const committed = sources.repo.get('google')!;
    assert.equal(committed.lastSyncAt, time.now(), 'the primary read committed before reconciliation');
    time.advance(1_000);
    if (decision !== 'keep') change(false);
    if (decision === 'reenable') change(true);
    held.resolve(Response.json({ items: [], nextPageToken: 'next' }));
    await sync;
    assert.deepEqual(calls, decision === 'keep' ? [primary, `GET ${mirror}`, `GET ${mirror}`] : [primary, `GET ${mirror}`]);
    assert.deepEqual(sources.repo.get('google'), committed);
  });
}

for (const stage of ['lookup', 'create'] as const) {
  test(`a revoked mirror ${stage} cannot publish a calendar id after re-enable`, async (t) => {
    const { human, held, change, calls, sources, local, time } = await writerSetup(t, stage === 'lookup' ? calendars : create);
    if (stage === 'create') local({ removed: 'queued' }); // worker and reconciliation share this creation
    const sync = human.sync('google');
    await settle();
    const expected = stage === 'lookup' ? [primary, calendars] : [primary, calendars, create];
    assert.deepEqual(calls, expected);
    const key = sources.repo.mirrorKey(sources.repo.get('google')!)!;
    const claim = sources.repo.mirrorCreateAt(key);
    assert.equal(claim !== undefined, stage === 'create');
    const committed = sources.repo.get('google')!;
    time.advance(1_000);
    change(false);
    change(true);
    held.resolve(Response.json(stage === 'lookup' ? { items: [{ id: 'late', summary: WORKFORCE_CALENDAR }] } : { id: 'late' }));
    await sync;
    await settle();
    assert.deepEqual(sources.repo.get('google'), committed);
    assert.equal(sources.repo.mirrorCreateAt(key), claim);
    assert.deepEqual(calls, expected);
  });
}

for (const stage of ['lookup', 'refresh'] as const) {
  test(`an independent save waiting for a revoked scheduled ${stage} uses its own result`, async (t) => {
    const lookup = stage === 'lookup';
    const { human, held, change, calls, sources, local, saved, time } = await writerSetup(t, lookup ? calendars : refresh, (request) => {
      if (request === calendars) return Response.json({ items: [{ id: 'synthetic', summary: WORKFORCE_CALENDAR }] });
      if (request === `GET ${mirror}`) return Response.json({}, { status: 401 });
      if (request === refresh) return Response.json({ access_token: 'synthetic' });
    });
    const sync = human.sync('google');
    await settle();
    const before = lookup ? [primary, calendars] : [primary, `GET ${mirror}`, refresh];
    assert.deepEqual(calls, before);
    if (!lookup) sources.googleClient.tokens.forget(sources.repo.get('google')!.generation!);
    local({ removed: 'independent' });
    human.saved();
    await settle();
    assert.deepEqual(calls, before, 'the save waits for the shared request');
    const committed = sources.repo.get('google')!;
    time.advance(1_000);
    change(false);
    change(true);
    held.resolve(Response.json(lookup ? { items: [{ id: 'late', summary: WORKFORCE_CALENDAR }] }
      : { access_token: 'late', refresh_token: 'late' }));
    await sync;
    await settle();
    assert.equal(saved.length, 1, 'no late rotation in the synthetic vault');
    assert.equal(sources.repo.get('google')?.lastSyncAt, committed.lastSyncAt);
    assert.deepEqual(calls, [...before, lookup ? calendars : refresh, `DELETE ${mirror}/${mirrorId('independent')}`]);
  });
}

test('a late token failure from a scheduled local write cannot publish reconnect after re-enable', async (t) => {
  const remove = `DELETE ${mirror}/${mirrorId('removed')}`;
  const { human, held, change, calls, sources, local } = await writerSetup(t, refresh, (request) =>
    request === remove ? Response.json({}, { status: 401 }) : undefined);
  local({ removed: 'removed' });
  await human.sync('google');
  await settle();
  assert.deepEqual(calls.toSorted(), [primary, remove, `GET ${mirror}`, refresh].toSorted());
  change(false);
  change(true);
  held.resolve(Response.json({ error: 'invalid_grant' }, { status: 400 }));
  await settle();
  assert.equal(calls.length, 4);
  assert.equal(sources.repo.get('google')?.status, 'ok');
});

for (const decision of decisions) {
  test(`scheduled local changes retain their decision across a PUT and the queue, ${decision}`, async (t) => {
    const { human, held, change, calls, sources, local } = await writerSetup(t, put);
    // Outside the reconciliation window, so only the local change queue writes this event.
    const row: CalendarEvent = { ...meeting, id: 'local-event', ownerId: HUMAN_ID, kind: 'event', sourceId: 'local',
      createdBy: HUMAN_ID, setBy: 'person', state: 'planned', rev: 0, createdAt: 1, updatedAt: 1 };
    sources.rows.calendar.insert(row);
    local(row);
    local({ removed: 'queued' });
    await human.sync('google');
    assert.deepEqual(calls.toSorted(), [primary, put, `GET ${mirror}`].toSorted());
    const before = calls.length;
    if (decision !== 'keep') change(false);
    if (decision === 'reenable') change(true);
    local({ removed: 'independent' });
    human.saved(); // a person's independent save shares the worker
    held.resolve(Response.json({}, { status: 404 }));
    await settle();
    const followUp = decision === 'keep' ? [`POST ${mirror}`, `DELETE ${mirror}/${mirrorId('queued')}`] : [];
    assert.deepEqual(calls.slice(before), [...followUp, `DELETE ${mirror}/${mirrorId('independent')}`]);
  });
}

test('a different verified company in the same folder needs its own owner decision', async (t) => {
  const { keys, db, pc, time, settings, human, change, calls } = await setup(t, 'google');
  const kv = new KvRepo(db);
  const old = keys.grant()!;
  const proof = kv.get(...RANGE_CONSENT);
  assert.equal(settings.calendarRangeEnabled(), true);
  await keys.make();
  assert.notEqual(keys.pub(), old.pub);
  assert.equal(kv.has(...RANGE_CONSENT), false);
  assert.equal(settings.calendarRangeEnabled(), false);
  assert.equal(human.view({}, null, true), false);
  await assert.rejects(human.put(HUMAN_ID, meeting), { code: 'unavailable' });
  kv.set(...RANGE_CONSENT, proof, time.now());
  const reopened = calendarConsent(db, pc, time, 'synthetic');
  const off = reopened.bind(keys, () => {});
  assert.equal(reopened.enabled(), false, 'the previous signature cannot authorize this company');
  off();
  await keys.take(old, true);
  assert.equal(settings.calendarRangeEnabled(), false, 'switching back cannot revive a decision');
  assert.deepEqual(calls, []);
  change(true);
  assert.equal(settings.calendarRangeEnabled(), true);
  kv.delete(...RANGE_CONSENT);
  assert.equal(human.view({}, null, true), false, 'checks the live proof without a settings event');
  await assert.rejects(human.remove('synthetic'), { code: 'unavailable' });
});

for (const kind of ['google', 'microsoft'] as const) {
  for (const reenable of [false, true]) {
    test(`${kind} stops before page two after revocation, re-enable ${reenable}`, async (t) => {
      const { human, held, calls, change, unchanged } = await setup(t, kind);
      const read = human.sync(kind);
      await settle();
      assert.equal(calls.length, 1);
      change(false);
      if (reenable) change(true);
      held.resolve(Response.json(kind === 'google' ? { items: [], nextPageToken: 'second' }
        : { value: [event], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendarView?second' }));
      await read;
      assert.equal(calls.length, 1);
      unchanged();
    });
  }
}

for (const defer of [1, 2]) {
  test(`Outlook direct write revoked during ${defer === 1 ? 'POST' : 'GET'} never resumes or publishes`, async (t) => {
    const { human, held, calls, change, unchanged } = await setup(t, 'microsoft', defer);
    const write = human.put(HUMAN_ID, meeting, { sourceId: 'microsoft' });
    await settle();
    const expected = ['POST /v1.0/me/events', 'GET /v1.0/me/events/synthetic'].slice(0, defer);
    assert.deepEqual(calls, expected);
    change(false);
    change(true);
    held.resolve(Response.json(event));
    await assert.rejects(write, { code: 'unavailable' });
    assert.deepEqual(calls, expected);
    unchanged();
  });
}

test('a company transition during the final page prevents rows and status from landing', async (t) => {
  const { human, held, calls, keys, unchanged } = await setup(t, 'microsoft');
  const read = human.sync('microsoft');
  await settle();
  assert.equal(calls.length, 1);
  await keys.make();
  held.resolve(Response.json({ value: [event] }));
  await read;
  unchanged();
});

for (const action of ['reply', 'remove'] as const) {
  test(`an Outlook ${action} cannot fetch again or replace the local row after re-enable`, async (t) => {
    const { human, held, calls, change, sources } = await setup(t, 'microsoft');
    const source = sources.repo.get('microsoft')!;
    sources.rows.change(source, [{ ...meeting, externalId: event.id }], []);
    const before = sources.rows.calendar.bySource(source.id)[0];
    const write = action === 'reply' ? human.reply(before.id, 'accepted') : human.remove(before.id);
    await settle();
    assert.deepEqual(calls, [action === 'reply' ? 'POST /v1.0/me/events/synthetic/accept' : 'DELETE /v1.0/me/events/synthetic']);
    change(false);
    change(true);
    held.resolve(new Response(null, { status: 204 }));
    await assert.rejects(write, { code: 'unavailable' });
    assert.equal(calls.length, 1);
    assert.deepEqual(sources.rows.calendar.bySource(source.id), [before]);
  });
}

test('a late final Google page cannot publish a cursor or rows under a new decision', async (t) => {
  const { human, held, calls, change, unchanged, time, db } = await setup(t, 'google');
  const kv = new KvRepo(db);
  const proof = kv.get(...RANGE_CONSENT);
  const read = human.sync('google');
  await settle();
  assert.equal(calls.length, 1);
  change(false);
  change(true);
  assert.notEqual(kv.get(...RANGE_CONSENT), proof);
  const item = { id: 'synthetic', start: { dateTime: new Date(time.now()).toISOString() }, end: { dateTime: new Date(time.now() + 60_000).toISOString() } };
  held.resolve(Response.json({ items: [item], nextSyncToken: 'stale' }));
  await read;
  unchanged();
});
