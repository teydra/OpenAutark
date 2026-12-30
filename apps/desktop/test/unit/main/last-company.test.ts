// 28.12.2026 whoever takes their last company off this PC stays the same person: through the real removal
// (src/main/company-remove.ts) and then the real choice of the next start (launchCompany), on temp folders.
// Owns: these assertions and its own switch. Never: starts an app, uses the bin or a real data folder.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs, { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { commitStop, FOLLOW_FILE } from '../../../src/host/company-loading.ts';
import { companyOwnership } from '../../../src/host/company-ownership.ts';
import { bindingIn, homeIn } from '../../../src/host/home-folder.ts';
import { openStop, prepareStop, type Owed } from '../../../src/host/stop-mark.ts';
import { launchFlags } from '../../../src/main/app-paths.ts';
import { launchCompany } from '../../../src/main/companies.ts';
import { removeCompany, sweepRemoved, type RemoveDeps } from '../../../src/main/company-remove.ts';
import type { WorkforceError } from '../../../src/shared/errors.ts';
import { CREATING_FILE } from '../../../src/host/company-folder.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { lastCompany, staysHome, userHomes } from '../../../src/shared/model/my-id.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { homePc } from '../host/home-fixture.ts';

const NOTE = '.last-person.json';
type Id = string | null;

function pc(t: TestContext, on = true) {
  const p = homePc(t);
  const before = lastCompany.on;
  lastCompany.on = on;
  t.after(() => { lastCompany.on = before; });
  const at = (id: Id) => id === null ? p.first : path.join(p.dir, id);
  /** A company whose stored keys lie under another name than the person: both have to come along. */
  const company = (n: number, user: string, storeId = randomUUID()) => {
    mkdirSync(p.folder(n), { recursive: true });
    writeFileSync(path.join(p.folder(n), LOCAL_PROFILE_FILE), JSON.stringify({ id: user, storeId }));
    return { user, storeId };
  };
  const gone = (n: number, user?: string) => {
    mkdirSync(p.folder(n), { recursive: true });
    writeFileSync(path.join(p.folder(n), REMOVED_FILE), JSON.stringify({ at: 1, ...(user ? { user } : {}) }));
  };
  const start = () => launchCompany(null, p.companies, launchFlags([]));
  const who = (id: Id | undefined) => {
    assert.notEqual(id, undefined, 'something opens');
    const { user, storeId } = bindingIn(at(id!))!;
    return { user, storeId };
  };
  const homes = () => readdirSync(p.dir).filter((name) => /^company-\d+$/.test(name) && homeIn(at(name))).sort();
  return { ...p, at, company, gone, start, who, homes };
}
type Pc = ReturnType<typeof pc>;

function remove(p: Pc, id: Id, from: Id = id, more: Partial<RemoveDeps> & { visible?: () => boolean } = {}, stop?: unknown) {
  const calls: string[] = [], waits: Array<number | undefined> = [];
  const deps: RemoveDeps = {
    companies: p.companies, current: from, now: () => 1, visible: () => true,
    spawn: (args) => { calls.push(['spawn', ...args].join(' ')); }, quit: () => { calls.push('quit'); },
    call: async () => { calls.push('call'); return false; }, sweep: () => { calls.push('sweep'); },
    setTimer: (fn, ms) => { waits.push(ms); fn(); }, ...more,
  };
  return { calls, waits, run: () => removeCompany({ id, ...(stop === undefined ? {} : { stop }) } as never, deps) };
}
const code = async (run: () => Promise<unknown>) => { try { await run(); return 'none'; } catch (error) { return (error as WorkforceError).code ?? String(error); } };
const running = (dir: string) => writeFileSync(path.join(dir, 'runtime.json'), JSON.stringify({ pid: process.pid, port: 1, token: 'fixture' }));
/** As the sweep leaves it: a numbered folder is in the bin, the first one keeps its mark alone. */
function swept(p: Pc, id: Id) {
  if (id !== null) return rmSync(p.at(id), { recursive: true });
  for (const name of readdirSync(p.first)) if (name !== REMOVED_FILE) rmSync(path.join(p.first, name), { recursive: true });
}

test('it counts only together with the homes, and is on in this build', () => {
  const [homes, stays] = [userHomes.on, lastCompany.on];
  try {
    assert.equal(stays, true);
    for (const [home, on, both] of [[false, true, false], [true, false, false], [true, true, true]] as const) {
      userHomes.on = home; lastCompany.on = on;
      assert.equal(staysHome(), both);
    }
  } finally { userHomes.on = homes; lastCompany.on = stays; }
});

