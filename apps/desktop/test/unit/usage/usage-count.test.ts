// 25.11.2026: the anonymous usage count (runtime/usage) – README › What Autark counts, stated as assertions: at most one
// count per UTC hour, none without use, one switch (settings.usage.count, 10.12.2026: false stops the count; AUTARK_NO_COUNT wins), `dev` and `d<k>` (days used of
// the last 7, 08.12.2026) only on the first count of a UTC day, the list of days kept only on the PC, a request
// that carries only the allowed fields and no identifier, nothing from a build that is not packaged, a lost count is not
// retried, and two companies of one PC are one device.
// Owns: these assertions. Never: contacts Google (fetch is a fake; the shipped receiver.json names the real project).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bus } from '../../../src/runtime/bus.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { UsageCount, USAGE_FILE } from '../../../src/runtime/usage/service.ts';
import * as signal from '../../../src/runtime/usage/signal.ts';
import type { Settings } from '../../../src/shared/model/system.ts';

const RESOURCES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../resources');
const T0 = Date.UTC(2026, 10, 25, 15, 20); // 25.11.2026 15:20 UTC
delete process.env.AUTARK_NO_COUNT; // a PC that has it set still tests the count

interface Call { url: URL; init: RequestInit | undefined; body: { writes: Array<{ transform: { document: string; fieldTransforms: Array<{ fieldPath: string; increment: { integerValue: string } }> } }> } }

const { commitBody, documentId, firstOfDay, hourKey, platformOf } = signal;

function rig(options: { packaged?: boolean; on?: boolean; status?: number; folder?: string } = {}) {
  const folder = options.folder ?? mkdtempSync(path.join(tmpdir(), 'usage-count-'));
  const bus = new Bus();
  let now = T0;
  let usage: Settings['usage'] = options.on === false ? { count: false } : undefined;
  const calls: Call[] = [];
  const fake: typeof fetch = async (url, init) => {
    calls.push({ url: new URL(String(url)), init, body: JSON.parse(String(init?.body)) });
    return new Response('{}', { status: options.status ?? 200 });
  };
  const services = {
    bus, clock: { now: () => now },
    settings: { get: () => ({ usage }) as Settings },
    paths: { data: folder, resources: RESOURCES },
    host: { app: { packaged: options.packaged ?? true, companies: { first: folder, dir: folder } } },
  } as unknown as RuntimeServices;
  const count = new UsageCount({ services: () => services, run: fake, platform: 'win32' });
  const stop = count.start();
  return {
    count, calls, folder, bus, stop,
    at: (time: number) => { now = time; },
    setSwitch: (on: boolean) => { usage = { count: on }; bus.emit('settings.updated', { usage } as Settings); },
    file: () => path.join(folder, USAGE_FILE),
    settle: () => new Promise((resolve) => setTimeout(resolve, 20)),
    clean: () => { stop(); rmSync(folder, { recursive: true, force: true }); },
  };
}

test('one count per UTC hour: many lines and turns in the hour send one request, the next hour sends the next', async () => {
  const r = rig();
  for (let i = 0; i < 20; i++) r.count.touch();
  await r.settle();
  assert.equal(r.calls.length, 1);
  assert.equal(readFileSync(r.file(), 'utf8'), '2026-11-25T15');
  r.at(T0 + 30 * 60_000); // 15:50 – still the same hour
  r.count.touch(); await r.settle();
  assert.equal(r.calls.length, 1);
  r.at(T0 + 41 * 60_000); // 16:01
  r.count.touch(); r.count.touch(); await r.settle();
  assert.equal(r.calls.length, 2);
  assert.match(r.calls[1].body.writes[0].transform.document, /\/use\/2026-11-25-windows-16$/);
  r.clean();
});

test('no use, no count: starting the service and letting hours pass sends nothing – nothing runs by itself', async () => {
  const r = rig();
  r.at(T0 + 5 * 3_600_000);
  await r.settle();
  assert.equal(r.calls.length, 0);
  assert.equal(existsSync(r.file()), false);
  r.clean();
});

