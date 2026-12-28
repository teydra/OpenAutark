// CEO 21.12.2026: a company once per PC (remote/already-here.ts). A join of a company another company folder here holds
// already is refused – before anything is sent to its devices, and again when its answer comes; a removed folder, this
// very folder and another company's key do not stop it; nor does a copy whose device was removed from that company (5.1.19).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { alreadyHere, alreadyHereText, storedCompanyKey } from '../../../src/runtime/remote/already-here.ts';
import { heldKey, offeredKey, storedKey } from '../../../src/runtime/remote/company-keys.ts';
import { acceptOn, World, settle } from './rig.ts';

/** A PC's company folders in a temp dir: the first one and "<first> Companies/<id>". */
function pc() {
  const root = mkdtempSync(path.join(tmpdir(), 'already-here-'));
  const first = path.join(root, 'Autark');
  const dir = path.join(root, 'Autark Companies');
  mkdirSync(first, { recursive: true });
  mkdirSync(dir, { recursive: true });
  const folder = (id: string | null) => (id === null ? first : path.join(dir, id));
  /** A company folder whose db stores the company key `pub` (as company/keys.ts keeps it) and the profile's name. */
  const company = (id: string | null, pub: string | undefined, name: string) => {
    const at = folder(id);
    mkdirSync(at, { recursive: true });
    writeFileSync(path.join(at, 'settings.json'), JSON.stringify({ profile: { company: name } }));
    const db = new DatabaseSync(path.join(at, 'workforce.db'));
    db.exec('CREATE TABLE kv (ns TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (ns, key)) STRICT');
    if (pub) db.prepare('INSERT INTO kv VALUES (?, ?, ?, ?)').run('company', 'key', JSON.stringify({ pub, cipher: 'sealed', gen: 0, madeAt: 1 }), 1);
    db.close();
    return at;
  };
  const app = (here: string | null) => ({ dataDir: folder(here), companies: { first, dir } });
  return { root, folder, company, app, done: () => rmSync(root, { recursive: true, force: true }) };
}

test('a pending Company ID prevents a duplicate but is offered only after confirmation', () => {
  const p = pc();
  try {
    const key = 'rNzISU1Fj0SnqqwdaoTsYk2u6IQ22yribme6ZFoQYig';
    const dir = p.company(null, key, 'Example');
    assert.deepEqual(offeredKey(dir), { key }, 'existing company');
    const mark = (confirmed: boolean) => {
      using db = new DatabaseSync(path.join(dir, 'workforce.db'));
      const row = { pub: key, cipher: 'sealed', gen: 0, madeAt: 1, shifted: true, ...(confirmed && { confirmed }) };
      db.prepare("UPDATE kv SET value = ? WHERE ns = 'company' AND key = 'key'").run(JSON.stringify(row));
    };
    mark(false);
    assert.equal(heldKey(dir), key);
    assert.equal(offeredKey(dir), undefined);
    mark(true);
    assert.deepEqual(offeredKey(dir), { key, shifted: true });
  } finally { p.done(); }
});

test('another folder with the same company key: refused, named as the menu names it; a different key is let through', () => {
  const p = pc();
  try {
    p.company(null, 'key-teydra', 'Teydra Lab');
    p.company('company-4', 'key-orenda', 'ORENDA Nachfolge GmbH');
    p.company('company-5', undefined, ''); // the fresh folder that asks to join
    assert.equal(storedCompanyKey(p.folder('company-4')), 'key-orenda', 'the public half is read from the stored key row');
    assert.equal(alreadyHere(p.app('company-5'), 'key-orenda'), alreadyHereText('ORENDA Nachfolge GmbH'));
    assert.equal(alreadyHere(p.app('company-5'), 'key-orenda'), 'This company is already on this PC (ORENDA Nachfolge GmbH). Open it there; to join it again, remove that copy first.');
    assert.equal(alreadyHere(p.app('company-5'), 'key-other'), undefined, 'a company not on this PC');
    assert.equal(alreadyHere(p.app('company-5'), 'key-teydra'), alreadyHereText('Teydra Lab'), 'the first folder counts too');
  } finally { p.done(); }
});

test('a removed folder and this very folder do not count; a folder without a readable db neither', () => {
  const p = pc();
  try {
    p.company(null, 'key-teydra', 'Teydra Lab');
    const gone = p.company('company-4', 'key-orenda', 'ORENDA Nachfolge GmbH');
    writeFileSync(path.join(gone, REMOVED_FILE), JSON.stringify({ at: 1 }));
    p.company('company-5', 'key-orenda', 'ORENDA Nachfolge GmbH');
    assert.equal(alreadyHere(p.app('company-5'), 'key-orenda'), undefined, 'the removed copy does not count, nor this folder (a join again after a reset)');
    mkdirSync(p.folder('company-6'));
    writeFileSync(path.join(p.folder('company-6'), 'settings.json'), '{}');
    assert.equal(storedCompanyKey(p.folder('company-6')), undefined, 'no db: no key, nothing thrown');
    assert.equal(alreadyHere(p.app('company-6'), 'key-other'), undefined);
    assert.equal(alreadyHere({ dataDir: p.folder('company-5') }, 'key-orenda'), undefined, 'no other companies known (headless, a test profile)');
  } finally { p.done(); }
});

