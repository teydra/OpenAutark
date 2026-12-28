// The menu of a person's own devices. Real test profiles, company keys in test databases and a real signed list.
// The line is a recorder here: the tests in talk.test.ts check delivery and the challenge on the line itself.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { b64url, generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { Book, MAX_TIES } from '../../../src/runtime/person/companies/book.ts';
import { companiesHere, companiesToOffer, digestOf, rowsOf, said, type Row } from '../../../src/runtime/person/companies/rows.ts';
import { cardHere, UNDATED } from '../../../src/runtime/person/companies/profile.ts';
import { companyBegins, PersonCompanies, ROUND_MS } from '../../../src/runtime/person/companies/start.ts';
import { finishTie, halfTie, tieOf } from '../../../src/runtime/person/companies/ties.ts';
import { writeFollowMark } from '../../../src/runtime/remote/follow-folders.ts';
import { loadRows } from '../../../src/runtime/remote/load-rows.ts';
import type { Links } from '../../../src/runtime/person/links.ts';
import { OwnDevices } from '../../../src/runtime/person/own-devices.ts';
import { DB_FILE } from '../../../src/runtime/portability/backup.ts';
import { saveProfile } from '../../../src/runtime/root/profiles.ts';
import { ANNA, BEN, folder, root } from './app.ts';
import { userEntries } from '../../../src/runtime/numbers/entries.ts';
import { selfNumbers } from '../../../src/runtime/numbers/store.ts';
import { company, first } from '../numbers/rig.ts';
import { net, people, site } from './lines-net.ts';
import { joins, meet, pc, removes, type Pc } from './pcs.ts';

function identity() {
  const keys = generateEd25519();
  const publicKey = rawPublic(keys.publicKey);
  const sign = (data: Uint8Array) => signEd25519(keys.privateKey, data);
  return { publicKey, sign, deviceId: 'desk', key: b64url(publicKey), signed: (data: Uint8Array) => b64url(sign(data)) };
}

function held(dir: string, removed = false): string {
  const key = identity().key;
  using db = new DatabaseSync(path.join(dir, DB_FILE));
  db.exec('CREATE TABLE kv(ns TEXT, key TEXT, value TEXT)');
  const put = db.prepare("INSERT INTO kv VALUES('company', ?, ?)");
  put.run('key', JSON.stringify({ pub: key }));
  if (removed) put.run('removed-here', 'true');
  return key;
}

function profile(t: TestContext) {
  const at = root(t);
  const dataDir = folder(at, null, ANNA);
  const app = { dataDir, companies: { dir: at.dir, first: at.first } };
  return { at, dataDir, app };
}

test('only stored companies of this user: not another user, a home, a removed company, a load, or a folder with no key', (t) => {
  const { at, dataDir, app } = profile(t);
  const ours = held(dataDir);
  held(folder(at, 'company-2', BEN));
  const home = folder(at, 'company-3', ANNA);
  held(home);
  fs.writeFileSync(path.join(home, 'user-home.json'), '{}');
  held(folder(at, 'company-4', ANNA), true);
  const loading = folder(at, 'company-5', ANNA);
  const filling = held(loading);
  folder(at, 'company-6', ANNA);
  const here = companiesHere(app, ANNA, (dir) => dir === loading);
  assert.deepEqual(here.rows.map(({ key }) => key), [ours]);
  assert.equal(here.current, ours);
  const local = (stage: 'asking' | 'filling' | undefined) => companiesHere(app, ANNA, (dir) => dir === loading ? stage : undefined)
    .rows.find((item) => item.key === filling)?.state;
  assert.equal(local('asking'), undefined);
  assert.equal(local('filling'), 'loading');
  assert.equal(local(undefined), 'here');
  assert.deepEqual(Object.keys(here.rows[0]!).sort(), ['key', 'name', 'state']);
  assert.deepEqual(companiesHere(app, BEN).rows, [], 'not even through a window of another user');
});