test('one switch (10.12.2026): settings.usage.count false stops the count at once, true or never set counts, AUTARK_NO_COUNT wins either way', async () => {
  const r = rig();
  r.count.touch(); await r.settle();
  assert.equal(r.calls.length, 1, 'never set: on');
  r.setSwitch(false);
  r.at(T0 + 2 * 3_600_000);
  r.count.touch(); r.count.touch(); await r.settle();
  assert.equal(r.calls.length, 1, 'off: nothing is sent');
  assert.equal(readFileSync(r.file(), 'utf8'), '2026-11-25T15', 'off: the state file is not touched');
  r.setSwitch(true);
  r.count.touch(); await r.settle();
  assert.equal(r.calls.length, 2, 'on again: the next touch counts');
  r.clean();
  const off = rig({ on: false });
  off.count.touch(); await off.settle();
  assert.equal(off.calls.length, 0, 'a PC that starts with the switch off never counts');
  off.clean();
  const forced = rig();
  try {
    process.env.AUTARK_NO_COUNT = '1';
    forced.setSwitch(true);
    forced.count.touch(); await forced.settle();
    assert.equal(forced.calls.length, 0, 'the test override wins over an on switch');
  } finally { delete process.env.AUTARK_NO_COUNT; forced.clean(); }
});

test('`dev` and `d<k>` are added only on the first count of a UTC day', async () => {
  const r = rig();
  const dev = (call: Call) => call.body.writes[0].transform.fieldTransforms.map((t) => t.fieldPath);
  r.count.touch(); await r.settle();
  r.at(T0 + 3_600_000); r.count.touch(); await r.settle();
  r.at(T0 + 2 * 3_600_000); r.count.touch(); await r.settle();
  r.at(Date.UTC(2026, 10, 26, 8, 5)); r.count.touch(); await r.settle();
  assert.deepEqual(r.calls.map(dev), [['n', 'dev', 'd1'], ['n'], ['n'], ['n', 'dev', 'd2']]);
  r.clean();
});

test('the request is exactly the interface: one POST to Firestore\'s commit with the shipped key, n +1 (and dev +1, d<k> +1), nothing else', async () => {
  const r = rig();
  r.count.touch(); await r.settle();
  const [call] = r.calls;
  assert.equal(`${call.url.origin}${call.url.pathname}`, 'https://firestore.googleapis.com/v1/projects/autark-feedback-7/databases/(default)/documents:commit');
  assert.deepEqual([...call.url.searchParams.keys()], ['key']);
  assert.equal(call.init?.method, 'POST');
  assert.deepEqual(call.init?.headers, { 'content-type': 'application/json' }, 'no cookie, no authorization, no user agent of ours');
  assert.equal(call.init?.credentials, 'omit');
  assert.equal(call.init?.redirect, 'error');
  assert.deepEqual(call.body, { writes: [{ transform: {
    document: 'projects/autark-feedback-7/databases/(default)/documents/use/2026-11-25-windows-15',
    fieldTransforms: [{ fieldPath: 'n', increment: { integerValue: '1' } }, { fieldPath: 'dev', increment: { integerValue: '1' } }, { fieldPath: 'd1', increment: { integerValue: '1' } }],
  } }] });
  const text = String(call.init?.body);
  for (const forbidden of [r.folder, 'version', 'device', 'install', 'locale', 'language', 'company', 'agent', 'user']) assert.ok(!text.toLowerCase().includes(forbidden.toLowerCase()), `the body has no "${forbidden}"`);
  r.clean();
});

test('a build that is not packaged (a developer\'s, a test, headless) never reaches Google', async () => {
  const r = rig({ packaged: false });
  r.count.touch(); await r.settle();
  assert.equal(r.calls.length, 0);
  r.clean();
});

test('AUTARK_NO_COUNT (10.12.2026): set, a touch sends no request and writes no state file; empty counts as unset', async () => {
  const r = rig();
  try {
    process.env.AUTARK_NO_COUNT = '1';
    r.count.touch(); await r.settle();
    assert.equal(r.calls.length, 0);
    assert.equal(existsSync(r.file()), false);
    process.env.AUTARK_NO_COUNT = '';
    r.count.touch(); await r.settle();
    assert.equal(r.calls.length, 1);
  } finally {
    delete process.env.AUTARK_NO_COUNT;
    r.clean();
  }
});

