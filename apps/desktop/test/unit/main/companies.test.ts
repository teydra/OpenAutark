// B-072 several companies on one PC, main's side (src/main/companies.ts): the folder rule (the first company is the app's
// own folder, the others "<first> Companies/<id>" beside it), the --company=<id> flag and its id check, the start
// arguments of each company, and the host op company.open on real temp folders with a fake spawn: a new company is a
// folder and then a start, the first company starts without the flag, the company that asks only shows its window,
// the asking window stays open beside the other one (07.12.2026: side by side, nothing hidden). HostServices routes the op and says 'unavailable' without it. The
// start command (the AppImage on Linux), the wake after an update from run-state.json, and the emergency stop of the
// other companies against a local test server standing in for their runtimes. 16.11.2026: a company with the removal
// mark is neither opened, woken nor started, and a plain start with the first one removed opens the next one left.
// 21.12.2026: nor is a folder that holds no company (only logs\, or nothing), however new, while a new one from "+" (its
// creation mark) is.
// Owns: these assertions only. Never: starts a process or touches the real data folders.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  COMPANY_FLAG, appCommand, callCompany, companiesDir, companyArgs, companyDir, companyFlag, openCompany, remainingCompanies, startCompanyAfterQuit, startFlag, startingCompany, stopOtherCompanies, wakeCompanies, wakeWhenUp,
  type CompanyOpenDeps,
} from '../../../src/main/companies.ts';
import { CREATING_FILE } from '../../../src/host/company-folder.ts';
import { HostServices, type HostServicesDeps } from '../../../src/main/host-services.ts';
import { launchWindowsCompanies } from '../../../src/main/launcher-companies.ts';
import { sharedValueFile } from '../../../src/shared/model/settings-files.ts';
import { writeRunState } from '../../../src/main/launcher.ts';
import { launcherArgs } from '../../../src/main/launcher-windows.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { nextCompanyId, REMOVED_FILE } from '../../../src/shared/model/companies.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-companies-'));
/** A company folder that holds a company (its database), as every company that ever ran does. */
const makeCompany = (folder: string) => { mkdirSync(folder, { recursive: true }); writeFileSync(path.join(folder, 'workforce.db'), 'db'); };
after(() => rmSync(tmp, { recursive: true, force: true }));

test('the first company is the app folder; the others lie beside it in "<first> Companies/<id>"', () => {
  const first = path.join(tmp, 'Roaming', 'Autark');
  assert.equal(companiesDir(first), path.join(tmp, 'Roaming', 'Autark Companies'));
  assert.equal(companyDir(first, 'company-2'), path.join(tmp, 'Roaming', 'Autark Companies', 'company-2'));
  assert.ok(!companyDir(first, 'x').startsWith(`${first}${path.sep}`), 'never inside the first folder (its backup and watcher)');
});

test('--company=<id>: the last valid one counts; a bad id is no company (the first starts)', () => {
  assert.equal(companyFlag(['Autark.exe']), null);
  assert.equal(companyFlag(['Autark.exe', '--background', '--company=company-2']), 'company-2');
  assert.equal(companyFlag(['electron.exe', '.', '--company=a', '--company=b-3']), 'b-3');
  for (const bad of ['--company=', '--company=../x', '--company=..\\x', '--company=A', '--company=-x', `--company=${'a'.repeat(41)}`, '--company=a b', '--company']) {
    assert.equal(companyFlag(['Autark.exe', bad]), null, bad);
  }
  assert.equal(companyFlag(['Autark.exe', '--company=good', '--company=../bad']), 'good', 'a bad flag later does not undo a good one');
  assert.deepEqual(companyArgs(null), []);
  assert.deepEqual(companyArgs('company-2'), [`${COMPANY_FLAG}company-2`]);
  assert.deepEqual(launcherArgs(null), ['--background', '--launcher'], 'the first company starts exactly as before');
  assert.deepEqual(launcherArgs('company-2'), ['--background', '--launcher', '--company=company-2']);
});