test('two registered people: each keeps their own id and store, whichever window the last company is removed from', async (t) => {
  for (const from of ['company-2', 'company-3']) {
    const p = pc(t), anna = p.registered(), ben = p.registered();
    p.gone(1, anna);
    const hers = p.company(2, anna), his = p.company(3, ben);
    const r = remove(p, 'company-2', from);
    await r.run();
    assert.ok(existsSync(path.join(p.at('company-2'), REMOVED_FILE)));
    const [home] = p.homes();
    assert.deepEqual([p.homes().length, p.who(home)], [1, hers]);
    if (from === 'company-2') assert.deepEqual(r.calls, [`spawn --company=${home}`, 'quit']);
    else assert.deepEqual(r.calls, ['sweep'], 'the other person sees nothing of it');
    assert.equal(p.start(), home, 'marked');
    swept(p, 'company-2');
    assert.equal(p.start(), home, 'in the bin');

    await remove(p, 'company-3').run();
    swept(p, 'company-3');
    assert.equal(p.homes().length, 2);
    assert.deepEqual(p.homes().map((id) => p.who(id)).sort((a, b) => a.user.localeCompare(b.user)), [hers, his].sort((a, b) => a.user.localeCompare(b.user)));
    assert.deepEqual(p.who(p.start()), his, 'whoever took the last one off is back as themselves');
  }
});

test('the first company itself is the last one: the next start is a home of the same person', async (t) => {
  for (const registered of [true, false]) {
    const p = pc(t);
    const person = p.company(1, registered ? p.registered() : randomUUID());
    const r = remove(p, null);
    await r.run();
    assert.deepEqual(r.calls, [`spawn --company=${p.homes()[0]}`, 'quit']);
    assert.deepEqual(p.who(p.start()), person);
    swept(p, null);
    assert.deepEqual(p.who(p.start()), person);
    assert.equal(p.homes().length, 1);
  }
});

test('nobody registered: every old id is a person of its own; a company that is left still opens first', async (t) => {
  const p = pc(t);
  p.gone(1);
  const one = p.company(2, randomUUID()), two = p.company(3, randomUUID());
  const r = remove(p, 'company-2');
  await r.run();
  swept(p, 'company-2');
  assert.deepEqual(r.calls, ['spawn --company=company-3', 'quit']);
  assert.equal(p.start(), 'company-3');
  const [first] = p.homes();
  assert.deepEqual(p.who(first), one);
  await remove(p, 'company-3').run();
  swept(p, 'company-3');
  assert.deepEqual(p.who(p.start()), two, 'the last one, not the lower home of another id');
  assert.equal(p.homes().length, 2);
});

test('an older home counts only for the very same id, and stays as it is', async (t) => {
  for (const same of [false, true]) {
    const p = pc(t);
    p.gone(1);
    const person = p.company(3, randomUUID());
    p.home(2, same ? person.user : randomUUID());
    const old = readFileSync(path.join(p.at('company-2'), LOCAL_PROFILE_FILE), 'utf8');
    const r = remove(p, 'company-3');
    await r.run();
    swept(p, 'company-3');
    assert.equal(readFileSync(path.join(p.at('company-2'), LOCAL_PROFILE_FILE), 'utf8'), old);
    const next = p.start();
    assert.deepEqual(r.calls, [`spawn --company=${next}`, 'quit']);
    if (same) assert.deepEqual([next, p.homes()], ['company-2', ['company-2']]);
    else assert.deepEqual([p.who(next), p.homes().length], [person, 2]);
  }
});

test('a company of the same id that is left needs no home; one still being added is not one yet', async (t) => {
  const p = pc(t), user = p.registered();
  p.gone(1, user);
  const person = p.company(2, user);
  p.company(3, user);
  await remove(p, 'company-3').run();
  assert.deepEqual([p.homes(), existsSync(path.join(p.dir, NOTE)), p.start()], [[], false, 'company-2']);
  p.loading(4, user);
  const r = remove(p, 'company-2', 'company-2', { visible: () => false });
  await r.run();
  assert.deepEqual(p.who(p.homes()[0]), person);
  assert.deepEqual(r.calls, [`spawn --company=${p.homes()[0]} --background`, 'quit'], 'also when no window showed');
  assert.equal(p.start(), p.homes()[0]);
});

