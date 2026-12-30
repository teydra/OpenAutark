// A new company asked for on a phone that cannot host one (remote/asked-company.ts): it becomes the asking person's and nobody
// else's, one ask makes one company however often it comes, and a line or link that is not this person's own makes nothing.
// Owns: these assertions only, on temporary PCs. Never: starts an app or reads the real data folders.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test, type TestContext } from 'node:test';
import { REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { ownDevices } from '../../../src/runtime/person/own-devices.ts';
import { createNodeHost } from '../../../src/runtime/host-node.ts';
import { createRuntime } from '../../../src/runtime/main.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { isSetUp } from '../../../src/runtime/devices/first-run.ts';
import { Onboarding } from '../../../src/runtime/onboarding/service.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { AskedCompanies, askOf, foundAsked } from '../../../src/runtime/remote/asked-company.ts';
import { createLocalUser, usersApart } from '../../../src/runtime/root/local-users.ts';
import { bind, bound } from '../../../src/runtime/root/person.ts';
import { ANNA, BEN, open, registers, root, type Root } from '../person/app.ts';

const switched = usersApart.on;
const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-asked-'));
after(() => { usersApart.on = switched; rmSync(tmp, { recursive: true, force: true }); });

const newId = () => randomBytes(16).toString('base64url');
const KEY = 'rNzISU1Fj0SnqqwdaoTsYk2u6IQ22yribme6ZFoQYig';
const tick = () => new Promise((done) => setTimeout(done, 5));

/** What the first start of a company leaves behind: its key. */
function started(dir: string): void {
  using db = new DatabaseSync(path.join(dir, 'workforce.db'));
  db.exec('CREATE TABLE kv (ns TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (ns, key)) STRICT');
  db.prepare('INSERT INTO kv VALUES (?, ?, ?, ?)').run('company', 'key', JSON.stringify({ pub: KEY, cipher: 'sealed', gen: 0, madeAt: 1 }), 1);
}

/** A real runtime of an empty folder, offline and without a real model. */
async function running(name: string) {
  const dir = mkdtempSync(path.join(tmp, name + '-'));
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ devices: { peerPort: 0 } }));
  const options = { dataDir: dir, resourcesDir: dir, workspaceDir: path.join(dir, 'workspace'), staticDir: dir, version: 'test', launchToken: 'test', fakeEngine: true, port: 0, relay: '', peer: 'off' as const };
  const runtime = await createRuntime({ ...options, host: createNodeHost({ ...options, key: randomBytes(32) }) });
  return { runtime, s: runtime.services };
}

/** The same runtime with another look for plans. */
const looking = (s: RuntimeServices, detect: () => Promise<unknown>): RuntimeServices => Object.create(s, { accounts: { value: { detect } } });

/** Kim and Sam use this PC; the runtime that is asked is Kim's. */
function pc(t: TestContext) {
  usersApart.on = true;
  t.after(() => { usersApart.on = switched; });
  const first = path.join(mkdtempSync(path.join(tmp, 'pc-')), 'App');
  const companies = { first, dir: first + ' Companies' };
  const at = (id: string | null) => ({ dataDir: id === null ? first : path.join(companies.dir, id), companies });
  mkdirSync(first, { recursive: true });
  const user = (id: string | null, name: string) => {
    const made = createLocalUser(at(null), name).id;
    mkdirSync(at(id).dataDir, { recursive: true });
    writeFileSync(path.join(at(id).dataDir, 'settings.json'), JSON.stringify({ profile: { name, company: name + ' Works' } }));
    bind(at(id).dataDir, { id: made, storeId: made });
    return made;
  };
  const kim = user(null, 'Kim Reed'), sam = user('company-2', 'Sam Hill');
  const opened: string[] = [];
  const running = new Set<string>();
  /** A runtime of that person: a new one knows nothing of what an earlier one was asked. */
  const asked = (person: string = kim) => new AskedCompanies({
    app: at(null), person: () => person, runs: async (dir: string) => running.has(dir),
    open: async (id) => { opened.push(id); running.add(at(id).dataDir); },
  });
  const made = () => readdirSync(companies.dir).filter((name) => name.startsWith('company-') && name !== 'company-2').sort();
  return { at, kim, sam, opened, asked, made, owner: (id: string) => bound(at(id))?.id };
}

test('the company is the asking person\'s, and the same ask gives its key once it runs', async (t) => {
  const { at, kim, opened, asked, made, owner } = pc(t);
  const door = asked(), ask = { id: newId(), name: '  Garden  ' };
  assert.deepEqual(door.ask(ask), { making: true });
  const [id] = made();
  assert.deepEqual([made().length, owner(id!)], [1, kim]);
  await tick();
  assert.deepEqual(opened, [id]);
  started(at(id!).dataDir);
  assert.deepEqual(door.ask(ask), { key: KEY, name: 'Garden' });
  assert.equal(made().length, 1);
});

test('one ask makes one company: tapped twice, asked again after a crash, and removed again', async (t) => {
  const { at, opened, asked, made } = pc(t);
  const door = asked(), ask = { id: newId(), name: 'Garden' };
  door.ask(ask);
  door.ask(ask);
  await tick();
  asked().ask(ask);
  await tick();
  assert.deepEqual([made().length, opened.length], [1, 1]);
  const [id] = made();
  writeFileSync(path.join(at(id!).dataDir, REMOVED_FILE), '{}');
  assert.deepEqual(asked().ask(ask), { no: 'gone' }, 'a late ask does not bring back what was removed');
  assert.equal(made().length, 1);
  door.ask({ id: newId(), name: 'Garden' });
  assert.equal(made().length, 2, 'a new wish is a new company, also with the same name');
});

