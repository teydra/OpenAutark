// A copy of the pre-profile layout. No real company, keychain, network or interactive session.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { acceptScope, laterCompanies, linkProfile, takePhone, approvedPhone } from '../../../src/runtime/remote/profile-phone.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { createForProfile, dropHandedCode, followProfile, handedCode, localProfile, profileEntries, profileLogins, renamedElsewhere, saveProfile } from '../../../src/runtime/root/profiles.ts';
import { withOwnFacts } from '../../../src/runtime/tools/builtin/companies.ts';
import type { Numbers } from '../../../src/runtime/numbers/types.ts';
import { rpcFixture, TestClient } from '../rpc/s1-helpers.ts';
import { createCalendar, stopCalendar } from '../../../src/runtime/compose/calendar.ts';
import { personalCalendar } from '../../../src/runtime/calendar/personal.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-profiles-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

function fixture(label: string, names = Array(4).fill('Alex Lane')) {
  const first = path.join(tmp, label, 'Autark');
  const dir = first + ' Companies';
  const companies = { first, dir };
  const app = { dataDir: first, companies };
  const other = (id: string) => ({ dataDir: path.join(dir, id), companies });
  for (const [i, company] of ['YMAD', 'Company 2', 'ORENDA', 'Teydra Lab'].entries()) {
    const data = i ? other('company-' + (i + 1)).dataDir : first;
    mkdirSync(data, { recursive: true });
    writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ profile: { name: names[i], company } }));
  }
  const entries = () => profileEntries(app, listCompanies(app));
  return { app, other, entries, dir };
}

test('migration keeps the old settings and plan home; saved changes reach every linked company', () => {
  const { app, other, entries, dir } = fixture('upgrade');
  const old = path.join(dir, 'logins');
  mkdirSync(old);
  writeFileSync(path.join(old, 'marker'), 'keep');
  const settings = path.join(app.dataDir, 'settings.json');
  const before = readFileSync(settings);
  assert.equal(entries().length, 4);
  for (const company of [app, other('company-2'), other('company-3'), other('company-4')]) {
    assert.equal(profileLogins(company), old);
    assert.equal(profileLogins(company), old);
    assert.equal(localProfile(company)?.name, 'Alex Lane');
  }
  saveProfile(app, 'A. Lane', 'data:image/jpeg;base64,abcd');
  assert(entries().every(({ profile }) => profile?.name === 'A. Lane' && profile.photo));
  assert.equal(localProfile(other('company-2'))!.username, 'a.lane', 'a rename renames the username everywhere');
  saveProfile(app, 'Alex', null);
  assert.equal(localProfile(other('company-2'))?.photo, undefined);
  assert.deepEqual(readFileSync(settings), before);
  assert.equal(readFileSync(path.join(old, 'marker'), 'utf8'), 'keep');
});

test('old companies of different persons get their own profiles; a new company and a rename stay with that person', () => {
  const { app, other } = fixture('persons', ['Isa', 'Alex Lane', 'Kim', 'Alex Lane']);
  const [isa, alex, kim, alex2] = [app, other('company-2'), other('company-3'), other('company-4')];
  const old = profileLogins(isa);
  for (const company of [alex, kim, alex2]) profileLogins(company);
  const id = (company: typeof app) => localProfile(company)!.id;
  assert.equal(id(isa), 'legacy', 'the first company\'s person keeps the old plan store');
  assert.equal(id(alex), id(alex2), 'one person, one profile');
  assert.equal(new Set([id(isa), id(alex), id(kim)]).size, 3, 'three persons, three profiles');
  assert.notEqual(profileLogins(alex), old);
  const entries = (from: typeof app) => profileEntries(from, listCompanies(from));
  assert.deepEqual(entries(isa).map(({ profile }) => profile?.name), ['Isa', 'Alex Lane', 'Kim', 'Alex Lane']);

  const studio = other(createForProfile(alex, entries(alex), { company: 'Studio', profileId: id(alex) }));
  assert.deepEqual(localProfile(studio), { id: id(alex), name: 'Alex Lane', username: 'alex.lane.' + id(alex).slice(0, 6) });
  saveProfile(alex, 'Stan Hees');
  for (const company of [alex, alex2, studio]) assert.equal(localProfile(company)!.username, 'stan.hees.' + id(alex).slice(0, 6));
  assert.deepEqual([localProfile(isa)!.name, localProfile(kim)!.name], ['Isa', 'Kim'], 'no other person is renamed');
  for (const [company, name] of [[isa, 'Isa'], [kim, 'Kim'], [alex2, 'Stan Hees']] as const) {
    followProfile(company, (pushed) => assert.equal(pushed, name), assert.fail)();
  }
});