test('2#5: a start from a terminal opens the folder a Start-menu start opens – from any working folder, every time', () => {
  const first = path.join(tmp, 'term', 'Autark');
  const companies = { first, dir: companiesDir(first) };
  makeCompany(path.join(companies.dir, 'company-2'));
  mkdirSync(first, { recursive: true });
  // index.ts: the plain start keeps Electron's userData (the first company); the single-instance lock lives in that folder.
  const folder = (argv: string[]) => { const id = startingCompany(companyFlag(argv), companies); return id === undefined ? undefined : id ? companyDir(first, id) : first; };
  const cwd = process.cwd();
  try {
    const menu = folder(['Autark.exe']);
    process.chdir(os.tmpdir());
    assert.equal(folder(['C:\\Program Files\\Autark\\Autark.exe']), menu, 'a terminal start: the same folder, so the same lock and one window');
    assert.equal(folder(['Autark.exe']), first, 'again: the first company, never a fresh folder beside it');
    assert.equal(folder(['Autark.exe', '--company=company-2']), companyDir(first, 'company-2'), 'only a company flag opens another company');
  } finally { process.chdir(cwd); }
  // D2 (20.12.2026): the first company's data that this version cannot carry no longer locks it in a repair screen – its
  // runtime keeps those tables in quarantine and opens (test/unit/db/quarantine.test.ts), so a plain start is never stuck.
});

test('ids of new companies: company-2, then the next free one', () => {
  assert.equal(nextCompanyId([]), 'company-2');
  assert.equal(nextCompanyId(['company-2', 'company-3', 'teydra']), 'company-4');
  assert.equal(nextCompanyId(['company-3']), 'company-2');
});

function bench(current: string | null, name: string) {
  const dir = path.join(tmp, name, 'Autark Companies');
  const calls: string[] = [];
  const deps: CompanyOpenDeps = {
    dir,
    current,
    spawn: (args) => { calls.push(`spawn ${args.join(' ')}`.trim()); },
    show: () => { calls.push('show'); },
  };
  return { dir, calls, deps };
}

test('company.open: a new company is a folder, then its start; this window stays open beside it', () => {
  const b = bench(null, 'create');
  assert.deepEqual(openCompany({ create: true }, b.deps), { ok: true, id: 'company-2' });
  assert.ok(existsSync(path.join(b.dir, 'company-2')), 'the folder exists before the start');
  assert.deepEqual(b.calls, ['spawn --company=company-2'], 'nothing hidden: side by side');
  assert.deepEqual(openCompany({ create: true }, b.deps), { ok: true, id: 'company-3' }, 'the next free id');
  assert.deepEqual(openCompany({ create: true, id: 'teydra' }, b.deps), { ok: true, id: 'teydra' }, 'with an id: that folder');
  assert.ok(existsSync(path.join(b.dir, 'teydra')));
});

test('B-078 company.open start: the company menu\'s "+" starts a new company with --start=join (Eine-ID: no role); startFlag reads it back', () => {
  const b = bench(null, 'start');
  const code = (fn: () => unknown) => { try { fn(); return 'none'; } catch (error) { return (error as WorkforceError).code; } };
  openCompany({ create: true, start: 'join' }, b.deps);
  openCompany({ create: true, start: 'new' }, b.deps);
  assert.deepEqual(b.calls.filter((call) => call.startsWith('spawn')), [
    'spawn --company=company-2 --start=join', 'spawn --company=company-3 --start=new',
  ], "CEO 17.12.2026 (#281): 'new' goes straight into setting up, past the choice card");
  assert.equal(startFlag(['app.exe', '--company=company-3', '--start=new']), 'new');
  for (const old of ['boss', 'mine', 'employee']) assert.equal(code(() => openCompany({ create: true, start: old } as never, b.deps)), 'bad_request', old);
  assert.equal(startFlag(['app.exe', '--company=company-2', '--start=join']), 'join');
  assert.equal(startFlag(['app.exe', '--start=mine']), undefined, 'the old role starts are plain starts');
  assert.equal(startFlag(['app.exe', '--start=boss']), undefined, 'an unknown start is a plain start');
  assert.equal(startFlag(['app.exe']), undefined);
});