test('a failed count is dropped: no retry in the same hour, nothing remembered, the next hour tries again', async () => {
  const r = rig({ status: 403 });
  for (let i = 0; i < 5; i++) r.count.touch();
  await r.settle();
  assert.equal(r.calls.length, 1);
  assert.equal(existsSync(r.file()), false);
  r.at(T0 + 3_600_000); r.count.touch(); await r.settle();
  assert.equal(r.calls.length, 2);
  const broken = rig();
  const throwing = new UsageCount({ services: () => ({ bus: broken.bus } as unknown as RuntimeServices), run: async () => { throw new Error('offline'); } });
  assert.doesNotThrow(() => throwing.touch(), 'a damaged environment never disturbs the app');
  broken.clean(); r.clean();
});

test('two companies of one PC are one device: the second finds the hour counted and the day started', async () => {
  const a = rig();
  const b = rig({ folder: a.folder });
  a.count.touch(); await a.settle();
  b.count.touch(); await b.settle();
  assert.equal(a.calls.length + b.calls.length, 1);
  b.at(T0 + 3_600_000); b.count.touch(); await b.settle();
  assert.deepEqual(b.calls[0].body.writes[0].transform.fieldTransforms.map((t) => t.fieldPath), ['n'], 'same day: no second `dev`');
  b.stop(); a.clean();
});

test('signal.ts: hour key, document id, platform words, day rule, stored line shape, days used', () => {
  assert.equal(hourKey(Date.UTC(2026, 0, 2, 3, 59, 59)), '2026-01-02T03');
  assert.equal(documentId('2026-11-25T07', 'mac'), '2026-11-25-mac-07');
  assert.deepEqual(['win32', 'darwin', 'linux', 'freebsd'].map(platformOf), ['windows', 'mac', 'linux', undefined]);
  assert.equal(firstOfDay('2026-11-25T07', undefined), true);
  assert.equal(firstOfDay('2026-11-25T07', '2026-11-24T23'), true);
  assert.equal(firstOfDay('2026-11-25T07', '2026-11-25T01'), false);
  assert.equal(signal.WINDOW, 7);
  assert.deepEqual(signal.readState(' 2026-11-25T07\n'), { hour: '2026-11-25T07', earlier: [] }, 'the file of an older Autark');
  assert.deepEqual(signal.readState('2026-11-25T07 2026-11-24 2026-11-21\n'), { hour: '2026-11-25T07', earlier: ['2026-11-24', '2026-11-21'] });
  for (const damaged of ['hello', '', '2026-11-25', '2026-11-25T07 yesterday', '2026-11-25T07,2026-11-24']) assert.equal(signal.readState(damaged), undefined, damaged);
  // across a month and a year: today first, only what lies in the last 7 days, nothing after today
  assert.deepEqual(signal.daysUsed('2027-01-02T00', { hour: '2026-12-31T23', earlier: ['2026-12-27', '2026-12-26', '2027-01-05'] }),
    ['2027-01-02', '2026-12-31', '2026-12-27'], '27.12 is the 7th day back, 26.12 the 8th');
  assert.deepEqual(signal.daysUsed('2026-11-25T07', undefined), ['2026-11-25']);
  assert.equal(signal.stateLine('2026-11-25T07', ['2026-11-25']), '2026-11-25T07');
  assert.equal(signal.stateLine('2026-11-25T07', ['2026-11-25', '2026-11-23']), '2026-11-25T07 2026-11-23');
  const fields = (used?: number) => JSON.parse(commitBody('p', '2026-11-25T07', 'linux', used)).writes[0].transform.fieldTransforms.map((t: { fieldPath: string }) => t.fieldPath);
  assert.deepEqual(fields(), ['n']);
  assert.deepEqual(fields(7), ['n', 'dev', 'd7']);
  assert.ok(!commitBody('p', '2026-11-25T07', 'linux', 7).includes('2026-11-24'), 'no day but the counter\'s own is in a request');
});

