// A PC that several users share (runtime/root/local-users.ts sameUser), where a company comes to it: "Add to this device"
// (remote/profile-pc.ts), a join and the look before it (remote/already-here.ts, rpc/handlers/remote.ts). Each user's folders
// are used for that user only, and what somebody reads names nothing of another one. One person whose companies carry
// different profile ids (root/person.ts) stays one person throughout.
// Owns: made-up PCs (account-rig.ts) with Kim added to the Laptop, and one with made-up codes. Never: a real company or code.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { LOCAL_USERS_ON } from '../../../src/shared/model/local-user-picker.ts';
import { RUNTIME_FILE } from '../../../src/shared/model/companies.ts';
import { validRemoteId } from '../../../src/shared/model/remote.ts';
import { alreadyHere, alreadyHereText, WITH_ANOTHER_USER } from '../../../src/runtime/remote/already-here.ts';
import { freeLock, lockOf, takeLock } from '../../../src/runtime/remote/follow-lock.ts';
import { addingSince, FOLLOW_FILE, NOT_ADDED } from '../../../src/runtime/remote/profile-pc.ts';
import { loadRows, stopLoad } from '../../../src/runtime/remote/load-rows.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { companiesOfUser, createLocalUser, usersApart } from '../../../src/runtime/root/local-users.ts';
import { bind, LEGACY, type App } from '../../../src/runtime/root/person.ts';
import { reserveLocalCompany, createForProfile, localProfile, profileEntries } from '../../../src/runtime/root/profiles.ts';
import { FIRST, handlers, hasMark, loopback, tmp, twoPcs } from './account-rig.ts';
import { CALLERS, sent, TRUST } from './rig.ts';

/** The switch for several users on one PC, as the app would have it, for one test. */
function apart(t: TestContext, on: boolean): void {
  usersApart.on = on;
  t.after(() => { usersApart.on = LOCAL_USERS_ON; });
}

/** Whose company-2 is: Kim's, or the person's own – with the id of their first company, or with another one as an old company has. */
type Whose = 'Kim' | 'same id' | 'another id';

/** The Laptop of the person whose Desk offers company `b`, with Kim added to it and one more folder, company-2. */
async function laptop(label: string, whose: Whose) {
  const { two, a2Dir, b } = await twoPcs(label);
  const app = two.app(a2Dir);
  const kim = createLocalUser(app, 'Kim').id;
  const dir = two.dir('company-2');
  if (whose === 'Kim') reserveLocalCompany(app, kim, { company: 'Kims' });
  else if (whose === 'same id') createForProfile(app, profileEntries(app, listCompanies(app)), { start: 'join', profileId: localProfile(app)!.id });
  else { mkdirSync(dir, { recursive: true }); bind(dir, { id: randomUUID(), storeId: LEGACY, start: 'join' }); }
  const { keys } = two as unknown as { keys: Map<string, string> };
  const { deps } = two.offers(a2Dir) as unknown as { deps: { read(dir: string): string | null | undefined } };
  const { read } = deps;
  return {
    app, two, b, dir,
    add: () => two.offers(a2Dir).addHere(b),
    /** An add of `b` that broke off left this folder. */
    marked: () => writeFileSync(path.join(dir, FOLLOW_FILE), JSON.stringify({ key: b, from: FIRST })),
    /** The company `b` is in this folder from now on. */
    holds: () => { keys.set(dir, b); },
    /** Runs `work` once the add has begun, before it looks which companies are here. */
    whenBegun: (work: () => void) => {
      let due = true;
      deps.read = (at) => {
        if (due && addingSince(app, b) !== undefined) { due = false; work(); }
        return read(at);
      };
    },
    started: () => two.opened.map((input) => (input as { id: string }).id),
  };
}

test('a folder made for one user is not used for another one\'s add: it stays as it is, and the company gets a folder of its own', async (t) => {
  apart(t, true);
  const { app, two, dir, add, marked, started } = await laptop('apart-folder', 'Kim');
  marked();
  assert.deepEqual(await add(), { ok: true, id: 'company-3' });
  assert.deepEqual(started(), ['company-3']);
  assert(existsSync(path.join(dir, FOLLOW_FILE)) && !hasMark(two, 'company-2'));
  assert.deepEqual(companiesOfUser(app).map((entry) => entry.id), [null, 'company-3']);
  assert.deepEqual(companiesOfUser(two.app(dir)).map((entry) => entry.id), ['company-2']);
});

test('the folder of an add that broke off is used again for the same profile with either picker setting', async (t) => {
  for (const on of [true, false]) {
    apart(t, on);
    const { add, marked, started } = await laptop(`apart-again-${on}`, 'same id');
    marked();
    assert.deepEqual(await add(), { ok: true, id: 'company-2' });
    assert.deepEqual(started(), ['company-2']);
  }
});