test('company.open: the first company starts without a flag, another by id; the asking company only shows itself', () => {
  const b = bench('company-2', 'switch');
  makeCompany(path.join(b.dir, 'company-2'));
  makeCompany(path.join(b.dir, 'company-5'));
  assert.deepEqual(openCompany({}, b.deps), { ok: true, id: null });
  assert.deepEqual(openCompany({ id: null }, b.deps), { ok: true, id: null });
  assert.deepEqual(openCompany({ id: 'company-5' }, b.deps), { ok: true, id: 'company-5' });
  assert.deepEqual(b.calls, ['spawn', 'spawn', 'spawn --company=company-5']);
  b.calls.length = 0;
  assert.deepEqual(openCompany({ id: 'company-2' }, b.deps), { ok: true, id: 'company-2' });
  assert.deepEqual(b.calls, ['show'], 'no second start, nothing hidden');
  const first = bench(null, 'first');
  openCompany({}, first.deps);
  assert.deepEqual(first.calls, ['show']);
});

test('company.open: a bad or unknown id is refused before anything starts; a refused start keeps this window', () => {
  const b = bench(null, 'refused');
  const code = (fn: () => unknown) => { try { fn(); return 'none'; } catch (error) { return (error as WorkforceError).code; } };
  assert.equal(code(() => openCompany({ id: '../evil' }, b.deps)), 'bad_request');
  assert.equal(code(() => openCompany({ id: 'Company' }, b.deps)), 'bad_request');
  assert.equal(code(() => openCompany({ create: 'yes' } as never, b.deps)), 'bad_request');
  assert.equal(code(() => openCompany({ id: 'company-9' }, b.deps)), 'not_found');
  assert.deepEqual(b.calls, []);
  assert.ok(!existsSync(path.join(b.dir, '..', '..', 'evil')));
  const failing = bench(null, 'spawn-fails');
  failing.deps.spawn = () => { throw new Error('EACCES'); };
  assert.equal(code(() => openCompany({ create: true }, failing.deps)), 'unavailable');
  assert.deepEqual(failing.calls, [], 'the window stays when the start was refused');
});

test('HostServices routes company.open to main/companies.ts; without it (a test profile) it is unavailable', async () => {
  const seen: unknown[] = [];
  const deps = { openCompany: (args: unknown) => { seen.push(args); return { ok: true, id: 'company-2' }; } } as unknown as HostServicesDeps;
  const host = new HostServices(deps);
  assert.deepEqual(await host.handle({ id: 1, type: 'host', op: 'company.open', args: { create: true } }), { ok: true, id: 'company-2' });
  assert.deepEqual(seen, [{ create: true }]);
  const none = new HostServices({} as unknown as HostServicesDeps);
  await assert.rejects(none.handle({ id: 2, type: 'host', op: 'company.open', args: {} }), (error: WorkforceError) => error.code === 'unavailable');
});

test('a company starts from the same app: the AppImage itself on Linux, electron <app> in development', () => {
  assert.deepEqual(appCommand(['--company=c'], { execPath: 'C:/A/Autark.exe', argv: ['C:/A/Autark.exe', '--background'] }), ['C:/A/Autark.exe', ['--company=c']]);
  assert.deepEqual(appCommand(['--x'], { execPath: '/x/electron', defaultApp: true, argv: ['/x/electron', '/repo/app', '--y'] }), ['/x/electron', ['/repo/app', '--x']]);
  const mounted = { execPath: '/tmp/.mount_ab12/autark', appImage: '/home/ann/Autark.AppImage', argv: ['/tmp/.mount_ab12/autark'] };
  assert.deepEqual(appCommand(['--x'], mounted), ['/home/ann/Autark.AppImage', ['--x']], 'never the opener\'s own mount, which ends with it');
});

test('a company that was started while it ended starts itself again: the same company, in the background unless a person asked', () => {
  const started: string[][] = [];
  const relaunch = () => undefined;
  const after: Parameters<typeof startCompanyAfterQuit>[3] = (next, electron) => {
    assert.deepEqual([next.platform, next.pid, electron], [process.platform, process.pid, relaunch], 'once this process has ended');
    started.push(next.args);
  };
  startCompanyAfterQuit('company-2', false, relaunch, after);
  startCompanyAfterQuit('company-2', true, relaunch, after);
  startCompanyAfterQuit(null, true, relaunch, after);
  assert.deepEqual(started, [['--company=company-2', '--background'], ['--company=company-2'], []]);
});

