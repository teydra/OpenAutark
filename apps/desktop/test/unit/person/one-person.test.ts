// One person, one My ID (person/companies.ts, start.ts): a person's older companies can stand under several local profiles, and
// this PC cannot tell that from two people. So it asks, takes no second My ID by itself, and lets nobody in by itself either.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { MyId } from '../../../src/shared/model/my-id.ts';
import { PersonRecord, type Snapshot, type Writer } from '../../../src/runtime/person/record.ts';
import { Speaker } from '../../../src/runtime/person/speaker.ts';
import { register as companies } from '../../../src/runtime/rpc/handlers/companies.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { ANNA, BEN, belongs, folder, open, registers, root, shared, TWO, WINDOW, type Company, type Open, type Root } from './app.ts';
import { until } from './homes.ts';
import { meetingServer } from './meeting-server.ts';

const OLD = 'legacy';
/** What this PC derived from another name: no user of this PC has such an id. */
const DERIVED = '0c0c0c0c-3333-1333-9333-0c0c0c0c0c0c';
const says = (code: string) => (error: unknown) => error instanceof WorkforceError && error.code === code;
const rest = () => new Promise((resolve) => { setTimeout(resolve, 400); });
const asks = (company: Company) => company.call<MyId>('myId.get');
const whose = (company: Company) => (JSON.parse(readFileSync(path.join(company.dir, '.local-profile.json'), 'utf8')) as { id: string }).id;
/** A company that has said nothing stands beside this one. */
const quiet = (at: Root, id: string | null, person: string) => writeFileSync(path.join(folder(at, id, person), 'my-id-beside.json'), '{"v":1,"others":0}');

/** Its number, once the server has it. */
const numberOf = (company: Company) => until('the number', async () => { const now = await company.get(); return now.is === 'in' && now.number; }, 40_000);

/** "Yes, I am …" (ui/shell/my-id/whose.tsx): the call that button makes. */
async function joins(company: Company, profileId: string, scope: ClientScope = WINDOW): Promise<void> {
  const table = new HandlerTable();
  companies(table);
  const services = Object.assign(company.s, { settings: { get: () => ({}), update: () => undefined } });
  await table.get('profiles.join')!.handler({ profileId } as never, { scope, services } as unknown as HandlerContext);
}

/** One PC with a company under each of three profiles, all three running. */
function three(t: Parameters<typeof open>[0], how: Open): [Company, Company, Company] {
  const at = root(t);
  const list: Array<[string | null, string]> = [[null, OLD], ['company-2', DERIVED], ['company-3', ANNA]];
  for (const [id, person] of list) quiet(at, id, person);
  return list.map(([id, person]) => open(t, at, { ...how, id, person })) as [Company, Company, Company];
}

test('one person whose three companies stand under three profiles has one My ID', { timeout: 150_000 }, async (t) => {
  const server = await meetingServer(t);
  const [one, two, last] = three(t, { server });
  await rest();
  for (const app of [one, two, last]) {
    const now = await asks(app);
    assert.deepEqual([now.is, now.number, now.others], ['ask', undefined, undefined]);
  }
  assert.equal(server.records.size, 0, 'none of them takes a number by itself');

  await one.call('myId.first');
  const number = await numberOf(one);
  const { devices } = await one.get();
  for (const next of [two, last]) {
    const now = await asks(next);
    assert.deepEqual([now.is, now.number, now.others], ['ask', undefined, [OLD]], 'it says that there is one, and not which');
    assert.equal((await next.get()).others, undefined, 'only to the window of this PC');
    await assert.rejects(next.call('myId.first'), says('conflict'));
    await assert.rejects(next.call('myId.first', { instead: true }), says('conflict'));
    await joins(next, OLD);
    assert.equal(await numberOf(next), number);
    const after = await asks(next);
    assert.deepEqual([after.devices.map(({ key }) => key), after.others], [devices.map(({ key }) => key), undefined], 'the same device of the same person');
  }
  assert.equal((await one.get()).companies, 3);
  assert.equal(server.records.size, 1);
});