test('the first start binds every old company at once: a rename before another one starts does not split it off', () => {
  const { app, other, dir } = fixture('rename-first');
  const old = profileLogins(app);
  saveProfile(app, 'A. Lane');
  writeFileSync(path.join(app.dataDir, 'settings.json'), JSON.stringify({ profile: { name: 'A. Lane', company: 'YMAD' } })); // followProfile's push
  for (const id of ['company-2', 'company-3', 'company-4']) {
    assert.equal(profileLogins(other(id)), old, `${id} keeps the old plan store`);
    assert.equal(localProfile(other(id))?.name, 'A. Lane');
  }
  assert.equal(path.join(dir, 'logins'), old);
});

test('an old company without a name, or with the same name spelled differently, stays with the first person', () => {
  const { app, other } = fixture('spelling', ['Alex Lane', '', ' alex  LANE', 'Kim']);
  const old = profileLogins(app);
  assert.deepEqual(['company-2', 'company-3'].map((id) => profileLogins(other(id))), [old, old]);
  assert.notEqual(profileLogins(other('company-4')), old);
});

test('a new company from one already shared as "legacy" takes the name this company shows, not the first one\'s', () => {
  const { app, other } = fixture('shared', ['Isa', 'Stan Hees', 'Stan Hees', 'Stan Hees']);
  for (const company of [app, other('company-2'), other('company-3'), other('company-4')]) {
    writeFileSync(path.join(company.dataDir, '.local-profile.json'), '{"id":"legacy"}'); // bound by 0.3.61–0.3.66
  }
  const here = other('company-3');
  const created = other(createForProfile(here, profileEntries(here, listCompanies(here)), { company: 'Teydra', profileId: 'legacy' }));
  assert.deepEqual(localProfile(created), { id: 'legacy', name: 'Stan Hees', username: 'stan.hees' });
  saveProfile(here, 'Stanislaus Hees');
  assert.equal(localProfile(app)!.username, 'stanislaus.hees');
});

test('a new name from another PC renames the account only where this company ran under that account\'s name', () => {
  const { app, other } = fixture('renamed', ['Alex Lane', 'Alex Lane', 'Kim', 'Alex Lane']);
  for (const company of [app, other('company-2'), other('company-3'), other('company-4')]) profileLogins(company);
  saveProfile(app, 'Alex Lane');
  renamedElsewhere(other('company-2'), 'Isa', 'Isa B.'); // it showed somebody else
  renamedElsewhere(app, undefined, 'Nobody');
  renamedElsewhere(app, 'Alex Lane', ' ');
  assert.equal(localProfile(app)!.name, 'Alex Lane');
  renamedElsewhere(other('company-2'), 'Alex Lane', 'A. Lane');
  assert.deepEqual([app, other('company-2'), other('company-3'), other('company-4')].map((company) => localProfile(company)!.name), ['A. Lane', 'A. Lane', 'Kim', 'A. Lane']);
});