test('whose company it was cannot be told: no guess, nothing overwritten, and the next start asks', async (t) => {
  for (const binding of ['{"id":', '{"id":"somebody"}', undefined]) {
    const p = pc(t), other = randomUUID();
    p.gone(1);
    p.home(2, other);
    mkdirSync(p.folder(3));
    writeFileSync(path.join(p.folder(3), 'workforce.db'), 'db');
    const file = path.join(p.folder(3), LOCAL_PROFILE_FILE);
    if (binding !== undefined) writeFileSync(file, binding);
    await remove(p, 'company-3').run();
    assert.ok(existsSync(path.join(p.folder(3), REMOVED_FILE)));
    assert.equal(existsSync(file) ? readFileSync(file, 'utf8') : undefined, binding);
    swept(p, 'company-3');
    const next = p.start();
    const { user, storeId } = p.who(next);
    assert.ok(user === storeId && user !== other && next !== 'company-2', 'somebody new, not the old home of another');
    assert.equal(homeIn(p.at(next!))?.begin, undefined, 'the first screen');
    assert.equal(p.start(), next, 'and the same one again');
  }
});

test('a note that is missing, torn or out of date changes nothing', async (t) => {
  const p = pc(t), user = p.registered();
  p.gone(1, user);
  p.home(4, user);
  const note = path.join(p.dir, NOTE);
  for (const text of ['', '{"us', '{"user":"../x"}', JSON.stringify({ user: randomUUID() })]) {
    writeFileSync(note, text, { mode: 0o600 });
    assert.equal(p.start(), 'company-4', text);
  }
  const later = randomUUID();
  writeFileSync(note, JSON.stringify({ user: later }), { mode: 0o600 });
  p.company(5, later);
  assert.equal(p.start(), 'company-5', 'a company of that id made since');
  p.company(6, user);
  assert.equal(p.start(), 'company-6', 'a company of the first folder\'s person comes before any note');
});

/** Every write goes through here; from the chosen one on nothing more is written, as after a power cut. */
async function cut(at: number, how: 'before' | 'half' | 'after', run: () => Promise<unknown>) {
  const names = ['writeFileSync', 'renameSync', 'mkdirSync', 'mkdtempSync', 'rmSync', 'unlinkSync', 'linkSync', 'copyFileSync', 'rmdirSync'] as const;
  const real = Object.fromEntries(names.map((name) => [name, fs[name]])) as Record<string, (...args: any[]) => unknown>;
  const steps: string[] = [];
  let dead = false;
  for (const name of names) {
    (fs as any)[name] = (...args: any[]) => {
      if (dead) throw new Error('cut');
      steps.push(`${name} ${path.basename(String(args[name === 'renameSync' ? 1 : 0]))}`);
      if (steps.length !== at) return real[name]!(...args);
      dead = true;
      if (how === 'after') real[name]!(...args);
      if (how === 'half' && name === 'writeFileSync') real[name]!(args[0], String(args[1]).slice(0, String(args[1]).length >> 1), args[2]);
      throw new Error('cut');
    };
  }
  syncBuiltinESMExports();
  try { await run(); } catch (error) { if (!dead) throw error; } finally { Object.assign(fs, real); syncBuiltinESMExports(); }
  return { dead, steps };
}

test('a cut before, in or after any write leaves the company or the home of that person, and a second try ends it', async (t) => {
  const user = randomUUID();
  const cases: Array<[string, Id, Id, (p: Pc) => { user: string; storeId: string }]> = [
    ['its own window', null, null, (p) => p.company(1, user)],
    ['another window', 'company-2', 'company-3', (p) => { const one = p.registered(); p.gone(1, one); p.company(3, p.registered()); return p.company(2, one); }],
    ['nobody registered, beside a home of another id', 'company-3', 'company-3', (p) => { p.gone(1); p.home(2, randomUUID()); return p.company(3, user); }],
  ];
  for (const [what, id, from, make] of cases) {
    for (const how of ['before', 'half', 'after'] as const) {
      let n = 1;
      for (; ; n += 1) {
        const p = pc(t), person = make(p);
        const numbered = () => readdirSync(p.dir).filter((name) => /^company-\d+$/.test(name));
        const known = numbered();
        const { dead, steps } = await cut(n, how, remove(p, id, from).run);
        const where = `${what}, ${how} ${n}: ${steps.at(-1)}`;
        const marked = existsSync(path.join(p.at(id), REMOVED_FILE));
        if (marked) assert.equal(JSON.parse(readFileSync(path.join(p.at(id), REMOVED_FILE), 'utf8')).at, 1, `${where}: a whole mark`);
        if (!marked) assert.equal(existsSync(path.join(p.dir, NOTE)), false, `${where}: nothing says that they went`);
        assert.ok(numbered().every((name) => known.includes(name) || homeIn(p.at(name))), `${where}: no half of a home`);
        const next = p.start();
        if (what.startsWith('nobody') && !marked) assert.equal(next, 'company-3', where);
        assert.deepEqual(p.who(next), person, where);
        assert.ok(marked ? next !== id && homeIn(p.at(next!)) : next === id, where);
        if (!marked) await remove(p, id, from).run();
        const mine = p.homes().filter((home) => p.who(home).user === person.user);
        assert.equal(mine.length, 1, where);
        assert.equal(p.start(), mine[0], where);
        if (!dead) break;
      }
      assert.ok(n > 8, `${what}: ${n} steps were seen`);
    }
  }
});