test('two first presses in separate processes: the second retries and finds the first', { timeout: 180_000 }, async (t) => {
  const at = root(t);
  const server = await meetingServer(t);
  quiet(at, 'company-2', ANNA);
  const offline = open(t, at, { person: OLD, start: { relay: { url: 'ws://127.0.0.1:9' } } });
  const second = `
    import { open, ANNA } from './app.ts';
    const at = { first: process.argv[1], dir: process.argv[2], close: [] };
    const two = open(undefined, at, { id: 'company-2', person: ANNA, start: { relay: { url: 'ws://127.0.0.1:9' } } });
    try { await two.call('myId.first'); process.exitCode = 2; }
    catch (error) { process.exitCode = error.code === 'conflict' && /Try again/.test(error.message) ? 0 : 3; }
    finally { for (const close of at.close) close(); }
  `;
  // Stop the first process immediately before persistence. Nothing can move here until the second one answers.
  const change = PersonRecord.prototype.change;
  const paused = t.mock.method(PersonRecord.prototype, 'change', function<T>(this: PersonRecord, work: (snapshot: Snapshot, write: Writer) => T) {
    const other = spawnSync(process.execPath, ['--input-type=module', '-e', second, at.first, at.dir], {
      cwd: import.meta.dirname, timeout: 90_000, stdio: 'ignore',
    });
    assert.equal(other.status, 0, 'the other process got a retry, not a number');
    return change.call(this, work) as T;
  }, { times: 1 });
  await offline.call('myId.first');
  assert.equal(paused.mock.callCount(), 1);
  offline.wiring.stop();
  assert.equal(shared(at).filter((file) => file.endsWith('.my-id.db')).length, 1);
  assert.equal(server.records.size, 0);
  const one = open(t, at, { person: OLD, server });
  const number = await numberOf(one);
  const two = open(t, at, { id: 'company-2', person: ANNA, server });
  assert.deepEqual((await asks(two)).others, [OLD]);
  await assert.rejects(two.call('myId.first'), says('conflict'));
  await joins(two, OLD);
  assert.equal(await numberOf(two), number);
  assert.equal(shared(at).filter((file) => file.endsWith('.my-id.db')).length, 1);
  assert.equal(server.records.size, 1);
});

test('two people from before this PC knew users: each says so, and has a My ID of their own', { timeout: 150_000 }, async (t) => {
  const server = await meetingServer(t);
  const [one, two, last] = three(t, { server });
  await one.call('myId.first');
  const number = await numberOf(one);
  await two.call('myId.first', { apart: [OLD] });
  const other = await numberOf(two);
  assert.notEqual(other, number);
  assert.equal(await numberOf(one), number);
  assert.deepEqual([(await one.get()).devices.length, (await two.get()).devices.length], [1, 1], 'neither is a device of the other');

  // An answer holds for the profiles that were asked about: the one that came since stops it.
  assert.deepEqual((await asks(last)).others?.toSorted(), [DERIVED, OLD].toSorted());
  await assert.rejects(last.call('myId.first', { apart: [OLD] }), says('conflict'));
  assert.equal(server.records.size, 2);
});

test('two users of this PC stay two: nobody is asked about the other one, whatever that one has', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t);
  const at = root(t);
  registers(at, ANNA);
  registers(at, BEN);
  const ben = open(t, at, { id: 'company-2', person: BEN, server });
  const his = await numberOf(ben);
  const anna = open(t, at, { server, seed: TWO });
  await rest();
  const now = await asks(anna);
  assert.deepEqual([now.is, now.number, now.others, now.companies], ['ask', undefined, undefined, 1]);
  await assert.rejects(joins(anna, BEN), says('not_found'), 'the other user is not a choice even if the window asks for that profile');
  await assert.rejects(joins(ben, ANNA), says('not_found'));
  await anna.call('myId.first');
  const hers = await numberOf(anna);
  assert.notEqual(hers, his);
  assert.deepEqual([(await anna.get()).devices.length, (await ben.get()).devices.length, (await ben.get()).companies], [1, 1, 1]);
  assert.deepEqual([whose(anna), whose(ben), server.records.size], [ANNA, BEN, 2]);
});

test('a device in a My ID stays in it, whichever companies come to stand beside it', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t);
  const at = root(t);
  const before = open(t, at, { server });
  const number = await numberOf(before);
  const { devices } = await before.get();
  before.wiring.stop();
  quiet(at, 'company-2', OLD);
  quiet(at, 'company-3', DERIVED);
  writeFileSync(path.join(folder(at, 'company-4'), '.local-profile.json'), '{');
  const after = open(t, at, { server });
  assert.equal(await numberOf(after), number);
  assert.deepEqual([(await asks(after)).others, (await after.get()).devices.map(({ key }) => key)], [undefined, devices.map(({ key }) => key)]);
  await until('the server knows it', () => server.records.size === 1); // the number shows before the server has it
});

test('an unreadable profile can hide the existing number: retry checks it again', { timeout: 120_000 }, async (t) => {
  const at = root(t);
  const server = await meetingServer(t);
  const one = open(t, at, { person: OLD, server });
  const number = await numberOf(one);
  const key = (await one.get()).devices[0]!.key;
  const two = open(t, at, { id: 'company-2', person: ANNA, server });
  assert.deepEqual((await asks(two)).others, [OLD]);
  writeFileSync(path.join(one.dir, '.local-profile.json'), '{');
  const now = await asks(two);
  assert.deepEqual([now.is, now.incomplete, now.others], ['ask', 'other', undefined]);
  assert.equal((await asks(one)).incomplete, 'current');
  assert.equal((await two.get()).incomplete, undefined, 'only a local window sees the question');
  for (const params of [{}, { apart: [OLD] }, { instead: true }]) await assert.rejects(two.call('myId.first', params), says('unavailable'));
  await assert.rejects(one.call('myId.first', { instead: true }), says('unavailable'));
  assert.equal(await numberOf(one), number);
  assert.ok((await one.get()).devices[0]!.key === key);
  belongs(one.dir, OLD);
  assert.deepEqual((await asks(two)).others, [OLD]);
  await assert.rejects(two.call('myId.first'), says('conflict'));
  await joins(two, OLD);
  assert.equal(await numberOf(two), number);
  assert.ok((await two.get()).devices[0]!.key === key);
  assert.equal(server.records.size, 1);
});