test('20.12.2026: after an update the others start once this company\'s runtime is up, after the limit when it does not come up, or when it quits first – once', async () => {
  const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
  let woke = 0;
  let up!: () => void;
  let quit!: () => void;
  wakeWhenUp(new Promise<void>((resolve) => { up = resolve; }), () => { woke++; }, { limitMs: 10_000, onQuit: (listener) => { quit = listener; } });
  await tick();
  assert.equal(woke, 0, 'nothing beside this company\'s own start');
  up();
  await tick();
  assert.equal(woke, 1);
  quit();
  assert.equal(woke, 1, 'a quit after the wake wakes nobody again');
  let late = 0;
  wakeWhenUp(new Promise<void>(() => undefined), () => { late++; }, { limitMs: 20 });
  await tick(80);
  assert.equal(late, 1, 'a runtime that never comes up keeps none of them off');
  let failed = 0;
  wakeWhenUp(Promise.reject(new Error('runtime gone')), () => { failed++; }, { limitMs: 20 });
  await tick(80);
  assert.equal(failed, 1, 'a failed wait wakes them too, and only once');
  let quitFirst = 0;
  let quitNow!: () => void;
  wakeWhenUp(new Promise<void>(() => undefined), () => { quitFirst++; }, { limitMs: 10_000, onQuit: (listener) => { quitNow = listener; } });
  quitNow();
  await tick(20);
  assert.equal(quitFirst, 1, 'the person quits this company while its window is still empty: the others start now, not never');
});

test('after an update the companies that were running start again in the background; one the person quit stays off', () => {
  const dir = path.join(tmp, 'wake', 'Autark Companies');
  const company = (id: string, state?: object) => {
    mkdirSync(path.join(dir, id), { recursive: true });
    if (state) writeFileSync(path.join(dir, id, 'run-state.json'), JSON.stringify(state));
  };
  company('company-2', { state: 'running', at: 1, pid: 7 });
  company('company-3', { state: 'quit', by: 'person', at: 1 });
  company('company-4');
  company('company-5', { state: 'running', at: 1 });
  company('company-6', { state: 'quit', by: 'launcher', at: 1, capped: 1 });
  company('Not An Id', { state: 'running', at: 1 });
  const first = path.join(tmp, 'wake', 'Autark');
  const started: string[][] = [];
  const woken = wakeCompanies({ first, dir }, null, (args) => { started.push(args); if (args[0] === '--company=company-5') throw new Error('EACCES'); });
  assert.deepEqual(woken.sort(), ['company-2', 'company-5'], 'a refused start does not stop the others');
  assert.deepEqual(started.sort(), [['--company=company-2', '--background'], ['--company=company-5', '--background']]);
  assert.deepEqual(wakeCompanies({ first: path.join(tmp, 'wake', 'gone'), dir: path.join(tmp, 'wake', 'missing') }, null, () => assert.fail('nothing to start')), []);

  // F25 (16.11.2026): company-2 pressed Update – its relaunch wakes the first company (it was running) and the others, never itself.
  mkdirSync(first, { recursive: true });
  writeFileSync(path.join(first, 'run-state.json'), JSON.stringify({ state: 'running', at: 1 }));
  const again: string[][] = [];
  assert.deepEqual(wakeCompanies({ first, dir }, 'company-2', (args) => { again.push(args); }), [null, 'company-5']);
  assert.deepEqual(again, [['--background'], ['--company=company-5', '--background']], 'the first company starts without a flag');
  writeFileSync(path.join(first, 'run-state.json'), JSON.stringify({ state: 'quit', by: 'person', at: 2 }));
  assert.deepEqual(wakeCompanies({ first, dir }, 'company-5', () => undefined), ['company-2'], 'a first company the person quit stays off');
  // 25.4.26 (09.12.2026): the installer closed the first company while the install ran – its quit is the update's (launcher.ts quitBy): it starts again
  writeFileSync(path.join(first, 'run-state.json'), JSON.stringify({ state: 'quit', by: 'update', at: 3 }));
  assert.deepEqual(wakeCompanies({ first, dir }, 'company-5', () => undefined), [null, 'company-2'], 'a company the install ended starts again');
});