test('while another decision runs it waits a little, then says so and has changed nothing', async (t) => {
  const p = pc(t), user = p.registered();
  p.gone(1, user);
  const person = p.company(2, user);
  let held: ReturnType<typeof companyOwnership> | undefined = companyOwnership(p.dir, 'exclusive');
  const r = remove(p, 'company-2');
  assert.equal(await code(r.run), 'unavailable');
  assert.ok(r.waits.length > 0 && r.waits.reduce<number>((sum, ms) => sum + (ms ?? 0), 0) < 5_000, 'well inside every deadline');
  assert.deepEqual([r.calls, existsSync(path.join(p.at('company-2'), REMOVED_FILE)), p.homes()], [[], false, []]);
  await remove(p, 'company-2', 'company-2', { setTimer: (fn) => { held?.close(); held = undefined; fn(); } }).run();
  assert.deepEqual(p.who(p.start()), person);
});

test('another one that asks for the lock every 100 ms from the same moment on does not keep a removal or a start out', async (t) => {
  const p = pc(t), user = p.registered();
  p.gone(1, user);
  p.company(2, user);
  let held: ReturnType<typeof companyOwnership> | undefined, clock = 0;
  const other = () => { if (clock % 100 === 0) held ??= companyOwnership(p.dir, 'exclusive'); else { held?.close(); held = undefined; } };
  t.after(() => held?.close());
  other();
  await remove(p, 'company-2', 'company-2', { setTimer: (fn, ms) => { clock += ms ?? 0; other(); fn(); } }).run();
  assert.ok(existsSync(path.join(p.at('company-2'), REMOVED_FILE)));

  const q = pc(t), ours = q.registered();
  q.gone(1, ours);
  const last = q.company(2, ours);
  stopping(q, 2, true).decide(); // the next start has to look after its person
  clock = 0;
  held?.close();
  held = companyOwnership(q.dir, 'exclusive');
  t.mock.method(Atomics, 'wait', (_: unknown, __: number, ___: number, ms: number) => {
    clock += ms;
    if (clock % 100 !== 0) { held?.close(); held = undefined; }
    return 'timed-out';
  });
  assert.deepEqual(q.who(q.start()), last);
  assert.ok(clock > 0, 'the start had to wait');
});

test('it decides on what is there once it is its turn: two last companies at once, and the same one twice', async (t) => {
  const p = pc(t), user = p.registered();
  p.gone(1, user);
  p.company(2, user);
  const person = p.company(3, user);
  let held: ReturnType<typeof companyOwnership> | undefined = companyOwnership(p.dir, 'exclusive');
  const other = async (id: string) => { held?.close(); held = undefined; await remove(p, id).run(); };
  let first: Promise<void> | undefined;
  await remove(p, 'company-3', 'company-3', { setTimer: (fn) => { if (first) fn(); else (first = other('company-2')).then(fn); } }).run();
  assert.deepEqual([p.homes().length, p.who(p.start())], [1, person]);

  p.company(5, user);
  held = companyOwnership(p.dir, 'exclusive');
  let again: Promise<void> | undefined;
  const late = remove(p, 'company-5', null, { setTimer: (fn) => { if (again) fn(); else (again = other('company-5')).then(fn); } });
  assert.equal(await code(late.run), 'not_found', 'as for any company that is gone');
  assert.equal(p.homes().length, 1);

  const q = pc(t), theirs = q.registered(); // no home yet: the faster one makes it
  q.gone(1, theirs);
  q.company(6, theirs);
  held = companyOwnership(q.dir, 'exclusive');
  let faster: Promise<void> | undefined;
  const elsewhere = async () => { held?.close(); held = undefined; await remove(q, 'company-6', null).run(); };
  const own = remove(q, 'company-6', 'company-6', { setTimer: (fn) => { if (faster) fn(); else (faster = elsewhere()).then(fn); } });
  await own.run();
  assert.deepEqual([own.calls, q.homes().length], [[`spawn --company=${q.homes()[0]}`, 'quit'], 1], 'its own window still goes, to the same home');
});