test('the wrong user: the ask of one person never finds or fills a company of another', (t) => {
  const { kim, sam, asked, made, owner } = pc(t);
  const ask = { id: newId(), name: 'Garden' };
  asked(kim).ask(ask);
  asked(sam).ask(ask);
  assert.deepEqual(made().map(owner).sort(), [kim, sam].sort());
});

test('nobody it can name, or no proper ask: nothing is made', (t) => {
  const { at, made } = pc(t);
  const nobody = new AskedCompanies({ app: at(null), person: () => undefined, open: async () => undefined });
  assert.deepEqual(nobody.ask({ id: newId(), name: 'Garden' }), { no: 'refused' });
  for (const wrong of [null, {}, { id: 'short', name: 'A' }, { id: newId(), name: ' ' }, { id: newId(), name: 'A\nB' }, { id: newId(), name: 'x'.repeat(81) }]) assert.equal(askOf(wrong), undefined);
  assert.deepEqual(made(), []);
});

test('its first start: the user\'s plans are looked for before it is set up, and a failed or endless look holds nothing up', async () => {
  const { runtime, s } = await running('plans');
  try {
    assert.equal(foundAsked(s), undefined, 'an ordinary company goes its ordinary way');
    writeFileSync(path.join(s.host.app.dataDir, 'asked-company.json'), JSON.stringify({ id: newId(), name: 'Garden' }));
    const seen: unknown[] = [];
    const look = (detect: () => Promise<unknown>) => looking(s, detect);
    const state = () => [s.settings.get().onboarding.step, isSetUp(s), new KvRepo(s.db).has('company', 'key')];
    const broken = foundAsked(look(async () => { seen.push(state()); }));
    assert.equal(s.settings.get().profile.company, 'Garden');
    assert.deepEqual(state(), ['ai', false, false], 'a start that breaks off here is made up for');
    assert.ok(broken);
    await foundAsked(look(async () => { seen.push(state()); throw new Error('no CLI answers'); }))!();
    assert.deepEqual(seen, [['ai', false, false]]);
    assert.equal(isSetUp(s), true);
    for (let i = 0; i < 1000 && !new KvRepo(s.db).has('company', 'key'); i++) await tick();
    assert.equal(new KvRepo(s.db).has('company', 'key'), true, 'the phone gets its key');
    assert.deepEqual([s.settings.get().onboarding.step, s.settings.get().security?.mode], ['done', 'secure'], 'no card is left to ask; the mode is the one the card preselects');
    assert.equal(foundAsked(s), undefined, 'once');
  } finally { await runtime.shutdown('quit'); }
  const slow = await running('slow');
  try {
    writeFileSync(path.join(slow.s.host.app.dataDir, 'asked-company.json'), JSON.stringify({ id: newId(), name: 'Garden' }));
    await foundAsked(looking(slow.s, () => new Promise(() => {})), 10)!();
    assert.equal(isSetUp(slow.s), true);
  } finally { await slow.runtime.shutdown('quit'); }
});

test('the Manager greets once: after a start that broke off, and when Start is pressed on the PC after the person answered', async () => {
  const { runtime, s } = await running('greeting');
  try {
    writeFileSync(path.join(s.host.app.dataDir, 'asked-company.json'), JSON.stringify({ id: newId(), name: 'Garden' }));
    const greetings = () => s.db.all("SELECT conversation_id AS chat FROM messages WHERE author_kind = 'agent'") as { chat: string }[];
    const settings = Object.create(s.settings, { update: { value: (patch: { onboarding?: { step?: string } }, how?: never) => {
      if (patch.onboarding?.step === 'done') throw new Error('the PC went off');
      return s.settings.update(patch as never, how);
    } } });
    await assert.rejects(foundAsked(Object.create(looking(s, async () => {}), { settings: { value: settings } }))!(), /went off/);
    assert.deepEqual([greetings().length, isSetUp(s)], [1, true], 'broken off right before "done": the company stands, the phone gets its key');
    assert.equal(foundAsked(looking(s, async () => {})), undefined, 'nothing is left to make');
    new Onboarding({ services: () => s }).start(); // its cards on the PC
    assert.equal(greetings().length, 1);
    s.chats.send({ conversationId: greetings()[0]!.chat, body: 'Yes, show me', authorId: HUMAN_ID, authorKind: 'human', deliver: false });
    new Onboarding({ services: () => s }).start();
    assert.equal(greetings().length, 1);
  } finally { await runtime.shutdown('quit'); }
});

test('a PC that is not theirs: only a device of this very person is listened to on the My ID line', async (t) => {
  const at: Root = root(t);
  registers(at, ANNA);
  registers(at, BEN);
  usersApart.on = true;
  t.after(() => { usersApart.on = switched; });
  const opened: unknown[] = [];
  const app = open(t, at, { person: ANNA, host: { openCompany: async (input: unknown) => { opened.push(input); return { ok: true }; } } as never });
  const ready = async () => { const now = await app.get(); return now.is === 'in' && !now.waits; };
  for (let i = 0; i < 400 && !(await ready()); i++) await tick(); // it gets its My ID by itself
  const own = ownDevices(app.s), made = () => readdirSync(at.dir).filter((name) => name.startsWith('company-'));
  const says = async (from: string, trusted: boolean) => {
    own.trusts = (key) => trusted && key === from;
    return await own.kinds.of('create')!({ from, body: { id: newId(), name: 'Garden' }, ask: true } as never);
  };
  assert.deepEqual(await says('stranger', false), { no: 'refused' });
  assert.deepEqual([made(), opened], [[], []]);
  assert.deepEqual(await says('phone', true), { making: true });
  assert.deepEqual(made().map((id) => (JSON.parse(readFileSync(path.join(at.dir, id, '.local-profile.json'), 'utf8')) as { id: string }).id), [ANNA]);
});