test('a pending company stays held locally but only a confirmed offer carries the shifted marker', (t) => {
  const { dataDir, app } = profile(t);
  const pub = held(dataDir);
  using db = new DatabaseSync(path.join(dataDir, DB_FILE));
  const set = db.prepare("UPDATE kv SET value=? WHERE ns='company' AND key='key'");
  set.run(JSON.stringify({ pub, shifted: true }));
  assert.equal(companiesHere(app, ANNA).current, pub);
  assert.deepEqual(companiesToOffer(app, ANNA).rows, []);
  set.run(JSON.stringify({ pub, shifted: true, confirmed: true }));
  const offered = companiesToOffer(app, ANNA).rows;
  assert.equal(offered[0]?.shifted, true);
  assert.deepEqual(rowsOf(offered), offered);
  assert.equal(rowsOf([{ ...offered[0], shifted: 1 }]), undefined);
});

const picture = 'data:image/png;base64,QQ==';
const row: Row = { key: identity().key, name: 'North Star', digest: digestOf(picture), state: 'here' };
const n = 'n'.repeat(22);

test('one whole snapshot, stripped to the fields of the menu', () => {
  assert.deepEqual(said({ n, rows: [{ ...row, role: 'owner' }], other: 1 }), { n, rows: [row] });
  for (const bad of [null, [row, null], [row, row], [{ ...row, name: 'x'.repeat(81) }], [{ ...row, digest: '../x' }], [{ ...row, state: 'away' }]]) {
    assert.equal(rowsOf(bad), undefined);
  }
  assert.equal(said({ n, rows: [row], other: 'x'.repeat(65_536) }), undefined);
  assert.equal(said({ n: '', rows: [row] }), undefined);
});

test('both signatures cover the device, company, person and ref; a tie survives removal but rows and pictures do not', (t) => {
  const { dir } = root(t);
  const me = identity();
  const peer = identity();
  const device = identity();
  const half = halfTie(device, row.key, me.key, device.deviceId);
  assert.equal(finishTie(half, peer.signed), undefined);
  const tie = finishTie(half, me.signed)!;
  assert.ok(tie);
  assert.equal(tieOf({ ...tie, byDevice: peer.signed(Buffer.from('other')) }), undefined);
  assert.equal(tieOf({ ...tie, byPerson: peer.signed(Buffer.from('other')) }), undefined);
  for (const field of ['person', 'company', 'device', 'ref', 'byPerson', 'byDevice']) {
    assert.equal(tieOf({ ...tie, [field]: peer.key }), undefined, field);
  }
  const book = new Book(path.join(dir, 'rows'));
  book.publish(device, row.key, me.key);
  book.sign(row.key, me.key, me.signed);
  book.keep(me.key, new Set());
  book.replace(peer.key, [row]);
  book.keep(me.key, new Set([peer.key]));
  book.save(row.digest!, 'data:image/png;base64,Qg==');
  assert.equal(book.picture(row.digest!), undefined);
  book.save(row.digest!, picture);
  const next = new Book(book.dir);
  next.open();
  assert.deepEqual(next.of(me.key, peer.key), [row]);
  assert.deepEqual(next.of(peer.key, peer.key), []);
  assert.equal(next.picture(row.digest!), picture);
  next.keep(me.key, new Set());
  book.open();
  assert.deepEqual([book.rows.size, book.picture(row.digest!)], [0, undefined]);
  assert.deepEqual([...book.ties.values()], [tie]);
});