test('a folder already meant for another company is not one that is left', async (t) => {
  const p = pc(t), user = p.registered();
  p.gone(1, user);
  const person = p.company(2, user);
  p.company(3, user);
  writeFileSync(path.join(p.folder(3), LOCAL_PROFILE_FILE), JSON.stringify({ id: user, storeId: user, company: 'shop' }));
  await remove(p, 'company-2').run();
  assert.deepEqual([p.homes().length, p.who(p.homes()[0])], [1, person]);
});

test('a company made with "+" keeps the name it was made for in its binding: once set up it is one that is left', async (t) => {
  for (const [what, made] of [['named', { company: 'shop' }], ['joined', { start: 'join' }], ['in its database', { start: 'join' }]] as const) {
    const p = pc(t), user = p.registered();
    p.gone(1, user);
    for (const n of [2, 3]) {
      p.company(n, user);
      writeFileSync(path.join(p.folder(n), LOCAL_PROFILE_FILE), JSON.stringify({ id: user, storeId: user, ...made }));
      if (what !== 'in its database') writeFileSync(path.join(p.folder(n), 'settings.json'), JSON.stringify({ onboarding: { step: 'done' } }));
      else {
        const { db, close } = p.boot(n);
        new KvRepo(db).set('company.state', 'setUp', true, 1);
        close();
      }
    }
    const r = remove(p, 'company-2');
    await r.run();
    assert.deepEqual([r.calls, p.homes(), p.start()], [['spawn --company=company-3', 'quit'], [], 'company-3'], what);
    swept(p, 'company-2');
    assert.equal(p.start(), 'company-3', what);
    await remove(p, 'company-3').run();
    assert.deepEqual([p.homes().length, p.who(p.start())], [1, { user, storeId: user }], what);
  }
});

test('two processes at the same moment end with one home', async (t) => {
  const child = `
    const { lastCompany, userHomes } = await import(process.argv[1]);
    const { removeCompany } = await import(process.argv[2]);
    userHomes.on = lastCompany.on = true;
    const [first, dir, id] = process.argv.slice(3);
    while (Date.now() < Number(process.argv[6]));
    const deps = { companies: { first, dir }, current: id, now: () => 1, visible: () => true, spawn() {}, quit() {}, call: async () => false, sweep() {}, setTimer: (fn, ms) => { setTimeout(fn, ms); } };
    await removeCompany({ id }, deps);
  `;
  const src = (file: string) => new URL(`../../../src/${file}`, import.meta.url).href;
  for (let round = 0; round < 3; round += 1) {
    const p = pc(t), user = p.registered(), storeId = randomUUID();
    p.gone(1, user);
    p.company(2, user, storeId);
    p.company(3, user, storeId);
    const at = String(Date.now() + 1_500);
    await Promise.all(['company-2', 'company-3'].map((id) => promisify(execFile)(process.execPath,
      ['--input-type=module', '-e', child, src('shared/model/my-id.ts'), src('main/company-remove.ts'), p.first, p.dir, id, at], { timeout: 30_000 })));
    assert.ok(['company-2', 'company-3'].every((id) => existsSync(path.join(p.at(id), REMOVED_FILE))));
    assert.deepEqual([p.homes().length, p.who(p.start())], [1, { user, storeId }]);
  }
});

function stopping(p: Pc, n: number, waits: boolean) {
  const dir = p.folder(n), operation = 'c'.repeat(32), stop = operation + 'd'.repeat(32);
  writeFileSync(path.join(dir, FOLLOW_FILE), JSON.stringify({ key: 'shop', from: 'first', operation, stop: { nonce: stop, pid: process.pid } }));
  openStop(dir, stop, waits);
  return { dir, stop, decide: (owed?: Owed) => assert.ok(prepareStop(dir, stop, owed) && commitStop(dir, stop)) };
}