// 08.12.2026 (owner): once a day the count says on how many of the last 7 UTC days this PC was used – 1 … 7.
const sent = (call: Call) => call.body.writes[0].transform.fieldTransforms.map((t) => t.fieldPath).join(' ');
const day = (n: number, hour = 9, minute = 0) => Date.UTC(2026, 11, n, hour, minute); // December 2026

async function use(r: ReturnType<typeof rig>, time: number): Promise<void> {
  r.at(time); r.count.touch(); await r.settle();
}

test('days used of the last 7: a gap is not counted, the number stops at 7, the file keeps at most 6 earlier days', async () => {
  const r = rig();
  await use(r, day(1));
  await use(r, day(2));
  await use(r, day(5)); // the PC was off on the 3rd and 4th
  assert.deepEqual(r.calls.map(sent), ['n dev d1', 'n dev d2', 'n dev d3']);
  assert.equal(readFileSync(r.file(), 'utf8'), '2026-12-05T09 2026-12-02 2026-12-01');
  for (let n = 6; n <= 14; n++) await use(r, day(n));
  // used 1 2 5, then daily from the 6th: the 1st leaves the window on the 8th, the 2nd on the 9th, so the 7th to 9th say 5
  assert.deepEqual(r.calls.slice(3).map(sent), ['d4', 'd5', 'd5', 'd5', 'd6', 'd7', 'd7', 'd7', 'd7'].map((d) => `n dev ${d}`));
  assert.equal(readFileSync(r.file(), 'utf8'), '2026-12-14T09 2026-12-13 2026-12-12 2026-12-11 2026-12-10 2026-12-09 2026-12-08');
  await use(r, day(14, 10)); // a later count of the same day: no number, the days stay
  assert.equal(sent(r.calls.at(-1)!), 'n');
  assert.equal(readFileSync(r.file(), 'utf8'), '2026-12-14T10 2026-12-13 2026-12-12 2026-12-11 2026-12-10 2026-12-09 2026-12-08');
  await use(r, day(28)); // two weeks off: only today is left
  assert.equal(sent(r.calls.at(-1)!), 'n dev d1');
  assert.equal(readFileSync(r.file(), 'utf8'), '2026-12-28T09');
  r.clean();
});

test('days used of the last 7: the day changes at UTC midnight', async () => {
  const r = rig();
  await use(r, day(8, 23, 59));
  await use(r, day(9, 0, 1));
  assert.deepEqual(r.calls.map(sent), ['n dev d1', 'n dev d2']);
  r.clean();
});

test('days used of the last 7: the file of an older Autark is one used day; a damaged file counts as today alone', async () => {
  const old = rig();
  writeFileSync(old.file(), '2026-12-07T15');
  await use(old, day(8));
  assert.equal(sent(old.calls[0]), 'n dev d2');
  const updatedToday = rig();
  writeFileSync(updatedToday.file(), '2026-12-08T07'); // the older Autark already counted today's `dev`
  await use(updatedToday, day(8));
  assert.equal(sent(updatedToday.calls[0]), 'n', 'no second dev and no number on the day of the update');
  const damaged = rig();
  writeFileSync(damaged.file(), '2026-12-07T15 2026-12-0');
  await use(damaged, day(8));
  assert.equal(sent(damaged.calls[0]), 'n dev d1');
  assert.equal(readFileSync(damaged.file(), 'utf8'), '2026-12-08T09');
  old.clean(); updatedToday.clean(); damaged.clean();
});

test('days used of the last 7: after a clock set back, days after today are not counted and are dropped', async () => {
  const r = rig();
  writeFileSync(r.file(), '2026-12-20T09 2026-12-19 2026-12-06');
  await use(r, day(8));
  assert.equal(sent(r.calls[0]), 'n dev d2');
  assert.equal(readFileSync(r.file(), 'utf8'), '2026-12-08T09 2026-12-06');
  r.clean();
});

test('days used of the last 7: a day on which no count got through is not among them', async () => {
  const good = rig();
  const offline = rig({ folder: good.folder, status: 503 });
  await use(good, day(1));
  await use(offline, day(2));
  assert.equal(readFileSync(good.file(), 'utf8'), '2026-12-01T09');
  await use(good, day(3));
  assert.equal(sent(good.calls.at(-1)!), 'n dev d2');
  offline.stop(); good.clean();
});