test('a registration folder without its card cannot separate users until the card comes back', { timeout: 120_000 }, async (t) => {
  const at = root(t);
  const server = await meetingServer(t);
  const one = open(t, at, { person: OLD, server });
  const number = await numberOf(one);
  const dir = path.join(at.dir, '.profiles', 'local', ANNA);
  mkdirSync(dir, { recursive: true });
  const two = open(t, at, { id: 'company-2', person: ANNA, server });
  const check = async () => {
    const now = await asks(two);
    assert.deepEqual([now.is, now.incomplete, now.others], ['ask', 'current', undefined]);
    assert.equal((await asks(one)).incomplete, 'other');
    await assert.rejects(two.call('myId.first'), says('unavailable'));
    assert.equal(await numberOf(one), number);
    assert.equal(server.records.size, 1);
  };
  await rest();
  await check();
  writeFileSync(path.join(dir, 'profile.json'), '{');
  await check();
  registers(at, ANNA);
  assert.equal((await asks(two)).incomplete, undefined);
  assert.notEqual(await numberOf(two), number);
  await until('the server knows it', () => server.records.size === 2); // the number shows before the server has it
});

test('after a failed check the person can try again without restarting', { timeout: 120_000 }, async (t) => {
  const server = await meetingServer(t);
  for (const what of ['the binding', 'the list of users']) {
    const at = root(t);
    const registry = path.join(at.dir, '.profiles', 'local');
    const other = what === 'the binding' ? folder(at, 'company-2') : undefined;
    if (other) writeFileSync(path.join(other, '.local-profile.json'), '{');
    else { mkdirSync(path.dirname(registry)); writeFileSync(registry, ''); }
    const app = open(t, at, { server });
    await rest();
    const now = await asks(app);
    assert.deepEqual([now.is, now.incomplete], ['ask', 'other'], what);
    await assert.rejects(app.call('myId.first'), says('unavailable'));
    if (other) belongs(other, OLD); else rmSync(registry);
    assert.equal((await asks(app)).incomplete, undefined);
    if (other) await app.call('myId.first'); // another profile: still ask; alone: the check can start it
    assert.ok(await numberOf(app), what);
  }
  await until('the server knows it', () => server.records.size === 2); // the number shows before the server has it
});

test('a binding lost during setup stops the write and releases the locks', { timeout: 120_000 }, async (t) => {
  const at = root(t);
  const app = open(t, at, { server: await meetingServer(t), seed: TWO });
  const other = folder(at, 'company-2', OLD);
  const prepare = Speaker.prototype.prepareBeginning;
  t.mock.method(Speaker.prototype, 'prepareBeginning', async function(this: Speaker) {
    const begin = await prepare.call(this);
    writeFileSync(path.join(other, '.local-profile.json'), '{');
    return begin;
  }, { times: 1 });
  await assert.rejects(app.call('myId.first'), says('unavailable'));
  assert.equal(shared(at).some((file) => file.endsWith('.my-id.db')), false);
  belongs(other, OLD);
  await app.call('myId.first');
  assert.ok(await numberOf(app));
});

test('another user\'s company beside it asks nothing: this PC knows that it is somebody else\'s', { timeout: 60_000 }, async (t) => {
  const at = root(t);
  registers(at, BEN);
  quiet(at, 'company-2', BEN);
  assert.ok(await numberOf(open(t, at, { server: await meetingServer(t) })));
});

test('with My ID on, only the person puts a company into another profile; without it that is as it was', { timeout: 90_000 }, async (t) => {
  const line = { kind: 'owner' } as ClientScope; // a command line, or an agent that says no name, in Trust AI mode
  const [one, two] = three(t, { server: await meetingServer(t) });
  await one.call('myId.first');
  for (const scope of [line, { ...WINDOW, agentId: 'ag_ida00001' } as ClientScope, { ...WINDOW, main: true } as ClientScope]) {
    await assert.rejects(joins(two, OLD, scope), says('forbidden'));
    assert.equal(whose(two), DERIVED);
  }
  const [, off] = three(t, { start: { on: false } });
  await joins(off, OLD, line);
  assert.equal(whose(off), OLD);
});