test('an add that is stopped: a claim that is not its own makes nothing; its own keeps the person once it is decided', async (t) => {
  const p = pc(t), user = p.registered();
  p.gone(1, user);
  const person = p.company(2, user);
  const { dir, stop, decide } = stopping(p, 2, true);
  running(dir);
  const before = readdirSync(p.dir).sort();
  assert.equal(await code(remove(p, 'company-2', null, {}, 'e'.repeat(64)).run), 'conflict');
  assert.deepEqual([p.homes(), existsSync(path.join(p.dir, NOTE)), readdirSync(p.dir).filter((name) => name.startsWith('company-'))], [[], false, before.filter((name) => name.startsWith('company-'))]);
  const nothing = () => assert.deepEqual([p.homes(), existsSync(path.join(p.dir, NOTE))], [[], false], 'nobody has gone yet');
  assert.equal(await code(remove(p, 'company-2', null, {}, stop).run), 'unavailable', 'its company has not answered');
  nothing();
  assert.equal(p.start(), 'company-2', 'a refused stop leaves the next start as it was');
  await remove(p, 'company-2', null, { call: async () => { nothing(); decide(); return true; } }, stop).run();
  const [home] = p.homes();
  swept(p, 'company-2');
  assert.deepEqual([p.homes(), p.start(), p.who(p.start())], [[home], home, person]);
});

test('a company that decided its own removal first: its person is kept all the same, and a busy moment does not hold it up', async (t) => {
  for (const busy of [false, true]) {
    const p = pc(t), user = p.registered();
    p.gone(1, user);
    const person = p.company(2, user);
    const { stop, decide } = stopping(p, 2, true);
    decide();
    const mark = readFileSync(path.join(p.at('company-2'), REMOVED_FILE), 'utf8');
    const held = busy ? companyOwnership(p.dir, 'exclusive') : undefined;
    const r = remove(p, 'company-2', 'company-2', {}, stop);
    await r.run();
    held?.close();
    assert.deepEqual(r.calls, busy ? ['spawn', 'quit'] : [`spawn --company=${p.homes()[0]}`, 'quit'], 'busy: a plain start finds out, never a new company');
    assert.equal(readFileSync(path.join(p.at('company-2'), REMOVED_FILE), 'utf8'), mark);
    assert.deepEqual([p.who(p.start()), p.homes().length], [person, 1]);
  }
  const p = pc(t);
  p.gone(1);
  p.company(2, randomUUID());
  const { dir, stop, decide } = stopping(p, 2, true);
  decide();
  writeFileSync(path.join(dir, LOCAL_PROFILE_FILE), '{"id":');
  const own = remove(p, 'company-2', 'company-2', {}, stop);
  await own.run();
  assert.deepEqual([own.calls, p.homes(), existsSync(path.join(p.dir, NOTE))], [['spawn', 'quit'], [], false], 'gone already and nobody known: no home for a made-up person');
});

/** Runs `first` right before a finished file gets the removal mark's name, unless it is a stop's own. */
async function beforeMark(first: () => void, run: () => Promise<unknown>) {
  const real = { linkSync: fs.linkSync, renameSync: fs.renameSync };
  let left = 1;
  for (const name of ['linkSync', 'renameSync'] as const) {
    (fs as any)[name] = (from: string, to: string) => {
      if (path.basename(to) === REMOVED_FILE && !path.basename(from).startsWith('.stopping-') && left-- > 0) first();
      return real[name](from, to);
    };
  }
  syncBuiltinESMExports();
  try { return await run(); } finally { Object.assign(fs, real); syncBuiltinESMExports(); }
}

function sweep(p: Pc, trash: (dir: string) => void = (dir) => rmSync(dir, { recursive: true })) {
  return sweepRemoved({
    companies: p.companies, now: () => 1, trash: async (dir) => trash(dir), unregister: async () => {}, notify: () => {}, log: () => {},
    waitMs: 60, pollMs: 10, graceMs: 0,
  });
}

test('the folder got another company while the removal waited: that one is not touched', async (t) => {
  for (const [when, from] of [['turn', null], ['turn', 'company-2'], ['mark', null]] as const) {
    const p = pc(t), anna = p.registered(), ben = p.registered();
    p.gone(1, anna);
    p.company(2, anna);
    const swap = () => { rmSync(p.at('company-2'), { recursive: true }); p.company(2, ben); };
    let held: ReturnType<typeof companyOwnership> | undefined = when === 'turn' ? companyOwnership(p.dir, 'exclusive') : undefined;
    const r = remove(p, 'company-2', from, { setTimer: (fn) => { if (held) { held.close(); held = undefined; swap(); } fn(); } });
    assert.equal(await (when === 'mark' ? beforeMark(swap, () => code(r.run)) : code(r.run)), from ? 'none' : 'not_found');
    assert.deepEqual([existsSync(path.join(p.at('company-2'), REMOVED_FILE)), p.who('company-2').user], [false, ben]);
    assert.deepEqual(readdirSync(p.at('company-2')), [LOCAL_PROFILE_FILE]);
    assert.equal(existsSync(path.join(p.dir, NOTE)), false);
    if (from) assert.deepEqual(r.calls, ['spawn', 'quit'], 'its own window goes, and not to the other person');
  }
});