test('the last room in the book belongs to whoever reserved it, and a full book still knows its own ties', (t) => {
  const { dir } = root(t);
  const me = identity();
  const device = identity();
  const tie = finishTie(halfTie(device, row.key, me.key, device.deviceId), me.signed)!;
  const other = (id: string) => ({ ...tie, byPerson: id });
  const book = new Book(path.join(dir, 'rows'));
  for (let i = 1; i < MAX_TIES; i++) assert.ok(book.add(other(String(i))));
  const release = book.reserve(tie);
  assert.ok(release);
  assert.equal(book.reserve(other('late')), undefined, 'two taps cannot share the last room');
  assert.equal(book.add(other('late')), false, 'nor does a tie from another device take it');
  assert.ok(book.add(tie));
  release();
  assert.equal(book.ties.size, MAX_TIES);
  assert.equal(book.reserve(other('late')), undefined);
  assert.ok(book.reserve(tie), 'the same device again needs no more room');
  const spare = new Book(path.join(dir, 'spare'));
  for (let i = 1; i < MAX_TIES; i++) spare.add(other(String(i)));
  spare.reserve(tie)!();
  assert.ok(spare.add(other('late')), 'a load that came to nothing gives its room back');
});

/** A speaker and the wire as far as the company exchange sees it. Only the laptop has a line. */
async function desk(t: TestContext, junior = false) {
  const { office, laptop } = await (junior ? people(t, ['laptop'], ['office', 'laptop']) : people(t, ['office'], ['laptop', 'office'])) as Record<'office' | 'laptop', Pc>;
  const { app, dataDir } = profile(t);
  const own = new OwnDevices();
  const { time, pass } = net();
  const calls: Array<{ key: string; kind: string; body: unknown }> = [];
  let line: string | undefined = 'a'.repeat(22);
  const away = new Set<string>();
  const cards: Record<string, { name: string; kind: 'pc' }> = { [laptop.me]: { name: 'Laptop', kind: 'pc' } };
  const links = {
    online: (key: string) => !!line && !away.has(key),
    companyNonce: () => line, // even an unknown device would get through if the membership check went
    send: (key: string, kind: string, body: unknown) => { calls.push({ key, kind, body }); return true; },
    ask: async () => ({ body: { [row.digest!]: picture } }),
  } as unknown as Links;
  const store = office.store;
  const myId = { links, sign: (data: Uint8Array) => office.speaker.sign(data) };
  own.attach({ app, timers: time.timers, look: () => store.look(), blocks: () => false, kept: () => ({ cards }), links: () => links });
  const rows = new PersonCompanies({ own, timers: time.timers, person: ANNA, app, store, myId, identity: identity() });
  t.after(() => { rows.stop(); own.close(); });
  const tell = (body: unknown, from = laptop.me) => own.kinds.of('companies')!({ from, body, ask: false });
  const words = () => calls.filter(({ kind }) => kind === 'companies').map(({ body }) => said(body)!.rows.map(({ key }) => key));
  const change = (next?: string) => { line = next; own.noted(); };
  return { rows, tell, words, calls, office, own, laptop, pass, change, dataDir, app, time, away, cards };
}

test('a company that just began goes once, only after both listed; ties only when both hold it on this very line', async (t) => {
  const { rows, tell, words, calls, office, laptop, pass, change, dataDir } = await desk(t);
  change();
  await pass(ROUND_MS);
  assert.deepEqual(words(), []);
  change('s'.repeat(22));
  await pass(ROUND_MS);
  assert.deepEqual(words(), [[]]);
  const key = held(dataDir);
  companyBegins({ personCompanies: rows });
  assert.equal(fs.existsSync(path.join(office.store.companies, digestOf(key) + '.half')), true, 'the home published its half now');
  companyBegins({ personCompanies: rows });
  await pass(ROUND_MS * 2);
  assert.deepEqual(words(), [[], [key]]);
  assert.equal(rows.ties(key)[0]?.person, office.me);
  assert.equal(calls.some(({ kind }) => kind === 'ties'), false);
  tell({ n, rows: [] });
  await pass(ROUND_MS);
  assert.equal(calls.some(({ kind }) => kind === 'ties'), false, 'the other one has not said that it is in it');
  tell({ n, rows: [{ key, name: 'Both', state: 'here' }] });
  await pass(ROUND_MS);
  assert.deepEqual(calls.at(-1), { kind: 'ties', key: laptop.me, body: rows.ties(key) });
  assert.deepEqual(rows.menu(), []);
  assert.equal(rows.theirs(laptop.me), n);
  change('t'.repeat(22));
  assert.equal(rows.theirs(laptop.me), undefined);
  assert.equal(rows.nonce(laptop.me), undefined);
  await pass(ROUND_MS);
  assert.deepEqual(words(), [[], [key], [key]]);
  assert.equal(calls.filter(({ kind }) => kind === 'ties').length, 1, 'nothing based on an old list of companies');
});