test('16.11.2026 a removed company is never opened, woken or started; a plain start with the first one removed opens the next', () => {
  const first = path.join(tmp, 'gone', 'Autark');
  const dir = companiesDir(first);
  const companies = { first, dir };
  const mark = (folder: string) => { mkdirSync(folder, { recursive: true }); writeFileSync(path.join(folder, REMOVED_FILE), '{"at":1}\n'); };
  for (const id of ['company-2', 'company-3', 'company-10']) makeCompany(path.join(dir, id));
  mkdirSync(first, { recursive: true });
  mkdirSync(path.join(dir, 'logins', 'claude'), { recursive: true }); // this PC's plan logins: never a company
  assert.deepEqual(remainingCompanies(companies), [null, 'company-2', 'company-3', 'company-10']);
  assert.equal(startingCompany(null, companies), null, 'a plain start: the first company');
  assert.equal(startingCompany('company-3', companies), 'company-3');
  assert.equal(startingCompany('company-9', companies), undefined, 'a flag whose folder is gone starts nothing (Electron would make it anew)');
  mark(path.join(dir, 'company-2'));
  assert.equal(startingCompany('company-2', companies), undefined, 'its own start at sign-in ends at once');
  assert.deepEqual(remainingCompanies(companies), [null, 'company-3', 'company-10']);
  const b = bench(null, 'unused');
  b.deps.dir = dir;
  assert.throws(() => openCompany({ id: 'company-2' }, b.deps), (error: WorkforceError) => error.code === 'not_found');
  assert.deepEqual(b.calls, []);
  writeFileSync(path.join(dir, 'company-2', 'run-state.json'), JSON.stringify({ state: 'running', at: 1 }));
  assert.deepEqual(wakeCompanies(companies, 'company-3', () => undefined), [], 'never woken after an update');
  mark(first);
  assert.equal(startingCompany(null, companies), 'company-3', 'the first one removed: a plain start opens the next one left');
  assert.deepEqual(remainingCompanies(companies), ['company-3', 'company-10']);
});

test('21.12.2026 a folder that holds no company (only logs\\ a wake helper wrote, no longer young) is no company: not listed, started or opened; a new one is', () => {
  const first = path.join(tmp, 'leftover', 'Autark');
  const dir = companiesDir(first);
  const companies = { first, dir };
  mkdirSync(path.join(dir, 'company-2'), { recursive: true });
  writeFileSync(path.join(dir, 'company-2', 'workforce.db'), 'db');
  mkdirSync(path.join(dir, 'company-7', 'logs'), { recursive: true });
  writeFileSync(path.join(dir, 'company-7', 'logs', 'sleeper.log'), 'wake helper started\n');
  const old = new Date(Date.now() - 60 * 60_000);
  for (const entry of [path.join(dir, 'company-7', 'logs', 'sleeper.log'), path.join(dir, 'company-7', 'logs'), path.join(dir, 'company-7')]) utimesSync(entry, old, old);
  mkdirSync(first, { recursive: true });
  assert.deepEqual(remainingCompanies(companies), [null, 'company-2']);
  assert.equal(startingCompany('company-7', companies), undefined, 'its helper\'s start of it ends at once');
  const b = bench(null, 'unused-leftover');
  b.deps.dir = dir;
  assert.throws(() => openCompany({ id: 'company-7' }, b.deps), (error: WorkforceError) => error.code === 'not_found');
  assert.deepEqual(b.calls, []);
  assert.deepEqual(openCompany({ create: true }, b.deps), { ok: true, id: 'company-3' }, 'the "+" makes a new folder');
  assert.deepEqual(readdirSync(path.join(dir, 'company-3')), [CREATING_FILE], 'with its creation mark alone');
  assert.equal(startingCompany('company-3', companies), 'company-3', 'no files yet, but the mark: a company in creation starts');
  assert.deepEqual(remainingCompanies(companies), [null, 'company-2', 'company-3']);
});