test('a drive that keeps no creation time, where a folder looks new after every write, still lets a company go', async (t) => {
  const real = fs.lstatSync;
  const asThere = async (run: () => Promise<unknown>) => { // as Node answers there: the last change in its place
    (fs as any).lstatSync = ((file: string, options: never) => {
      const stat = real(file, options) as unknown as fs.BigIntStats | undefined;
      if (stat?.isDirectory()) stat.birthtimeNs = stat.ctimeNs;
      return stat;
    }) as never;
    syncBuiltinESMExports();
    try { return await code(run); } finally { (fs as any).lstatSync = real; syncBuiltinESMExports(); }
  };
  for (const from of [null, 'company-2']) {
    const p = pc(t), anna = p.registered(), ben = p.registered();
    p.gone(1, anna);
    const person = p.company(2, anna);
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    const r = remove(p, 'company-2', from);
    assert.equal(await asThere(r.run), 'none');
    assert.ok(existsSync(path.join(p.at('company-2'), REMOVED_FILE)));
    assert.deepEqual([p.homes().length, p.who(p.start())], [1, person]);
    if (from) assert.deepEqual(r.calls, [`spawn --company=${p.homes()[0]}`, 'quit']);

    p.company(5, anna);
    let held: ReturnType<typeof companyOwnership> | undefined = companyOwnership(p.dir, 'exclusive');
    const swap = () => { rmSync(p.at('company-5'), { recursive: true }); p.company(5, ben); };
    const other = remove(p, 'company-5', null, { setTimer: (fn) => { if (held) { held.close(); held = undefined; swap(); } fn(); } });
    assert.equal(await asThere(other.run), 'not_found', 'another company in its place is still told apart');
    assert.deepEqual([existsSync(path.join(p.at('company-5'), REMOVED_FILE)), p.who('company-5').user], [false, ben]);
  }
});

test('a stop that is decided just before the mark stays the mark, with the goodbye it owes', async (t) => {
  const p = pc(t), user = p.registered();
  p.gone(1, user);
  const person = p.company(2, user);
  const { stop, decide } = stopping(p, 2, true);
  const owed = { name: 'a'.repeat(24) + '.json', parcel: { bye: 1 } };
  await beforeMark(() => decide(owed), remove(p, 'company-2').run);
  const mark = JSON.parse(readFileSync(path.join(p.at('company-2'), REMOVED_FILE), 'utf8'));
  assert.deepEqual([mark.stop, mark.owed], [stop, owed]);
  assert.deepEqual([p.homes().length, p.who(p.start())], [1, person]);
});

test('the app ends right after its company decided its own removal: the next start or the bin keeps the person', async (t) => {
  for (const next of ['start', 'bin'] as const) {
    const p = pc(t), anna = p.registered(), ben = p.registered();
    p.gone(1, ben);
    p.home(4, ben);
    const person = p.company(2, anna);
    stopping(p, 2, true).decide();
    if (next === 'bin') {
      const held = companyOwnership(p.dir, 'exclusive');
      assert.deepEqual(await sweep(p, () => assert.fail('nobody has looked after the person')), [{ id: 'company-2', removed: false }]);
      held.close();
      let there = 0;
      assert.deepEqual(await sweep(p, (dir) => { there = p.homes().length; rmSync(dir, { recursive: true }); }), [{ id: 'company-2', removed: true }]);
      assert.equal(there, 2, 'the home comes before the bin');
    }
    assert.deepEqual(p.who(p.start()), person, next);
    assert.equal(p.homes().length, 2);
  }
});

test('a start that cannot look after the person says so: nobody else\'s place, no new person', async (t) => {
  const p = pc(t), anna = p.registered(), ben = p.registered();
  p.gone(1, ben);
  p.home(4, ben);
  const person = p.company(2, anna);
  stopping(p, 2, true).decide();
  const before = readdirSync(p.dir).sort();
  const held = companyOwnership(p.dir, 'exclusive');
  assert.throws(p.start, { code: 'unavailable' });
  held.close();
  assert.deepEqual(readdirSync(p.dir).filter((name) => name.startsWith('company-')), before.filter((name) => name.startsWith('company-')));
  assert.deepEqual(p.who(p.start()), person);
});