test('choose an existing profile or a separate one before startup; reject empty and unknown selections', () => {
  const { app, other, entries } = fixture('create');
  const old = profileLogins(app);
  const profileId = localProfile(app)!.id;
  assert.throws(() => createForProfile(app, entries(), { company: '   ', profileId }));
  assert.throws(() => createForProfile(app, entries(), { company: 'Studio', profileId: 'absent' }));
  assert.throws(() => createForProfile(app, entries(), { company: 'Studio', name: '' }));
  assert.equal(entries().length, 4);
  const reuse = other(createForProfile(app, entries(), { company: 'Studio', profileId }));
  assert.equal(profileLogins(reuse), old);
  const stop = followProfile(reuse, (name, company) => assert.deepEqual([name, company], ['Alex Lane', 'Studio']), assert.fail);
  stop();
  const separate = other(createForProfile(app, entries(), { company: 'New', name: 'Jamie' }));
  const fresh = profileLogins(separate);
  assert.notEqual(fresh, old);
  assert.notEqual(localProfile(separate)?.id, profileId);
  const second = other(createForProfile(app, entries(), { company: 'Second', profileId: localProfile(separate)!.id }));
  assert.equal(profileLogins(second), fresh);
  assert.equal(localProfile(second)?.name, 'Jamie');
});

test('personal calendar shows only visible events of the same local person, read-only and once on desktop and the same user’s phone', async (t) => {
  const { app, other, entries } = fixture('calendar');
  profileLogins(app);
  const separate = other(createForProfile(app, entries(), { company: 'Private', name: 'Jamie' }));
  for (const source of [other('company-2'), other('company-3'), separate]) {
    const db = new DatabaseSync(path.join(source.dataDir, 'workforce.db'));
    db.exec(`CREATE TABLE devices(name TEXT, self INTEGER, revoked_at INTEGER, kind TEXT, allow TEXT);
      CREATE TABLE calendar_sources(id TEXT, visible INTEGER);
      CREATE TABLE calendar_events(id TEXT, owner_id TEXT, kind TEXT, start_at INTEGER, end_at INTEGER, source_id TEXT, title TEXT, external_id TEXT);
      INSERT INTO calendar_sources VALUES ('off',0),('on',1);
      INSERT INTO calendar_events VALUES
        ('a','human','event',1,5,'on','Personal','one'), ('b','human','event',1,5,'on','Duplicate','one'),
        ('c','human','event',1,5,'off','Hidden',NULL), ('d','human','todo',1,5,'local','Task',NULL),
        ('e','company','event',1,5,'local','Company',NULL), ('f','someone','event',1,5,'local','Other',NULL),
        ('g','human','event',8,9,'local','Outside',NULL), ('h','human','event',1,5,'local','Local',NULL)`);
    if (source.dataDir.endsWith('company-3')) {
      db.exec(`INSERT INTO devices VALUES ('Work PC', 0, NULL, 'pc', '{"joinedAs":"employee"}');
        UPDATE calendar_events SET title = 'Employer', external_id = NULL;`);
    }
    db.close();
  }
  const list = personalCalendar(app, { events: [], tasks: [], staleSources: [], tz: 'UTC' }, 0, 7);
  assert.deepEqual(list.events.map((event) => event.title), ['Personal', 'Local']);
  assert(list.events.every((event) => event.readOnly && event.notes?.includes('Company 2') && event.sourceId === 'local'));

  const f = rpcFixture({ table: createHandlerTable() });
  t.after(() => { stopCalendar(f.services); f.cleanup(); });
  Object.assign(f.services.host, { app });
  Object.assign(f.services, { numbers: {
    self: () => ({ user: 1, device: 1 }),
    deviceByRef: (id: string) => id === 'unknown' ? undefined : { kind: 'phone', user: id === 'mine' ? 1 : 2 },
  } });
  createCalendar(f.services);
  const read = async (deviceId: string, secure = true) => {
    const phone = new TestClient(f.server, { kind: 'device', deviceId, secure });
    const result = await phone.call<typeof list>('calendar.list', { from: 0, to: 7 });
    return result.events.map(({ title, readOnly }) => [title, readOnly]);
  };
  assert.deepEqual(await read('mine'), [['Personal', true], ['Local', true]]);
  assert.deepEqual(await read('another-ceo'), []);
  assert.deepEqual(await read('unknown'), []);
  assert.deepEqual(await read('mine', false), []);
});