test('another window reads availability from the speaker, and a new snapshot replaces the older-app hint', async (t) => {
  const { rows, app, time, change, office, laptop, pass, tell } = await desk(t);
  const own = new OwnDevices();
  const store = office.store;
  own.attach({ app, timers: time.timers, look: () => store.look(), blocks: () => false, kept: () => ({ cards: {} }), links: () => undefined });
  const reader = new PersonCompanies({ own, timers: time.timers, person: ANNA, app, store,
    myId: { links: undefined, sign: () => assert.fail() } });
  t.after(() => { reader.stop(); own.close(); });
  await pass(4 * ROUND_MS);
  assert.deepEqual(rows.older(), ['Laptop']);
  tell({ n, rows: [row] });
  assert.deepEqual(rows.older(), []);
  assert.equal(reader.menu()[0]?.off, undefined);
  assert.ok(reader.holders(row.key).some((item) => item.key === laptop.me));
  change();
  await pass(ROUND_MS);
  assert.equal(reader.menu()[0]?.off, true);
});

test('an add from before My ID keeps its row and its Stop; one by My ID keeps the devices it comes from, also when they are off', async (t) => {
  const { rows, tell, app, change, pass } = await desk(t);
  tell({ n, rows: [row] });
  const id = 'company-2';
  const dir = folder({ ...app.companies, close: [] }, id, ANNA);
  const file = path.join(dir, '.local-profile.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), start: 'join' }));
  const mark = { key: row.key, from: 'first', operation: 'a'.repeat(32) };
  writeFollowMark(dir, mark);
  assert.ok(loadRows(app, [])[0]?.load?.operation, 'the older tile can stop it');
  assert.deepEqual(rows.menu(), []);
  writeFollowMark(dir, { ...mark, person: identity().key });
  const shown = () => rows.menu().map(({ on, off, load }) => ({ on, off, id: load?.id, person: load?.person, stop: !!load?.operation }));
  assert.deepEqual(shown(), [{ on: 'Laptop', off: undefined, id, person: true, stop: true }]);
  change();
  await pass(ROUND_MS);
  assert.deepEqual(shown(), [{ on: 'Laptop', off: true, id, person: true, stop: true }]);
  change('b'.repeat(22));
  tell({ n, rows: [] });
  assert.deepEqual(shown(), [{ on: '', off: true, id, person: true, stop: true }], 'nobody has it any more: Stop stays');
});

test('a refused tap, then the ordinary way in: the company is here, so the folder of the tap shows no row', async (t) => {
  const { rows, tell, app, dataDir } = await desk(t);
  const dir = folder({ ...app.companies, close: [] }, 'company-2', ANNA);
  const file = path.join(dir, '.local-profile.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), start: 'join' }));
  const tapped = (key: string) => {
    writeFollowMark(dir, { key, from: 'first', operation: 'a'.repeat(32), person: identity().key });
    tell({ n, rows: [{ ...row, key }] });
    return rows.menu().map((shown) => [shown.key, shown.load?.stage]);
  };
  const key = held(dataDir);
  assert.deepEqual(tapped(row.key), [[row.key, 'asking']], 'a company that is not here');
  assert.deepEqual(tapped(key), []);
  using db = new DatabaseSync(path.join(dir, DB_FILE));
  db.exec('CREATE TABLE kv(ns TEXT, key TEXT, value TEXT)');
  const put = db.prepare("INSERT INTO kv VALUES('company', ?, ?)");
  put.run('key', JSON.stringify({ pub: key }));
  put.run('joining', JSON.stringify({ company: key }));
  assert.deepEqual(tapped(key), [[key, 'filling']], 'its data is arriving: Stop stays');
});

test('two devices have it: one row, an online one is named first; offline only when both are', async (t) => {
  const { rows, tell, office, laptop, own, pass, away, cards } = await desk(t);
  const tablet = await pc(t, 'tablet');
  assert.equal(await joins(tablet, office), 'in');
  cards[tablet.me] = { name: 'Tablet', kind: 'pc' };
  own.noted();
  for (const from of [laptop.me, tablet.me]) tell({ n, rows: [{ ...row, digest: undefined }] }, from);
  const shown = () => rows.menu().map(({ on, also, off }) => [on, ...also ?? [], off ? 'off' : 'on']);
  const look = async (...gone: string[]) => { away.clear(); for (const key of gone) away.add(key); own.noted(); await pass(ROUND_MS); };
  await look(laptop.me);
  assert.deepEqual(shown(), [['Tablet', 'Laptop', 'on']]);
  await look(tablet.me);
  assert.deepEqual(shown(), [['Laptop', 'Tablet', 'on']]);
  await look(laptop.me, tablet.me);
  assert.deepEqual(shown().map((names) => names.toSorted()), [['Laptop', 'Tablet', 'off']]);
});

test('a stranger has no line here; replacement and removal take away a peer’s rows, also from disk', async (t) => {
  const { rows, tell, words, office, laptop, own, pass, change, dataDir } = await desk(t);
  const stranger = identity().key;
  tell({ n, rows: [row] }, stranger);
  assert.equal(rows.theirs(stranger), undefined);
  assert.deepEqual(rows.menu(), []);
  tell({ n, rows: [row] }); // before the first timer
  assert.deepEqual(rows.menu().map(({ name }) => name), [row.name]);
  await pass(ROUND_MS);
  assert.deepEqual(rows.menu(), [{ key: row.key, name: row.name, icon: picture, on: 'Laptop' }]);
  tell({ n, rows: [] });
  assert.deepEqual(rows.menu(), []);
  tell({ n, rows: [{ ...row, state: 'loading' }] });
  assert.deepEqual(rows.menu(), []);
  tell({ n, rows: [row] });
  change();
  await pass(ROUND_MS);
  assert.equal(rows.menu()[0]?.off, true, 'the last good rows stay while the peer is away');
  change('b'.repeat(22));
  removes(office, laptop.me);
  own.noted();
  assert.deepEqual(rows.menu(), []);
  held(dataDir);
  tell({ n, rows: [row] });
  assert.equal(rows.theirs(laptop.me), undefined, 'a removed sender cannot set the challenge');
  await pass(ROUND_MS);
  assert.deepEqual(words(), [[]], 'not one more snapshot after removal');
  const next = new Book(office.store.companies);
  next.open();
  assert.equal(next.rows.size, 0);
  assert.equal(next.picture(row.digest!), undefined);
});

test('removed here: the last rows and pictures go, even before the next round', async (t) => {
  const { office, laptop, pass, own, rows, tell } = await desk(t, true);
  tell({ n, rows: [row] });
  await pass(ROUND_MS);
  assert.equal(rows.menu()[0]?.icon, picture);
  removes(laptop, office.me);
  meet(laptop, office);
  assert.equal(office.is, 'out');
  own.noted();
  assert.deepEqual(rows.menu(), []);
  await pass(1);
  const next = new Book(office.store.companies);
  next.open();
  assert.equal(next.rows.size, 0);
  assert.equal(next.picture(row.digest!), undefined);
});

test('after laptop joins office by My ID, both offer their separate company, for a member and a second CEO', async (t) => {
  const office = profile(t);
  const laptop = profile(t);
  // Before these PCs meet, each company has its own CEO and this person as its second human.
  function separate(dir: string, role: 'member' | 'ceo') {
    const key = identity().key;
    const db = company({ self: first, pcs: [{ id: first, name: 'PC', personId: 'per_anna0001' }], phones: [] });
    try {
      db.run("UPDATE people SET scopes = json_set(scopes, '$.role', ?) WHERE id = 'per_anna0001'", [role]);
      db.run("INSERT INTO kv VALUES ('company', 'key', ?, 1)", [JSON.stringify({ pub: key })]);
      const mine = selfNumbers(db)!.user;
      const users = userEntries(db, undefined, mine);
      assert.equal(users.find(({ n }) => n === mine)?.role, role);
      assert.equal(users.filter((user) => user.role === 'ceo').length, role === 'ceo' ? 2 : 1);
      db.run('VACUUM INTO ?', [path.join(dir, DB_FILE)]);
      return key;
    } finally { db.close(); }
  }
  const a = separate(office.dataDir, 'member');
  const b = separate(laptop.dataDir, 'ceo');
  const pcs = await people(t, ['office'], ['laptop', 'office']);
  const wire = net();
  function open(pc: Pc, { app }: ReturnType<typeof profile>) {
    const { store } = pc;
    const own = new OwnDevices();
    const { links, on } = site(t, wire, pc, own.kinds);
    const timers = wire.time.timers;
    own.attach({ app, timers, look: () => store.look(), blocks: () => false, kept: () => ({ cards: {} }), links: () => links });
    on.noted = () => own.noted();
    const myId = { links, sign: (data: Uint8Array) => pc.speaker.sign(data) };
    const rows = new PersonCompanies({ own, timers, person: ANNA, app, store, myId, identity: identity() });
    t.after(() => { rows.stop(); own.close(); });
    return { links, menu: () => rows.menu().map(({ key, off }) => [key, !!off]) };
  }
  const left = open(pcs.office!, office);
  const right = open(pcs.laptop!, laptop);
  assert.deepEqual([left.menu(), right.menu()], [[], []]);
  left.links.reach();
  right.links.reach();
  await wire.pass(10 * ROUND_MS);
  assert.deepEqual(left.menu(), [[b, false]]);
  assert.deepEqual(right.menu(), [[a, false]]);
});

test('a device just linked hears who the person is, without any company; a thumbnail saved later is no newer name', async (t) => {
  const { app, pass, calls, laptop, own } = await desk(t);
  const face = 'data:image/jpeg;base64,QQ==';
  const heard = () => calls.filter(({ kind }) => kind === 'companies').map(({ key, body }) => {
    assert.equal(key, laptop.me, 'only the person\'s own device');
    return (body as { profile?: { name: string; at: number; digest?: string } }).profile;
  });
  await pass(ROUND_MS);
  assert.deepEqual(heard(), [{ name: 'Test', at: UNDATED }], 'the name this PC shows, though nobody saved it as a profile');
  saveProfile(app, 'Test', face, 'f'.repeat(64));
  await pass(ROUND_MS);
  const digest = digestOf(face);
  assert.deepEqual(heard().at(-1), { name: 'Test', at: UNDATED, digest });
  const ask = (from: string) => own.kinds.of('pictures')!({ from, body: { digests: [digest] }, ask: true });
  assert.deepEqual(await ask(laptop.me), { [digest]: face });
  assert.equal(await ask(identity().key), undefined, 'nobody else gets the picture');

  const before = Date.now();
  saveProfile(app, 'Alex River');
  await pass(ROUND_MS);
  const { at } = heard().at(-1)!;
  assert.ok(at >= before);
  assert.deepEqual(heard().at(-1), { name: 'Alex River', at, digest });
  saveProfile(app, 'Alex River', null);
  await pass(ROUND_MS);
  assert.deepEqual(heard().at(-1), { name: 'Alex River', at });
  saveProfile(app, 'Alex');
  await pass(ROUND_MS);
  assert.ok(heard().at(-1)!.at > at, 'a new name is always the later one');
});

test('another user of this PC, or one without a name, is not said', (t) => {
  const { dataDir, app } = profile(t);
  assert.equal(cardHere(app, BEN, new Map()), undefined);
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ profile: { name: ' ' } }));
  assert.equal(cardHere(app, ANNA, new Map()), undefined);
});