for (const on of [false, true]) {
  test(`a different registered user's reservation cannot be stopped or reused (picker ${on})`, async (t) => {
    apart(t, on);
    const { app, two, b, dir, add, started } = await laptop(`apart-load-${on}`, 'Kim');
    const file = path.join(dir, FOLLOW_FILE);
    const mark = JSON.stringify({ key: b, from: FIRST, operation: randomBytes(16).toString('hex') });
    writeFileSync(file, mark);
    const own = loadRows(two.app(dir), [])[0]?.load;
    assert.ok(own?.operation);
    assert.deepEqual(loadRows(app, []), []);
    let touched = false;
    const called = async () => { touched = true; };
    await assert.rejects(stopLoad(app, own.id, b, own.operation, called, called), { code: 'conflict' });
    assert.equal(touched, false);
    assert.deepEqual(await add(), { ok: true, id: 'company-3' });
    assert.deepEqual(started(), ['company-3']);
    assert.ok(readFileSync(file, 'utf8') === mark);
  });
}

test('one person with two different profile ids: adding goes the same way whether or not somebody else uses the PC too', async (t) => {
  const ways = [];
  for (const on of [false, true]) {
    apart(t, on);
    const { app, add, marked, started } = await laptop(`apart-ids-${on}`, 'another id');
    marked();
    assert.equal(loadRows(app, [])[0]?.load?.id, 'company-2');
    loopback.before = (method) => { if (method === 'profiles.followPc') throw new Error('interrupted'); };
    try { await assert.rejects(add(), { code: 'unavailable' }); } finally { loopback.before = undefined; }
    const then = await add();
    await assert.rejects(add(), { code: 'not_found' }, 'already here');
    ways.push({ then, started: started(), here: listCompanies(app).map((entry) => entry.id), theirs: companiesOfUser(app).map((entry) => entry.id) });
  }
  assert.deepEqual(ways[1], ways[0]);
  assert.deepEqual(ways[0]!.started, ['company-2'], 'the folder made for it before is theirs');
  assert.deepEqual(ways[0]!.then, { ok: true, id: 'company-2' });
  assert.deepEqual(ways[0]!.here, [null, 'company-2'], 'no replacement folder');
});

for (const [whose, on, answer] of [['Kim', true, 'told'], ['Kim', false, 'company-2'], ['same id', true, 'company-2'], ['another id', true, 'company-2']] as const) {
  test(`a tap that waited for a running add gets the folder only of its own user (${whose}, ${on ? 'on' : 'off'})`, async (t) => {
    apart(t, on);
    const { two, b, add, holds } = await laptop(`apart-wait-${whose.replace(' ', '-')}-${on}`, whose);
    const lock = lockOf(two.companies.dir, b);
    assert(takeLock(lock));
    const tapped = add();
    holds();
    freeLock(lock);
    if (answer === 'told') await assert.rejects(tapped, { code: 'conflict', message: WITH_ANOTHER_USER, details: { anotherUser: true } });
    else assert.deepEqual(await tapped, { ok: true, id: answer });
    assert.deepEqual(two.opened, []);
  });
}

for (const [whose, on, told] of [
  ['Kim', true, { code: 'conflict', message: WITH_ANOTHER_USER, details: { anotherUser: true } }],
  ['Kim', false, { code: 'unavailable', message: NOT_ADDED }],
  ['another id', true, { code: 'unavailable', message: NOT_ADDED }],
] as const) {
  test(`the company comes to this PC as its add begins: no second copy, and the words fit whose it is (${whose}, ${on ? 'on' : 'off'})`, async (t) => {
    apart(t, on);
    const { app, two, add, holds, whenBegun } = await laptop(`apart-held-${whose.replace(' ', '-')}-${on}`, whose);
    whenBegun(holds);
    await assert.rejects(add(), told);
    assert.deepEqual(two.opened, []);
    assert.deepEqual(listCompanies(app).map((entry) => entry.id), [null, 'company-2']);
  });
}

test('an add answers with the words about another user only for its own refusal, whatever another error says', async (t) => {
  apart(t, true);
  const { two, add, whenBegun } = await laptop('apart-mark', 'Kim');
  whenBegun(() => { throw new WorkforceError('conflict', WITH_ANOTHER_USER); });
  await assert.rejects(add(), { code: 'unavailable', message: NOT_ADDED });
  assert.deepEqual(two.opened, []);
});