test('Connect binds the chosen local profile before join starts, without a company name or a live profile swap', async () => {
  const { app, other, entries } = fixture('join');
  const join = createHandlerTable().get('profiles.createCompany')!;
  const opened: string[] = [];
  const host = { app, async openCompany({ id, create, start }: { id: string; create: boolean; start: string }) {
    assert.equal(create, true);
    assert.equal(start, 'join');
    const target = other(id);
    const stop = followProfile(target, (name, company) => {
      assert.equal(company, undefined);
      opened.push(name);
    }, assert.fail);
    stop();
    return { ok: true, id };
  } };
  const submit = async (input: unknown, desktop = true) => join.handler(input as never, {
    scope: { kind: 'owner', person: true, desktop }, services: { host },
  } as never) as Promise<{ id: string }>;
  const profileId = localProfile(app)!.id;
  await assert.rejects(submit({ start: 'join', profileId }, false));
  await assert.rejects(submit({ start: 'join', profileId: 'absent' }));
  await assert.rejects(submit({ start: 'join', name: '' }));
  await assert.rejects(submit({ start: 'join', company: 'Mistake', profileId }));
  await assert.rejects(submit({ profileId }));
  assert.equal(entries().length, 4);
  const old = await submit({ start: 'join', profileId });
  const fresh = await submit({ start: 'join', name: 'Jamie' });
  assert.deepEqual(opened, ['Alex Lane', 'Jamie']);
  assert.equal(profileLogins(other(old.id)), profileLogins(app));
  assert.notEqual(profileLogins(other(fresh.id)), profileLogins(app));
  assert.equal(localProfile(app)!.id, profileId);
});

test('the code typed under "+" › Connect goes along to the new company: handed over once, and only a whole code with a join', async () => {
  const { app, other, entries } = fixture('handed');
  const join = createHandlerTable().get('profiles.createCompany')!;
  const host = { app, openCompany: async ({ id }: { id: string }) => ({ ok: true, id }) };
  const submit = async (input: unknown) => join.handler(input as never, {
    scope: { kind: 'owner', person: true, desktop: true }, services: { host },
  } as never) as Promise<{ id: string }>;
  const profileId = localProfile(app)!.id;
  await assert.rejects(submit({ start: 'join', profileId, code: '482913070' }), /typo/);
  await assert.rejects(submit({ company: 'Mistake', profileId, code: '482913076' }));
  assert.equal(entries().length, 4, 'nothing refused leaves a folder');
  const { id } = await submit({ start: 'join', profileId, code: 'https://openautark.com/pair/#482913076' });
  const made = other(id);
  assert.equal(handedCode(made), '482913076');
  dropHandedCode(made);
  assert.equal(handedCode(made), undefined);
  assert.equal(localProfile(made)!.id, profileId, 'the profile stays bound');
  dropHandedCode(made);
  assert.equal(handedCode(app), undefined);
});

test('a company made to connect still opens there after a restart without --start=join, until its first run moves on', () => {
  const { app, other, entries } = fixture('restart');
  const start = (made: typeof app, step: string) => withOwnFacts({
    host: { app: made }, settings: { get: () => ({ onboarding: { step } }) }, db: {},
  } as never, [{ id: null, label: 'Made', folder: 'made', current: true }])[0]!.start;
  const profileId = localProfile(app)!.id;
  const joining = other(createForProfile(app, entries(), { start: 'join', profileId, code: '482913076' }));
  dropHandedCode(joining);
  assert.equal(start(joining, 'tour'), 'join', 'also once its code went out');
  assert.equal(start(joining, 'ai'), undefined, 'the person sets up a company of their own there instead');
  assert.equal(start(joining, 'done'), undefined);
  assert.equal(start(other(createForProfile(app, entries(), { company: 'Fresh', profileId })), 'tour'), undefined);
});

