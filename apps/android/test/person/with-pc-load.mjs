// The real check of "Add to this device" on Android: the phone's own code (PersonWithPc.java, on the JDK) taps a company of a PC, and the
// PC's own code answers: its My ID with its lines, the rows it tells (companies/start.ts), the holder of a tap (companies/holder.ts) with
// the real loopback call into the company, and the company that writes the place and signs it (company/rig.ts). They talk over a direct channel after the real
// meeting server introduces them. The JDK uses werift for the data channel.
//
// usage: node apps/android/test/person/with-pc-load.mjs <java> <classpath> [<repo>]   (as with-pc.mjs)
// Owns: these talks. Never: an external server, or a key, a grant or a list in what it prints.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { comesInByPhone, desktop, freePort, online, phone } from './with-pc-lib.mjs';

const { home, until } = await desktop('test/unit/person/homes.ts');
const { meetingServer } = await desktop('test/unit/person/meeting-server.ts');
const { ANNA, folder, root } = await desktop('test/unit/person/app.ts');
const { World } = await desktop('test/unit/company/rig.ts');
const { OwnDevices } = await desktop('src/runtime/person/own-devices.ts');
const { PersonCompanies } = await desktop('src/runtime/person/companies/start.ts');
const { Claims } = await desktop('src/runtime/person/companies/claims.ts');
const { Loads } = await desktop('src/runtime/person/companies/loads.ts');
const { LoadHolder } = await desktop('src/runtime/person/companies/holder.ts');
const { register } = await desktop('src/runtime/rpc/handlers/remote.ts');
const { HandlerTable } = await desktop('src/runtime/rpc/table.ts');
const { toErrorData } = await desktop('src/shared/errors.ts');
const { RUNTIME_FILE } = await desktop('src/shared/model/companies.ts');
const { DB_FILE } = await desktop('src/runtime/portability/backup.ts');

const timers = { set: (run, ms) => setTimeout(run, ms).unref(), clear: (timer) => clearTimeout(timer) };

/** A PC of the person with one company on it, as its app has them. `older`: an Autark that knows My ID and nothing of loading. */
async function pcWith(t, at, name, company, { older = false } = {}) {
  const place = root(t);
  mkdirSync(path.join(place.dir, '.profiles'));
  const dir = folder(place, null, ANNA);
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ profile: { name: 'Anna', company } }));
  const dev = await new World({ realNumbers: true }).add(name, 'http://127.0.0.1:7021');
  const key = dev.company.keys.pub();
  {
    using db = new DatabaseSync(path.join(dir, DB_FILE));
    db.exec('CREATE TABLE kv(ns TEXT, key TEXT, value TEXT)');
    db.prepare("INSERT INTO kv VALUES('company', 'key', ?)").run(JSON.stringify({ pub: key }));
  }
  const app = { dataDir: dir, companies: { first: place.first, dir: place.dir } };
  const own = new OwnDevices();
  const desk = await home(t, name, at, { kinds: own.kinds, changed: () => own.noted() });
  const store = desk.pc.store;
  const myId = {
    get links() { return desk.service.links; }, kept: () => desk.service.kept(),
    sign: (data) => desk.service.sign(data), holdLoad: (...all) => desk.service.holdLoad(...all),
  };
  own.attach({ app, timers, look: () => store.look(), kept: () => myId.kept(), links: () => myId.links });
  const pc = { desk, dev, key, company, calls: [], opened: 0, holder: undefined, before: async () => {} };
  if (!older) {
    const loads = new Loads(store, Date.now, () => {});
    const companies = new PersonCompanies({ own, timers, store, loads, myId, app, person: ANNA, identity: dev.identity });
    pc.holder = new LoadHolder({
      app, person: ANNA, own, store, myId, companies, claims: new Claims(store), loads, timers, changed() {},
      name: () => name, now: Date.now, open: async () => { pc.opened++; await pc.runs(); },
    });
    t.after(() => { pc.holder.stop(); companies.stop(); own.close(); });
  }
  const table = new HandlerTable();
  register(table);
  const ctx = { scope: { kind: 'owner' }, services: { host: { app }, loadHolder: pc.holder }, extras: { remote: dev.remote } };
  let server;
  /** The company's process ends. */
  pc.rests = () => {
    server?.close();
    server?.closeAllConnections();
    server = undefined;
    rmSync(path.join(dir, RUNTIME_FILE), { force: true });
  };
  /** The company's process, with the loopback door every company of a PC has. */
  pc.runs = async () => {
    const token = randomBytes(24).toString('hex');
    server = createServer((req, res) => {
      let text = '';
      req.on('data', (chunk) => { text += chunk; });
      req.on('end', async () => {
        const { method, params } = JSON.parse(text);
        pc.calls.push(method);
        try {
          assert.equal(req.headers.authorization, `Bearer ${token}`);
          await pc.before(method);
          res.end(JSON.stringify({ id: 1, result: await table.get(method).handler(params, ctx) }));
        } catch (error) { res.end(JSON.stringify({ id: 1, error: toErrorData(error) })); }
      });
    });
    await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
    writeFileSync(path.join(dir, RUNTIME_FILE), JSON.stringify({ port: server.address().port, token, pid: process.pid }));
  };
  pc.phones = () => dev.numbers.devices({ withRemoved: true }).filter((row) => row.kind === 'phone');
  pc.notices = () => pc.holder.view().loads;
  t.after(pc.rests);
  await pc.runs();
  return pc;
}

