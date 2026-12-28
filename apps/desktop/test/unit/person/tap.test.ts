// The PC that pressed Add. Two simulated lines, real signatures and loopback tickets;
// each new folder has a fresh identity and a real, otherwise empty, test database.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { commitStop, followMarkAt } from '../../../src/host/company-loading.ts';
import { USER_HOME_FILE, writeHome } from '../../../src/host/user-home.ts';
import { b64url, generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { askOk, type Load } from '../../../src/runtime/person/companies/ask.ts';
import { Tap } from '../../../src/runtime/person/companies/tap.ts';
import { halfTie } from '../../../src/runtime/person/companies/ties.ts';
import type { Handler } from '../../../src/runtime/person/talk.ts';
import { requireOwnScreen } from '../../../src/runtime/person/own-screen.ts';
import { writeFollowMark } from '../../../src/runtime/remote/follow-folders.ts';
import { followHere, isSibling, takeFollow, type FollowDeps } from '../../../src/runtime/remote/profile-pc.ts';
import { profileFile } from '../../../src/runtime/root/person.ts';
import { memoryDb, silentLog } from '../devices/fakes.ts';
import { ANNA, BEN, WINDOW, belongs, folder, root } from './app.ts';

function identity() {
  const keys = generateEd25519();
  const publicKey = rawPublic(keys.publicKey);
  const sign = (data: Uint8Array) => signEd25519(keys.privateKey, data);
  return { publicKey, sign, key: b64url(publicKey), signed: (data: Uint8Array) => b64url(sign(data)) };
}

type Reply = 'yes' | 'silent' | 'wrong' | 'dropped' | 'removed' | 'below' | 'accept' | 'claim' | 'busy' | 'gone' | 'loading' | 'rights' | 'other';
function rig(t: TestContext, replies: Reply[], named = true) {
  const at = root(t);
  const dir = folder(at, 'company-home', ANNA);
  writeHome(dir, { user: ANNA });
  fs.rmSync(path.join(dir, 'settings.json'));
  fs.mkdirSync(path.dirname(profileFile(at.dir, ANNA)), { recursive: true });
  if (named) fs.writeFileSync(profileFile(at.dir, ANNA), JSON.stringify({ id: ANNA, name: 'Anna' }));
  const app = { dataDir: dir, companies: { dir: at.dir, first: at.first } };
  const key = identity().key, me = identity();
  const peers = ['Office PC', 'Kitchen PC'].map((name) => ({ name, key: identity().key, online: true as boolean | undefined }));
  const handlers = new Map<string, Handler>();
  const on = (kind: string, handler: Handler) => { handlers.set(kind, handler); return () => { handlers.delete(kind); }; };
  const events: string[] = [], asks: Load[] = [];
  const timers = new Set<() => void>();
  const state = {
    receipts: 0, now: Date.now(), held: 0, holds: 0, joined: 0, offered: 2, trusted: true, blocked: false,
    wrongFolder: false, wrongTicket: false, wrongHalf: false, stopRemoval: false, other: false,
    nonce: 'n'.repeat(22), current: '', ticket: '', full: 0, busy: 0,
    /** Runs while the answer is on its way. */
    meanwhile: undefined as (() => void) | undefined,
  };
  const tick = (ms: number) => {
    state.now += ms;
    for (const fn of [...timers]) { timers.delete(fn); fn(); }
  };
  const pcs = new Map<string, ReturnType<typeof identity>>();
  const say = (kind: string, from: string, body: object, ask = false) => handlers.get(kind)!({ from, body, ask });
  const links = {
    endAsk(peer: string) { events.push(peer === peers[0].key ? 'closed first' : 'closed second'); },
    send(holder: string, kind: string, load: Load) {
      if (kind === 'load.taken' && state.full) { state.full--; return false; }
      if (kind === 'load.taken' && load.id === asks.at(-1)?.id && state.joined) { state.receipts++; return true; }
      if (kind !== 'load' || !askOk(load, me.key, holder, key, state.nonce)) return false;
      asks.push(load);
      events.push(holder === peers[0].key ? 'first' : 'second');
      const reply = replies.shift();
      const { id } = load;
      state.meanwhile?.();
      if (reply === 'silent') { queueMicrotask(() => tick(45_000)); return true; }
      if (reply === 'dropped') { queueMicrotask(() => { state.nonce = 'b'.repeat(22); tick(300); }); return true; }
      if (reply !== 'yes' && reply !== 'wrong') { say('no', holder, { id, reason: reply }); return true; }
      const grant = { company: { key: { pub: reply === 'wrong' ? identity().key : key } } };
      say('loaded', holder, { id, grant, holder: { pub: identity().key, name: 'Office', id: 'dev_holder0000', kind: 'pc', addresses: [] } });
      return true;
    },
  };
  const db = memoryDb();
  t.after(() => db.close());
  const call: NonNullable<FollowDeps['call']> = async (target, method, params) => {
    const { ticket, folder: issuer, device, half } = params as { ticket: string; folder: string; device?: unknown; half?: object };
    if (method === 'profiles.takeFollow' && target === dir) {
      state.ticket = ticket;
      return takeFollow(state.wrongTicket ? 'other' : ticket, state.wrongFolder ? 'other' : issuer, device, half);
    }
    const pair = pcs.get(target)!;
    state.current = target;
    const pc = { id: 'dev_asking0000', pub: pair.key, name: 'Desk', kind: 'pc' as const, addresses: [] };
    if (state.other) belongs(target, BEN);
    await followHere({ ...app, dataDir: target }, ticket, issuer, pc, call,
      (company) => halfTie(state.wrongHalf ? identity() : pair, company, me.key, pc.id));
    state.joined++;
    return { ok: true };
  };
  const follow: FollowDeps = {
    app, db, log: silentLog, call, ownKey: () => undefined, runs: (target) => pcs.has(target),
    open: async ({ id }) => {
      const target = path.join(at.dir, id!);
      const file = path.join(target, 'workforce.db');
      db.raw.exec("VACUUM INTO '" + file.replaceAll("'", "''") + "'");
      pcs.set(target, identity());
    },
    remove: async ({ id, stop }) => {
      const target = path.join(at.dir, id);
      if (state.stopRemoval || !commitStop(target, stop)) throw new Error('not removed');
      events.push('recycled');
    },
    mesh: async () => assert.fail('not a company line'),
  };
  const myId = {
    links, sign: me.signed,
    holdLoad() { state.held++; state.holds++; return () => { state.held--; }; },
    async forLoad() { if (state.blocked) throw new Error('busy'); },
    async get() { return { elsewhere: { company: null } }; },
  };
  const newTap = () => new Tap({
    follow, person: ANNA, myId: myId as never,
    own: { on, trusts: (peer) => state.trusted && peers.some(({ key }) => key === peer) },
    store: { look: () => {
      if (state.busy) { state.busy--; throw new Error('busy'); }
      return { me: me.key, is: 'in' } as never;
    } },
    timers: { set: (fn) => { timers.add(fn); return fn; }, clear: (fn) => { timers.delete(fn as () => void); } },
    now: () => state.now, companies: { holders: () => peers.slice(0, state.offered), theirs: () => state.nonce },
  });
  const tap = newTap();
  const load = () => tap.load(key, requireOwnScreen(WINDOW));
  const mark = () => followMarkAt(state.current)!;
  return { state, asks, events, load, mark, peers, tap, key, newTap, app, links, dir, myId, tick };
}

test('the first holder is silent, the second gives: one entry per key', async (t) => {
  const { load, asks, state, events } = rig(t, ['silent', 'yes']);
  await load();
  assert.deepEqual(events, ['first', 'closed first', 'recycled', 'second']);
  assert.ok(asks[0].device !== asks[1].device, 'a new key after silence');
  assert.equal(state.joined, 1);
  assert.equal(state.held, 0);
  assert.equal(state.receipts, 1);
});

for (const named of [true, false]) test(named ? 'a home adds the first company' : 'a home whose user has no name yet adds a company', async (t) => {
  const { load, asks, state, app } = rig(t, ['yes'], named);
  await load();
  assert.equal(asks.length, 1);
  assert.equal(state.joined, 1);
  assert.ok(isSibling({ ...app, dataDir: state.current }, 'company-home'));
  assert.ok(!fs.existsSync(profileFile(app.companies.dir, ANNA)) === !named);
});

for (const reason of ['gone', 'rights', 'loading', 'busy'] as const) test(reason + ': a clear no allows the same folder at the next holder', async (t) => {
  const { load, asks, events, state } = rig(t, [reason, 'yes']);
  await load();
  assert.deepEqual(events, ['first', 'second']);
  assert.ok(asks[0].device === asks[1].device, 'same key after a clear no');
  assert.equal(state.joined, 1);
});

for (const reason of ['removed', 'below', 'claim', 'accept'] as const) test(reason + ': no further holder; only a removed key retires', async (t) => {
  const { load, asks, events, mark } = rig(t, [reason, 'yes']);
  const result = await load();
  assert.deepEqual(result, { reason, on: 'Office PC' });
  assert.equal(mark().pressed, undefined);
  assert.deepEqual(events, ['first']);
  await load();
  assert.equal(asks[0].device !== asks[1].device, reason === 'removed', 'key retirement');
});

test('retry an unanswered tap at the same holder first, never offer its key after a later no', async (t) => {
  const { load, asks, state, events, peers } = rig(t, ['silent', 'busy', 'yes']);
  state.offered = 1;
  await assert.rejects(load());
  state.offered = 2;
  peers.reverse();
  await load();
  assert.deepEqual(events, ['first', 'second', 'closed second', 'recycled', 'first']);
  assert.ok(asks[0].device === asks[1].device && asks[1].device !== asks[2].device, 'the first ask may still have a place');
  assert.ok(asks[0].id !== asks[1].id, 'a new request even at the same holder');
});

test('a clear no after an unanswered ask at the same holder keeps the key: the first ask may still have a place', async (t) => {
  const { load, asks, state, mark } = rig(t, ['silent', 'busy']);
  state.offered = 1;
  await assert.rejects(load());
  assert.equal((await load() as { reason?: string }).reason, 'busy');
  assert.equal(mark().device, asks[0].device);
});

test('a device that is off is not waited for while another has the company; alone it is asked all the same', async (t) => {
  for (const [online, order] of [[false, ['second']], [undefined, ['second', 'first']]] as const) {
    const { load, events, peers } = rig(t, ['busy', 'busy']);
    peers[0].online = online;
    assert.equal((await load() as { reason?: string }).reason, 'busy');
    assert.deepEqual(events, order, 'an older app does not say whether it is on: it comes last');
  }
  const { load, events, peers, state } = rig(t, ['yes']);
  peers[0].online = false;
  state.offered = 1;
  await load();
  assert.deepEqual(events, ['first']);
});

test('if the old folder cannot be retired nothing reaches another holder', async (t) => {
  const { load, events, state } = rig(t, ['silent', 'yes']);
  state.stopRemoval = true;
  await assert.rejects(load());
  assert.deepEqual(events, ['first', 'closed first']);
});

for (const what of ['the device is out', 'another window speaks', 'a new line'] as const) test('while the answer is on its way: ' + what + '. Nothing is added and nothing confirmed', async (t) => {
  const { load, state, myId, asks } = rig(t, ['yes', 'yes']);
  state.offered = 1;
  state.meanwhile = () => {
    if (what === 'the device is out') state.trusted = false;
    else if (what === 'a new line') state.nonce = 'b'.repeat(22);
    else (myId as { links: unknown }).links = { ...myId.links };
  };
  await assert.rejects(load());
  assert.equal(asks.length, 1);
  assert.deepEqual([state.joined, state.receipts, state.held], [0, 0, 0]);
});

test('a line at its pace: the receipt follows, a few times, and only while the device and the line are the same', async (t) => {
  for (const [full, then, receipts, left] of [[3, '', 1, 0], [9, '', 0, 5], [1, 'out', 0, 0], [1, 'line', 0, 0]] as const) {
    const { load, state, tick } = rig(t, ['yes']);
    state.full = full;
    assert.equal((await load() as { ok?: boolean }).ok, true, 'the add does not wait for it');
    assert.equal(state.receipts, 0);
    if (then === 'out') state.trusted = false;
    if (then === 'line') state.nonce = 'b'.repeat(22);
    for (let i = 0; i < 6; i++) tick(300);
    assert.deepEqual([state.receipts, state.full], [receipts, left], full + then);
  }
});

test('the record is busy: the receipt is tried again, four times at most', async (t) => {
  for (const [busy, receipts, left] of [[1, 1, 0], [9, 0, 6]]) {
    const { load, state, tick } = rig(t, ['yes']);
    state.full = 1;
    await load();
    state.busy = busy;
    for (let i = 0; i < 6; i++) tick(300);
    assert.deepEqual([state.receipts, state.busy], [receipts, left]);
  }
});

const marks = { none: undefined, empty: '{}', cut: '{"version":1,"us', newer: JSON.stringify({ version: 2, user: ANNA }), 'another user': JSON.stringify({ version: 1, user: BEN }) };
for (const [what, mark] of Object.entries(marks)) test('a company with no name for its person is no home, mark: ' + what + '. Nothing is made from it', async (t) => {
  const { load, asks, state, dir, app } = rig(t, ['yes'], false);
  const folders = () => fs.readdirSync(app.companies.dir, { withFileTypes: true }).filter((at) => at.isDirectory()).map((at) => at.name);
  const before = folders();
  const file = path.join(dir, USER_HOME_FILE);
  if (mark === undefined) fs.rmSync(file);
  else fs.writeFileSync(file, mark);
  await assert.rejects(load());
  assert.equal(asks.length, 0);
  assert.equal(state.joined, 0);
  assert.deepEqual(folders(), before);
});

test('no grant for a different company and no fallback for an unknown reason', async (t) => {
  for (const reason of ['wrong', 'other'] as const) {
    const { load, state, events } = rig(t, [reason, 'yes']);
    await assert.rejects(load(), /This company could not be added/);
    assert.deepEqual(events, ['first']);
    assert.equal(state.joined, 0);
  }
});

for (const what of ['wrongTicket', 'wrongFolder', 'wrongHalf', 'other'] as const) test(what + ': no load outside this ticket, folder, device and local user', async (t) => {
  const { load, state, asks } = rig(t, ['yes']);
  state[what] = true;
  await assert.rejects(load());
  assert.equal(asks.length, 0);
  assert.equal(state.joined, 0);
});

test('only a real press; a busy speaker gives Show without asking the holder', async (t) => {
  const { load, tap, key, state, events } = rig(t, ['yes']);
  await assert.rejects(tap.load(key, {}), { code: 'forbidden' });
  state.blocked = true;
  assert.deepEqual(await load(), { reason: 'window', company: null });
  assert.deepEqual(events, []);
});

for (const age of [599_999, 600_000, -1, 'stopped', 'retired', 'other user', 'changed'] as const) test('a change of speaker during a tap: ' + age, async (t) => {
  const { load, asks, state, tap, newTap, mark } = rig(t, ['dropped', 'yes']);
  state.offered = 1;
  await assert.rejects(load());
  tap.stop();
  const old = mark();
  state.now = old.pressed! + (typeof age === 'number' ? age : 1000);
  if (age === 'stopped') writeFollowMark(state.current, { ...old, operation: undefined });
  if (age === 'retired') writeFollowMark(state.current, { ...old, retired: true });
  if (age === 'other user') belongs(state.current, BEN);
  const next = newTap();
  next.changed();
  next.changed();
  if (age === 'changed') writeFollowMark(state.current, { ...old, operation: 'b'.repeat(32) });
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(asks.length, age === 599_999 ? 2 : 1, 'only a current press resumes, and only once');
  assert.equal(state.holds, age === 599_999 || age === 'changed' ? 2 : 1, 'nothing else even begins');
  if (age === 599_999) {
    assert.ok(asks[0].device === asks[1].device && asks[0].n !== asks[1].n && asks[0].id !== asks[1].id);
    assert.equal(state.joined, 1);
  }
});