test('a copy whose device was removed from the company does not stop a join: the folder still has its key, but this PC is not in it', () => {
  const p = pc();
  try {
    p.company('company-4', 'key-orenda', 'ORENDA Nachfolge GmbH');
    p.company('company-5', undefined, '');
    const db = new DatabaseSync(path.join(p.folder('company-4'), 'workforce.db'));
    const mark = (value: string | undefined) => { if (value) db.prepare('INSERT INTO kv VALUES (?, ?, ?, ?)').run('company', 'removed-here', value, 1); else db.exec("DELETE FROM kv WHERE key = 'removed-here'"); };
    mark(JSON.stringify({ key: 'this-device', at: 1, by: 'another-device' }));
    assert.equal(alreadyHere(p.app('company-5'), 'key-orenda'), undefined);
    assert.equal(storedCompanyKey(p.folder('company-4')), undefined, 'not a company of this PC');
    assert.equal(storedKey(p.folder('company-4')), 'key-orenda', 'the folder is not taken for an empty one');
    mark(undefined);
    assert.equal(alreadyHere(p.app('company-5'), 'key-orenda'), alreadyHereText('ORENDA Nachfolge GmbH'), 'added again: it counts');
    db.close();
  } finally { p.done(); }
});

test('Enter a code: a company already on this PC is refused with one line and nothing sent to its devices', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  const pub = a.company.keys.pub()!;
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false, alreadyHere: (key) => (key === pub ? alreadyHereText('Alpha Co') : undefined) });
  const sent: unknown[] = [];
  b.via = async (target, body) => { sent.push(body); return world.post(b, target, body); };
  await assert.rejects(b.remote.connect({ code: a.company.ids().companyId!, name: 'Bea' }), (error: Error & { code?: string }) => {
    assert.equal(error.message, 'This company is already on this PC (Alpha Co). Open it there; to join it again, remove that copy first.');
    assert.equal(error.code, 'conflict');
    return true;
  });
  await assert.rejects(b.remote.connect({ code: a.company.ids().myId! }), /already on this PC \(Alpha Co\)/, 'a My ID of that company too');
  await assert.rejects(b.remote.connect({ code: a.company.ids().companyId!, agent: true }), /already on this PC/, 'an agent\'s devices.connect too');
  await settle();
  assert.deepEqual(sent, [], 'no request went out');
  assert.equal(a.remote.state().incoming.length, 0, 'the company shows nothing');
  assert.equal(b.remote.state().outgoing, undefined);
  assert.equal(b.company.keys.pub(), undefined, 'nothing of the company was taken');
});

test('"+" › Connect: the look before a new folder is made refuses a company already on this PC, a stopped copy too', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  const pub = a.company.keys.pub()!;
  const looked: string[] = [];
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false, alreadyHere: (key) => { looked.push(key); return key === pub ? alreadyHereText('Alpha Co') : undefined; } });
  await assert.rejects(b.remote.find(a.company.ids().companyId!), (error: Error & { code?: string }) => {
    assert.equal(error.message, 'This company is already on this PC (Alpha Co). Open it there; to join it again, remove that copy first.');
    assert.equal(error.code, 'conflict');
    return true;
  });
  assert.deepEqual(looked, [pub], 'the found company\'s key is looked at once');
  await settle();
  assert.equal(a.remote.state().incoming.length, 0, 'nobody was asked');
  const c = await world.add('Gamma', 'http://10.0.0.3:47812', { setUp: false, alreadyHere: () => undefined });
  await c.remote.find(a.company.ids().companyId!); // a company not on this PC: found, nothing refused
});

test('a different company on this PC lets the join go through as before', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false, alreadyHere: (key) => (key === 'another-company' ? alreadyHereText('Other') : undefined) });
  await world.ask(b, a.company.ids().companyId!, 'Bea');
  const row = a.remote.state().incoming[0];
  assert.ok(row, 'the request is shown on the company\'s device');
  await acceptOn(a, row.id);
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
  assert.equal(b.company.keys.pub(), a.company.keys.pub());
});

test('a copy that turned up while the request ran: its answer is not applied, nothing of it kept', async () => {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  let copy: string | undefined;
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false, alreadyHere: (key) => (key === copy ? alreadyHereText('Alpha Co') : undefined) });
  await world.ask(b, a.company.ids().companyId!, 'Bea');
  copy = a.company.keys.pub(); // another folder here joined Alpha meanwhile
  await acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  const out = b.remote.state().outgoing;
  assert.equal(out?.status, 'failed');
  assert.match(out?.reason ?? '', /This company is already on this PC \(Alpha Co\)\. Open it there; to join it again, remove that copy first\./);
  assert.equal(b.company.keys.pub(), undefined, 'the company key was not taken');
});