// 21.12.2026: a wake registration started "Autark.exe --company=person-memory --background" and a whole runtime ran there,
// listed as "Unnamed company (person-memory)". logins and person-memory lie beside the companies but are none – whatever
// they hold (a db, a run-state that says running, a logon opt-in), nothing starts, wakes, opens or lists them.
test('21.12.2026 logins and person-memory are no companies: a start for them ends at once; never woken, opened, listed or started at logon', () => {
  const first = path.join(tmp, 'reserved', 'Autark');
  const dir = companiesDir(first);
  const companies = { first, dir };
  const on = '{"preferences": {"openAtLogin": true}}';
  for (const id of ['company-2', 'logins', 'person-memory']) {
    const folder = path.join(dir, id);
    mkdirSync(path.join(folder, 'references'), { recursive: true });
    writeFileSync(path.join(folder, 'workforce.db'), 'db');
    writeFileSync(path.join(folder, 'settings.json'), on);
    writeFileSync(path.join(folder, 'run-state.json'), JSON.stringify({ state: 'running', at: 1 }));
  }
  writeFileSync(path.join(dir, 'person-memory', 'references', 'note.md'), 'the person\'s own words');
  mkdirSync(first, { recursive: true });
  writeFileSync(path.join(first, 'settings.json'), on);

  for (const id of ['logins', 'person-memory']) {
    assert.equal(companyFlag(['Autark.exe', `--company=${id}`, '--background']), id, `${id}: read as asked, never mistaken for the first company`);
    assert.equal(startingCompany(companyFlag(['Autark.exe', `--company=${id}`, '--background']), companies), undefined, `${id}: its start ends at once (index.ts quits)`);
    const b = bench(null, `reserved-open-${id}`);
    b.deps.dir = dir;
    assert.throws(() => openCompany({ id }, b.deps), (error: WorkforceError) => error.code === 'bad_request' || error.code === 'not_found', id);
    assert.deepEqual(b.calls, [], `${id}: nothing spawned`);
  }
  assert.deepEqual(remainingCompanies(companies), [null, 'company-2']);
  const woken: string[][] = [];
  assert.deepEqual(wakeCompanies(companies, null, (args) => { woken.push(args); }), ['company-2']);
  assert.deepEqual(woken, [['--company=company-2', '--background']], 'after an update of the first: only the other company, though all three say running');
  const logon: string[][] = [];
  launchWindowsCompanies({ companies, current: null, dataDir: first, bootAt: 1000, start: (args) => logon.push(args) });
  assert.ok(logon.every((args) => !args.some((arg) => /logins|person-memory/.test(arg))), JSON.stringify(logon));
  assert.equal(readFileSync(path.join(dir, 'person-memory', 'references', 'note.md'), 'utf8'), 'the person\'s own words', 'its files stay as they are');
});

test('21.12.2026 (11:03) a removed company\'s folder that a helper made again a moment ago is still no company: no start of any kind builds one in it', () => {
  const first = path.join(tmp, 'remade', 'Autark');
  const dir = companiesDir(first);
  const companies = { first, dir };
  mkdirSync(first, { recursive: true });
  writeFileSync(path.join(first, 'workforce.db'), 'db');
  mkdirSync(path.join(dir, 'company-3'), { recursive: true });
  writeFileSync(path.join(dir, 'company-3', 'workforce.db'), 'db');
  mkdirSync(path.join(dir, 'company-7', 'logs'), { recursive: true }); // just now: the folder and its log are young
  writeFileSync(path.join(dir, 'company-7', 'logs', 'sleeper.log'), 'waiting for a wake at the meeting server\n');
  mkdirSync(path.join(dir, 'company-8')); // empty, just now, but not made by "+"
  assert.equal(startingCompany('company-7', companies), undefined, 'a wake, work that came due or its own task: ends at once');
  assert.equal(startingCompany('company-8', companies), undefined);
  assert.deepEqual(remainingCompanies(companies), [null, 'company-3'], 'a plain start never opens it either');
  const shared = sharedValueFile(dir, 'preferences.openAtLogin'); // 06:50: every company counts as opted in at sign-in
  mkdirSync(path.dirname(shared), { recursive: true });
  writeFileSync(shared, JSON.stringify({ value: true }));
  const started: string[][] = [];
  launchWindowsCompanies({ companies, current: null, dataDir: first, bootAt: Date.now(), start: (args) => { started.push(args); } });
  assert.deepEqual(started.map((args) => args.at(-1)), [`${COMPANY_FLAG}company-3`], 'the sign-in start of the others leaves it out');
  rmSync(path.join(dir, 'company-7'), { recursive: true });
  assert.equal(startingCompany('company-7', companies), undefined, 'a folder that is gone is never made a company either');
});