const rowOf = (mobile, key) => until('the phone shows the company', async () => (await mobile.ask('companies')).rows.find((row) => row.key === key), 20_000);

/** A phone that is the first device and has no company, and a PC with one that came in through it. */
async function both(t, more) {
  const at = await meetingServer(t);
  const mobile = phone(t, await freePort());
  await mobile.start(at.url);
  await mobile.ask('first');
  const pc = await pcWith(t, at, 'Desk', 'Teapots', more);
  await comesInByPhone(pc.desk, mobile, () => mobile.start(at.url));
  await online('the phone', mobile, 1);
  return { at, mobile, pc };
}

test('a phone without a company sees the PC\'s company, and one tap brings it even after signalling stops', { timeout: 120_000 }, async (t) => {
  const { at, mobile, pc } = await both(t);
  const row = await rowOf(mobile, pc.key);
  await at.close();
  assert.deepEqual([row.name, row.on, row.off], ['Teapots', 'Desk', undefined]);

  const answer = await mobile.ask('load', { key: pc.key });
  assert.equal(answer.ok, true);
  const given = await mobile.ask('given', { key: pc.key });
  const [place, ...more] = pc.phones();
  assert.ok(place && !more.length, 'one place in the company');
  assert.deepEqual([given.ref, given.member], [place.ref, true], 'the phone keeps the grant of that very place');
  await until('the PC hears that it arrived', () => pc.notices().some((one) => one.name === 'Pocket' && !one.unconfirmed));
  assert.equal((await mobile.ask('companies')).rows.length, 0, 'it is here now');
});

test('a company that rests is opened by the PC; nobody presses anything there', { timeout: 120_000 }, async (t) => {
  const { mobile, pc } = await both(t);
  await rowOf(mobile, pc.key);
  pc.rests();
  assert.equal((await mobile.ask('load', { key: pc.key })).ok, true);
  assert.equal(pc.opened, 1);
  assert.equal(pc.phones().length, 1);
});

/** The company takes its time with the hand-over: `on` lets it go on. */
function slow(pc) {
  let on, there;
  const reached = new Promise((done) => { there = done; }), wait = new Promise((done) => { on = done; });
  pc.before = async (method) => { if (method === 'profiles.handOver') { there(); await wait; pc.before = async () => {}; } };
  return { reached, on };
}
const arrives = (mobile, key) => until('the company is on the phone', async () => (await mobile.ask('given', { key })).ref, 40_000);

test('the app ends in the middle of a load: it comes when the app is there again, and there is one place', { timeout: 120_000 }, async (t) => {
  const { at, mobile, pc } = await both(t);
  await rowOf(mobile, pc.key);
  const { reached, on } = slow(pc);
  await mobile.ask('tap', { key: pc.key });
  await reached;
  await mobile.ask('end');
  on();
  await mobile.start(at.url);
  const ref = await arrives(mobile, pc.key);
  assert.deepEqual(pc.phones().map((row) => row.ref), [ref]);
});

test('the PC goes and comes back in the middle of a load: one tap was enough, and there is one place', { timeout: 120_000 }, async (t) => {
  const { mobile, pc } = await both(t);
  await rowOf(mobile, pc.key);
  const { reached, on } = slow(pc);
  await mobile.ask('tap', { key: pc.key });
  await reached;
  pc.desk.stop();
  on();
  await pc.desk.restart();
  const ref = await arrives(mobile, pc.key);
  assert.deepEqual(pc.phones().map((row) => row.ref), [ref]);
});

test('a PC with an older Autark: its companies cannot be seen, and the phone says whose', { timeout: 120_000 }, async (t) => {
  const { mobile } = await both(t, { older: true });
  const answer = await until('the phone knows it', async () => { const one = await mobile.ask('companies'); return one.older?.length && one; }, 20_000);
  assert.deepEqual([answer.rows, answer.older], [[], ['Desk']]);
});

test('a PC removed from My ID takes its companies with it, and a tap on one brings nothing', { timeout: 120_000 }, async (t) => {
  const { mobile, pc } = await both(t);
  await rowOf(mobile, pc.key);
  assert.deepEqual(await mobile.ask('remove', { key: pc.desk.pc.me, mine: [], asked: [] }), { ok: true });
  await until('the row is gone', async () => (await mobile.ask('companies')).rows.length === 0);
  assert.notEqual((await mobile.ask('load', { key: pc.key })).ok, true);
  assert.equal(pc.phones().length, 0);
});