test('a folder that is only meant for a company, or went at the last moment, is not where the window goes', async (t) => {
  for (const what of ['meant', 'made'] as const) {
    const p = pc(t), user = randomUUID();
    p.gone(1);
    const person = p.company(2, user);
    mkdirSync(p.folder(3));
    if (what === 'meant') writeFileSync(path.join(p.folder(3), LOCAL_PROFILE_FILE), JSON.stringify({ id: user, storeId: user, company: 'shop' }));
    else writeFileSync(path.join(p.folder(3), CREATING_FILE), JSON.stringify({ at: Date.now() }));
    const r = remove(p, 'company-2');
    await r.run();
    const [home] = p.homes();
    assert.deepEqual([r.calls, p.who(home), p.start()], [[`spawn --company=${home}`, 'quit'], person, home], what);
  }
  const p = pc(t), user = p.registered();
  p.gone(1, user);
  p.company(2, user);
  p.company(3, user);
  const r = remove(p, 'company-2', 'company-2', { visible: () => { p.gone(3); return true; } });
  await r.run();
  assert.deepEqual(r.calls, ['spawn', 'quit'], 'a plain start finds out');
});

test('one removal counts once: a late word of the same one does not put an earlier person first again', async (t) => {
  const p = pc(t), anna = p.registered(), ben = p.registered();
  p.gone(1, anna);
  p.company(2, anna);
  const his = p.company(3, ben);
  const { stop, decide } = stopping(p, 2, true);
  decide();
  p.start();
  await remove(p, 'company-3').run();
  await remove(p, 'company-2', 'company-2', {}, stop).run();
  await remove(p, 'company-2', 'company-2').run();
  assert.deepEqual([p.who(p.start()), p.homes().length], [his, 2]);
});

test('the disk cannot keep the home: the company stays; a drive that only cannot sync a folder holds nothing up', async (t) => {
  for (const errno of ['EIO', 'EINVAL']) {
    const p = pc(t), user = p.registered();
    p.gone(1, user);
    const person = p.company(2, user);
    const real = fs.fsyncSync;
    fs.fsyncSync = (fd) => { if (errno === 'EIO' || fs.fstatSync(fd).isDirectory()) throw Object.assign(new Error(errno), { code: errno }); real(fd); };
    syncBuiltinESMExports();
    try { assert.equal(await code(remove(p, 'company-2').run), errno === 'EIO' ? 'EIO' : 'none'); } finally { fs.fsyncSync = real; syncBuiltinESMExports(); }
    assert.equal(existsSync(path.join(p.at('company-2'), REMOVED_FILE)), errno !== 'EIO');
    assert.equal(existsSync(path.join(p.dir, NOTE)), errno !== 'EIO');
    if (errno === 'EIO') { assert.equal(p.start(), 'company-2'); await remove(p, 'company-2').run(); }
    assert.deepEqual([p.who(p.start()), p.homes().length], [person, 1]);
  }
});

test('switched off: the same single write, order, waits and errors as before, also while another decision runs', async (t) => {
  const p = pc(t, false), user = p.registered();
  p.gone(1, user);
  p.company(2, user);
  p.company(3, p.registered());
  using held = companyOwnership(p.dir, 'exclusive'); void held;
  const other = remove(p, 'company-3', 'company-2');
  const seen = await cut(99, 'before', other.run);
  assert.deepEqual([seen.steps, other.calls, other.waits], [[`writeFileSync ${REMOVED_FILE}`], ['sweep'], []]);
  assert.equal(await code(remove(p, 'company-3', 'company-2').run), 'not_found');
  assert.equal(await code(remove(p, 'company-2', 'company-2', {}, 'e'.repeat(64)).run), 'conflict');

  let marked: boolean | undefined;
  const own = remove(p, 'company-2', 'company-2', { visible: () => { marked = existsSync(path.join(p.at('company-2'), REMOVED_FILE)); return true; } });
  const steps = (await cut(99, 'before', own.run)).steps;
  assert.equal(marked, true, 'the mark comes first');
  assert.deepEqual([steps[0], own.waits.length], [`writeFileSync ${REMOVED_FILE}`, 1]);
  assert.deepEqual([p.homes(), existsSync(path.join(p.dir, NOTE)), readdirSync(p.dir).filter((name) => name.startsWith('.home-'))], [[], false, []]);
  assert.equal(own.calls.at(-1), 'quit');
});

test('switched off: a note left from before is not read', (t) => {
  const p = pc(t, false), user = randomUUID();
  p.gone(1);
  p.home(2);
  p.home(3, user);
  writeFileSync(path.join(p.dir, NOTE), JSON.stringify({ user }), { mode: 0o600 });
  assert.equal(p.start(), 'company-2');
  lastCompany.on = true;
  assert.equal(p.start(), 'company-3');
});