/** One PC: Lou's first company, one more of Lou's with an id of its own (company-2), and Kim's (company-3). */
function pc() {
  const first = path.join(mkdtempSync(path.join(tmp, 'codes-')), 'Autark');
  const dir = first + ' Companies';
  const at = (id: string | null): App => ({ companies: { first, dir }, dataDir: id === null ? first : path.join(dir, id) });
  const named = (id: string | null, company: string, name: string) => writeFileSync(path.join(at(id).dataDir, 'settings.json'), JSON.stringify({ profile: { name, company } }));
  for (const id of [null, 'company-2']) {
    mkdirSync(at(id).dataDir, { recursive: true });
    bind(at(id).dataDir, { id: randomUUID(), storeId: LEGACY });
  }
  named(null, 'Workshop', 'Lou');
  named('company-2', 'Side Shop', 'Lou');
  assert.equal(reserveLocalCompany(at(null), createLocalUser(at(null), 'Kim').id, { company: 'Harbour Cafe' }), 'company-3');
  named('company-3', 'Harbour Cafe', 'Kim');
  return { at, named };
}

/** From which company, which one is meant, and its name; `other`: it is another user's. */
const LOOKS = [
  { from: null, to: 'company-2', name: 'Side Shop', other: false },
  { from: 'company-2', to: null, name: 'Workshop', other: false },
  { from: null, to: 'company-3', name: 'Harbour Cafe', other: true },
  { from: 'company-3', to: null, name: 'Workshop', other: true },
  { from: 'company-3', to: 'company-2', name: 'Side Shop', other: true },
] as const;

test('what a person reads about another user\'s company helps them and names neither the company nor the user', () => {
  assert.doesNotMatch(WITH_ANOTHER_USER, /Lou|Kim|Workshop|Side Shop|Harbour|menu|remove/i);
  assert.match(WITH_ANOTHER_USER, /already on this PC.*another device/);
});

test('a join of a company that is on this PC: the own one is named, also under another profile id, another user\'s is not', (t) => {
  apart(t, true);
  const { at } = pc();
  for (const { from, to, name, other } of LOOKS) {
    const read = (dir: string) => (dir === at(to).dataDir ? 'the-company' : undefined);
    usersApart.on = true;
    assert.equal(alreadyHere(at(from), 'the-company', read), other ? WITH_ANOTHER_USER : alreadyHereText(name));
    assert.equal(alreadyHere(at(from), 'another-company', read), undefined);
    usersApart.on = false;
    assert.equal(alreadyHere(at(from), 'the-company', read), alreadyHereText(name), 'switched off, as before');
  }
});

test('the own company is named as its user\'s menu names it: told apart from their others of that name, not from another user\'s', (t) => {
  const { at, named } = pc();
  const told = (from: string | null, to: string | null) => alreadyHere(at(from), 'the-company', (dir) => (dir === at(to).dataDir ? 'the-company' : undefined));
  const apartFromOthers = /\(Side Shop \((created|made) [^)]+\)\)/;
  named('company-3', 'Side Shop', 'Kim');
  apart(t, false);
  assert.match(told(null, 'company-2')!, apartFromOthers, 'switched off, as before');
  apart(t, true);
  assert.equal(told(null, 'company-2'), alreadyHereText('Side Shop'));
  named(null, 'Side Shop', 'Lou');
  assert.match(told(null, 'company-2')!, apartFromOthers);
  assert.match(told('company-2', null)!, apartFromOthers);
  assert.notEqual(told(null, 'company-2'), told('company-2', null));
});

test('the code of a company running on this PC: the own one is named, also under another profile id, another user\'s is not, and its folder only to the person at this PC', async (t) => {
  const valid = Array.from({ length: 10 }, (_, i) => String(300_000_000 + i)).filter(validRemoteId)[0]!;
  const server = createServer((_req, res) => { res.end(JSON.stringify({ id: 1, result: { sameCompany: true } })); /* asked with the code (remote.qr), it says so itself */ });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  for (const on of [true, false]) {
    apart(t, on);
    for (const { from, to, name, other } of LOOKS) {
      const { at } = pc();
      writeFileSync(path.join(at(to).dataDir, RUNTIME_FILE), JSON.stringify({ port, token: 'test', pid: process.pid }));
      const looked: string[] = [];
      for (const { who, here, scope } of CALLERS) {
        const told = await Promise.resolve(handlers.get('remote.find')!.handler({ code: valid } as never, {
          scope, signal: new AbortController().signal, services: { host: { app: at(from) }, ...TRUST },
          extras: { remote: { keyReady: async () => true, ids: () => ({}), find: async (code: string) => { looked.push(code); } } },
        } as never)).then(() => assert.fail('found'), sent);
        assert.deepEqual(told, {
          code: 'conflict',
          message: on && other ? WITH_ANOTHER_USER : `${name} is on this PC already. Open it from the menu at the company name.`,
          ...(here || !on || !other ? { details: { heldBy: to } } : {}),
        }, `${who}, from ${from} to ${to}, ${on ? 'on' : 'off'}`);
      }
      assert.deepEqual(looked, [], 'nobody is asked');
    }
  }
});