test('one accepted phone: explicit siblings only, one ticket each, scoped to this profile and never reusable', async () => {
  const { app, other, entries } = fixture('phone');
  const unrelated = createForProfile(app, entries(), { name: 'Someone else', company: 'Separate' });
  assert.throws(() => linkProfile(app, [unrelated]), /Approve/);
  const info = { id: 'dev_1234567890', pub: Buffer.alloc(32, 1).toString('base64url'), kind: 'phone' as const, addresses: [], name: 'Phone' };
  const tickets: string[] = [];
  const results = await linkProfile(app, ['company-2', 'company-3'], undefined, async (dir, method, params) => {
    const { ticket, folder } = params as { ticket: string; folder: string };
    tickets.push(ticket);
    assert.equal(method, 'profiles.linkPhone');
    if (dir === other('company-3').dataDir) throw new Error('offline');
    assert.throws(() => takePhone(ticket, 'company-4'), /Approve/);
    const approved = await approvedPhone(other('company-2'), ticket, folder, async (source, op, args) => {
      assert.equal(source, app.dataDir);
      assert.equal(op, 'profiles.takePhone');
      assert.deepEqual(args, { ticket, folder: 'company-2' });
      return takePhone(ticket, 'company-2');
    });
    assert.throws(() => takePhone(ticket, 'company-2'), /Approve/);
    assert.equal(approved.later, undefined, 'a fresh Accept, not a later question');
    assert.deepEqual(approved.except, ['company-4'], 'the sibling hears what was left out');
    return { grant: approved.phone };
  })(info);
  assert.equal(new Set(tickets).size, 2);
  assert.throws(() => takePhone(tickets[1], 'company-3'), /Approve/);
  assert.notEqual((results[0] as typeof info).id, info.id);
  assert.deepEqual(results, [{ ...info, id: (results[0] as typeof info).id }, null]);
});

test('a phone that cancels before a sibling is asked, or before it takes its ticket, is added to no further company', async () => {
  const { app, other } = fixture('phone-cancel');
  const info = { id: 'dev_1234567890', pub: Buffer.alloc(32, 1).toString('base64url'), kind: 'phone' as const, addresses: [], name: 'Phone' };
  let wanted = false;
  const called: string[] = [];
  const link = linkProfile(app, ['company-2'], undefined, async (_dir, _method, params) => {
    const { ticket, folder } = params as { ticket: string; folder: string };
    called.push(ticket);
    wanted = false; // Back on the phone, between the question to the sibling and its storing
    const approved = await approvedPhone(other('company-2'), ticket, folder, async () => takePhone(ticket, 'company-2'));
    return { grant: approved.phone };
  });
  assert.deepEqual(await link(info, () => wanted), [null]);
  assert.equal(called.length, 0, 'not even asked');
  wanted = true;
  assert.deepEqual(await link(info, () => wanted), [null]);
  assert.equal(called.length, 1);
});

/** The other runtimes, made up: each redeems the ticket at its issuer and answers with what it was asked for. */
function siblings(asking: ReturnType<typeof fixture>['app'], target: (folder: string) => ReturnType<typeof fixture>['app'], refuses: string[] = []) {
  const asked: string[] = [];
  const call = async (dir: string, method: string, params: unknown) => {
    assert.equal(method, 'profiles.linkLater', 'an older sibling does not know it and admits nobody');
    const { ticket, folder } = params as { ticket: string; folder: string };
    const name = path.basename(dir);
    asked.push(name);
    if (refuses.includes(name)) throw new Error('refused');
    const approved = await approvedPhone(target(name), ticket, folder, (async (source: string, _op: string, args: { ticket: string; folder: string }) => {
      assert.equal(source, asking.dataDir);
      return takePhone(args.ticket, args.folder);
    }) as never);
    return { grant: { company: name, ...approved } };
  };
  return { asked, call: call as never };
}
const KEY = Buffer.alloc(32, 7).toString('base64url');
const handset = { name: 'Pixel', publicKey: KEY };
const scope = () => [] as string[] | undefined;
const numbersOf = (phone: { user: number; removedAt?: number } | undefined, name = 'Alex Lane') => ({
  self: () => ({ user: 1, device: 1 }), user: (n: number) => ({ n, name }), deviceByKey: (key: string) => key === KEY ? phone : undefined,
}) as unknown as Numbers;