test('the emergency stop reaches every other running company through its runtime.json; never this one, a gone or a broken one', async () => {
  const seen: Array<{ url?: string; method?: string; auth?: string; body: string }> = [];
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => { body += chunk; });
    req.on('end', () => {
      seen.push({ url: req.url, method: req.method, auth: req.headers.authorization, body });
      const failed = req.headers.authorization === 'Bearer tok-error';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(failed ? { id: 1, error: { code: 'forbidden', message: 'no' } } : { id: 1, result: { stopped: true } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const first = path.join(tmp, 'stop', 'Autark');
  const dir = companiesDir(first);
  const runtime = (folder: string, value: object | string) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'runtime.json'), typeof value === 'string' ? value : JSON.stringify(value));
  };
  try {
    runtime(first, { port, token: 'tok-first', pid: process.pid });
    runtime(path.join(dir, 'company-2'), { port, token: 'tok-own', pid: process.pid });
    runtime(path.join(dir, 'company-3'), { port, token: 'tok-3', pid: process.pid });
    runtime(path.join(dir, 'company-4'), { port, token: 'tok-gone', pid: 2147483647 }); // that runtime ended: its port may be anyone's now
    runtime(path.join(dir, 'company-5'), '{broken');
    runtime(path.join(dir, 'company-8'), { port: 70_000, token: 'tok-8', pid: process.pid });
    runtime(path.join(dir, 'company-9'), { port, token: 'tok\r\nX-Evil: 1', pid: process.pid });
    runtime(path.join(dir, 'Not An Id'), { port, token: 'tok-no-id', pid: process.pid });
    mkdirSync(path.join(dir, 'company-6'), { recursive: true }); // never started
    await stopOtherCompanies({ first, dir }, path.join(dir, 'company-2'));
    assert.deepEqual(seen.map((call) => call.auth).sort(), ['Bearer tok-3', 'Bearer tok-first']);
    for (const call of seen) {
      assert.equal(call.method, 'POST');
      assert.equal(call.url, '/rpc');
      assert.deepEqual(JSON.parse(call.body), { id: 1, method: 'work.stop' });
    }
    seen.length = 0;
    await stopOtherCompanies({ first, dir }, first);
    assert.deepEqual(seen.map((call) => call.auth).sort(), ['Bearer tok-3', 'Bearer tok-own'], 'from the first company: the others');
    runtime(path.join(dir, 'company-7'), { port, token: 'tok-error', pid: process.pid });
    assert.equal(await callCompany(path.join(dir, 'company-3'), 'work.stop'), true);
    assert.equal(await callCompany(path.join(dir, 'company-7'), 'work.stop'), false, 'an error answer is no stop');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.equal(await callCompany(path.join(dir, 'company-3'), 'work.stop'), false, 'nothing listens: false, no throw');
});

test('a Windows launcher recovers only opted-in profiles not yet started this boot, even with no own task', () => {
  const first = path.join(tmp, 'logon', 'Autark'), dir = companiesDir(first);
  function profile(folder: string, settings: string, state?: 'old-system-quit' | 'this-boot-quit') {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'settings.json'), settings);
    if (state) writeRunState(folder, { state: 'quit', by: state === 'old-system-quit' ? 'system' : 'person', at: state === 'old-system-quit' ? 500 : 1500 });
    return folder;
  }
  const on = '{/* comment */"preferences": {"openAtLogin": true,},}', off = '{"preferences": {"openAtLogin": false}}';
  profile(first, on, 'old-system-quit');
  profile(path.join(dir, 'company-2'), on, 'old-system-quit');
  profile(path.join(dir, 'company-3'), off, 'old-system-quit');
  profile(path.join(dir, 'company-4'), on, 'old-system-quit');
  profile(path.join(dir, 'company-5'), on, 'this-boot-quit');
  profile(path.join(dir, 'company-6'), '{"preferences": {"openAtLogin": "true"}}');
  profile(path.join(dir, 'company-7'), '{ malformed');
  const removed = profile(path.join(dir, 'company-8'), on);
  writeFileSync(path.join(removed, REMOVED_FILE), '');
  const calls: string[][] = [], helped: string[] = [];
  assert.equal(launchWindowsCompanies({
    companies: { first, dir }, current: 'company-2', dataDir: path.join(dir, 'company-2'), bootAt: 1000,
    start: args => calls.push(args), helper: (_dir, args) => helped.push(...args),
  }), 'login');
  assert.deepEqual(calls, [
    ['--background', '--launcher', '--launcher-peer'],
    ['--background', '--launcher', '--launcher-peer', '--company=company-4'],
  ]);
  assert.deepEqual(helped, ['--company=company-3', '--company=company-6'], '12.1.3: "Wake while closed" is on for these two; unreadable settings start nothing');
});