test('a linked phone gets a company made later with the same account, from old data too, and never another person\'s', async () => {
  const f = fixture('later', ['Isa', 'Alex Lane', 'Alex Lane', 'Kim']); // the layout before profiles: nothing bound yet
  const here = f.other('company-2');
  profileLogins(here); // the start after the update
  const made = createForProfile(here, profileEntries(here, listCompanies(here)), { company: 'Studio', profileId: localProfile(here)!.id });
  const private_ = createForProfile(here, profileEntries(here, listCompanies(here)), { company: 'Private', name: 'Alex Lane' }); // same name, own account
  const { asked, call } = siblings(here, f.other);
  const got = await laterCompanies({ app: here, numbers: numbersOf({ user: 1 }), scope, call, runs: () => true }, handset, ['k']) as Array<{ company: string; phone: { id: string; pub: string }; later: unknown }>;
  assert.deepEqual(got.map((grant) => grant.company).sort(), ['company-3', made].sort());
  assert.deepEqual(asked.sort(), ['company-3', made].sort(), 'Isa, Kim and a separate account of the same name are not even asked');
  assert(!asked.includes(private_));
  assert(got.every(({ phone, later }) => phone.pub === KEY && JSON.stringify(later) === '{"person":"Alex Lane","have":["k"]}'));
  assert.equal(new Set(got.map(({ phone }) => phone.id)).size, 2, 'an own row id per company');

  const isa = siblings(f.app, f.other);
  assert.deepEqual(await laterCompanies({ app: f.app, numbers: numbersOf({ user: 1 }, 'Isa'), scope, call: isa.call, runs: () => true }, handset, []), []);
  assert.deepEqual(isa.asked, [], 'and the other way round');
});

test('only the own person\'s live phone gets an answer; a company that is closed or refuses is left out', async () => {
  const f = fixture('later-who');
  profileLogins(f.app);
  const ask = async (numbers: Numbers | undefined, have: unknown = [], phone: typeof handset | null = handset, closed = '', refuses: string[] = [], covers = scope) => {
    const { asked, call } = siblings(f.app, f.other, refuses);
    const got = await laterCompanies({ app: f.app, numbers, scope: covers, call, runs: (dir) => path.basename(dir) !== closed }, phone ?? undefined, have);
    return [asked.length, got.length];
  };
  assert.deepEqual(await ask(numbersOf({ user: 1 })), [3, 3]);
  assert.deepEqual(await ask(numbersOf({ user: 1 }), [], handset, 'company-2', ['company-4']), [2, 1]);
  assert.deepEqual(await ask(numbersOf({ user: 1 }), [], handset, '', [], () => undefined), [0, 0], 'accepted for this company only, or before this was kept');
  assert.deepEqual(await ask(numbersOf({ user: 1 }), [], handset, '', [], () => ['company-2', 'company-4']), [1, 1], 'a company left out at Accept stays out');
  assert.deepEqual(await ask(numbersOf({ user: 2 })), [0, 0], 'an employee\'s phone');
  assert.deepEqual(await ask(numbersOf({ user: 1, removedAt: 5 })), [0, 0], 'a removed phone');
  assert.deepEqual(await ask(numbersOf(undefined)), [0, 0], 'an unknown phone');
  assert.deepEqual(await ask(undefined), [0, 0]);
  assert.deepEqual(await ask(numbersOf({ user: 1 }), [], null), [0, 0]);
  assert.deepEqual(await ask(numbersOf({ user: 1 }, ' ')), [0, 0], 'a person without a name');
  for (const have of [null, 'x', [1], ['x'.repeat(65)], Array(101).fill('k')]) assert.deepEqual(await ask(numbersOf({ user: 1 }), have), [0, 0]);
});

test('what an Accept covers: the account without the companies left out, this company alone when none of several is chosen', () => {
  const { app, entries } = fixture('scope');
  profileLogins(app);
  assert.deepEqual(acceptScope(app), { alone: true });
  assert.deepEqual(acceptScope(app, ['company-2']), { except: ['company-3', 'company-4'] });
  const single = createForProfile(app, entries(), { name: 'Someone else', company: 'Separate' });
  assert.deepEqual(acceptScope({ ...app, dataDir: path.join(app.companies.dir, single) }), { except: [] }, 'no other company yet: later ones may come');
});