test('the PC\'s one "Keep agents running" decides for every company; without a readable one each company\'s own file does', () => {
  const first = path.join(tmp, 'shared-logon', 'Autark'), dir = companiesDir(first), dataDir = path.join(dir, 'company-2');
  const other = path.join(dir, 'company-3');
  for (const folder of [first, dataDir, other]) mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(first, 'settings.json'), '{}');
  writeFileSync(path.join(dataDir, 'settings.json'), '{"preferences": {"openAtLogin": true}}');
  writeFileSync(path.join(other, 'settings.json'), '{"preferences": {"openAtLogin": false}}');
  const file = sharedValueFile(dir, 'preferences.openAtLogin');
  mkdirSync(path.dirname(file), { recursive: true });
  const launch = (shared: string) => {
    writeFileSync(file, shared);
    const calls: string[][] = [];
    const self = launchWindowsCompanies({ companies: { first, dir }, current: 'company-2', dataDir, bootAt: 1000, start: args => calls.push(args) });
    return { self, others: calls.map(args => args.at(-1)) };
  };
  assert.deepEqual(launch('{"value":true}\n'), { self: 'login', others: ['--launcher-peer', '--company=company-3'] }, 'on: all of them, whatever their own files say');
  assert.deepEqual(launch('{"value":false}\n'), { self: 'wake', others: [] }, 'off: none opens at every sign-in');
  for (const unread of ['{"val', '{"value":null}\n']) assert.deepEqual(launch(unread), { self: 'login', others: [] }, `${unread.trim()}: each company's own file`);
});

test('a company is the only start when First and all siblings opted out; isolated test profiles never start', () => {
  const first = path.join(tmp, 'single-logon', 'Autark'), dir = companiesDir(first), dataDir = path.join(dir, 'company-2');
  const later = path.join(dir, 'company-3');
  for (const folder of [first, dataDir, later]) mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(first, 'settings.json'), '{"devices": {"wakeHelper": false}}'); // default First company: false
  writeFileSync(path.join(dataDir, 'settings.json'), '{"preferences": {"openAtLogin": true}}');
  writeFileSync(path.join(later, 'settings.json'), '{"preferences": {"openAtLogin": false}, "devices": {"wakeHelper": false}}');
  const calls: string[][] = [];
  const invokes = {
    current: 'company-2', dataDir, bootAt: 1000,
    start: (args: string[]) => calls.push(args), helper: (_dir: string, args: string[]) => calls.push(args),
  };
  assert.equal(launchWindowsCompanies({ ...invokes, companies: { first, dir } }), 'login');
  assert.equal(launchWindowsCompanies({ ...invokes, companies: null }), 'off', 'WORKFORCE_TEST_DATA cannot start despite its opted-in settings');
  assert.equal(launchWindowsCompanies({ ...invokes, current: null, dataDir: first, companies: { first, dir }, peer: true }), 'off', 'First also cannot be started by an old task');
  assert.deepEqual(calls, [], 'no extra processes started');
});
