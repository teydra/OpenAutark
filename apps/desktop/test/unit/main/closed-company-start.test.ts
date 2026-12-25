// 12.1.3 (23.12.2026): a closed company after a restart of the PC. A notebook had three companies, "Keep agents running" off and
// "Wake while closed" on; one was open after its restart, for the others every device said "the PC is off". These tests run what
// src/main/index.ts does with a launcher start – launcher-companies.ts (which switch lets it start), launcher.ts (the decision),
// sleeper.ts (the wake helper) – over real small files: each switch, each kind of need, each way the last run ended; the care
// for the other companies of the PC at a sign-in and beside a running one.
// Owns: these assertions only. Never: spawns a process, registers a task or touches the person's data.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { companiesDir, startingCompany } from '../../../src/main/companies.ts';
import { beginLaunch, writeRunState } from '../../../src/main/launcher.ts';
import { launchFlags } from '../../../src/main/app-paths.ts';
import { helpClosedCompanies, launchWindowsCompanies, ordinaryLaunchMode } from '../../../src/main/launcher-companies.ts';
import { linuxAutostartEntry } from '../../../src/main/launcher-tasks.ts';
import { WAKE_FILE, sleeperAtLaunch, startSleeper } from '../../../src/main/sleeper.ts';
import { REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import type { RunState } from '../../../src/shared/model/launch.ts';

const MIN = 60_000, NOW = Date.UTC(2026, 11, 23, 12, 0), BOOT = NOW - 120 * MIN;
const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-closed-start-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

interface Closed { openAtLogin?: boolean; wakeHelper?: boolean; settings?: string; work?: { open: boolean; next: number | null; removed?: true }; run?: RunState; wakeFile?: boolean }
function company(folder: string, closed: Closed): string {
  const { openAtLogin = false, wakeHelper = true, work = { open: false, next: null }, run, wakeFile = wakeHelper } = closed;
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'workforce.db'), 'db');
  writeFileSync(path.join(folder, 'settings.json'), closed.settings ?? JSON.stringify({ preferences: { openAtLogin }, devices: { wakeHelper } }));
  writeFileSync(path.join(folder, 'work-state.json'), JSON.stringify({ v: 1, at: NOW - 180 * MIN, ...work }));
  if (wakeFile) writeFileSync(path.join(folder, WAKE_FILE), '{}');
  if (run) writeRunState(folder, run);
  return folder;
}

const NEEDS = { open: { open: true, next: null }, passed: { open: false, next: NOW - 10 * MIN }, later: { open: false, next: NOW + 120 * MIN }, nothing: { open: false, next: null } };
const ENDS = {
  'the PC restarted': { state: 'quit', by: 'system', at: BOOT - 60 * MIN },
  'the power went': { state: 'running', at: BOOT - 60 * MIN },
  'the person quit before the restart': { state: 'quit', by: 'person', at: BOOT - 60 * MIN },
  'the person quit 2 minutes ago': { state: 'quit', by: 'person', at: NOW - 2 * MIN },
  'the person quit an hour ago, same session': { state: 'quit', by: 'person', at: NOW - 60 * MIN },
  'an update, 2 minutes ago': { state: 'quit', by: 'update', at: NOW - 2 * MIN },
  'an update before the restart': { state: 'quit', by: 'update', at: BOOT - 60 * MIN },
  'a crash': { state: 'running', at: NOW - 60 * MIN },
  'the third crash in 30 minutes': { state: 'running', at: NOW - MIN, ends: [NOW - 5 * MIN, NOW - 3 * MIN], fails: 2 },
} satisfies Record<string, RunState>;
type End = keyof typeof ENDS;
type Outcome = 'opens' | 'helper' | 'closed';
const all = (outcome: Outcome) => [outcome, outcome, outcome, outcome] as const;

// "Wake while closed" alone:                                 open work, a due time passed, a due time later, nothing
const WAKE: Record<End, readonly [Outcome, Outcome, Outcome, Outcome]> = {
  'the PC restarted': ['opens', 'opens', 'helper', 'helper'],
  'the power went': ['opens', 'opens', 'helper', 'helper'],
  'the person quit before the restart': ['opens', 'opens', 'helper', 'helper'],
  'the person quit 2 minutes ago': all('helper'),
  'the person quit an hour ago, same session': ['helper', 'opens', 'helper', 'helper'], // that time came after the quit
  'an update, 2 minutes ago': all('closed'), // a helper would hold the files
  'an update before the restart': ['opens', 'opens', 'helper', 'helper'],
  'a crash': ['opens', 'opens', 'helper', 'helper'],
  'the third crash in 30 minutes': all('helper'),
};
// "Keep agents running": as before, whatever is due. Second: the same without "Wake while closed" (no wake.json then).
const LOGIN: Record<End, readonly [Outcome, Outcome]> = {
  'the PC restarted': ['opens', 'opens'],
  'the power went': ['opens', 'opens'],
  'the person quit before the restart': ['opens', 'opens'],
  'the person quit 2 minutes ago': ['helper', 'closed'],
  'the person quit an hour ago, same session': ['opens', 'opens'],
  'an update, 2 minutes ago': ['closed', 'closed'],
  'an update before the restart': ['opens', 'opens'],
  'a crash': ['opens', 'opens'],
  'the third crash in 30 minutes': ['helper', 'closed'],
};

let made = 0;
/** One start by the Windows task for a PC with this one company, as index.ts does it. */
function taskStart(closed: Closed) {
  const first = company(path.join(tmp, `row-${++made}`, 'Autark'), closed);
  const mode = launchWindowsCompanies({ companies: { first, dir: companiesDir(first) }, current: null, dataDir: first, bootAt: BOOT, now: NOW, start: () => assert.fail('no other company here') });
  if (mode === 'off') return { outcome: 'closed' as Outcome, notice: undefined };
  const launch = beginLaunch({ dataDir: first, source: 'task', mode, now: NOW, bootAt: BOOT, pid: 1 });
  const outcome: Outcome = launch.start ? 'opens' : sleeperAtLaunch(launch, 'task', existsSync(path.join(first, WAKE_FILE))) ? 'helper' : 'closed';
  return { outcome, notice: launch.notice };
}

for (const end of Object.keys(ENDS) as End[]) {
  test(`the task starts, last end: ${end} – both switches, each kind of need`, () => {
    (Object.keys(NEEDS) as Array<keyof typeof NEEDS>).forEach((need, column) => {
      const row = (openAtLogin: boolean, wakeHelper: boolean) => taskStart({ openAtLogin, wakeHelper, work: NEEDS[need], run: ENDS[end] }).outcome;
      assert.equal(row(false, true), WAKE[end][column], `only "Wake while closed", ${need}`);
      assert.equal(row(true, true), LOGIN[end][0], `both on, ${need}`);
      assert.equal(row(true, false), LOGIN[end][1], `only "Keep agents running", ${need}`);
      assert.equal(row(false, false), 'closed', `both off, ${need}`);
    });
  });
}

test('a company started for its work comes back quietly; only after an unexpected close it says so', () => {
  assert.equal(taskStart({ work: NEEDS.open, run: ENDS['the PC restarted'] }).notice, undefined);
  assert.equal(taskStart({ work: NEEDS.open, run: ENDS['a crash'] }).notice, 'restarted');
  assert.equal(taskStart({ work: NEEDS.nothing, run: ENDS['a crash'] }).notice, undefined);
  assert.equal(taskStart({ work: NEEDS.open, run: { ...ENDS['a crash'], fails: 2 } }).notice, 'failing', 'the third in a row');
});

/** The start of the wake helper as index.ts passes it on, with a spawn that only counts. */
function helpers() {
  const spawned: string[] = [];
  const spawn = ((_exe: string, args: readonly string[]) => { spawned.push(args.at(-1)!); return Object.assign(new EventEmitter(), { unref: () => undefined }); }) as unknown as NonNullable<Parameters<typeof startSleeper>[0]['spawn']>;
  return { spawned, helper: (dataDir: string, args: readonly string[]) => { startSleeper({ exe: 'Autark.exe', script: 'sleeper.mjs', dataDir, args, spawn, service: () => false }); } };
}

test('the notebook, 23.12.2026: after a restart, "Keep agents running" off, "Wake while closed" on – no company is left dark', () => {
  const first = company(path.join(tmp, 'notebook', 'Autark'), { run: ENDS['the PC restarted'] }), dir = companiesDir(first);
  company(path.join(dir, 'company-2'), { run: ENDS['the PC restarted'], work: NEEDS.open });
  company(path.join(dir, 'company-3'), { run: ENDS['the PC restarted'], work: NEEDS.later });
  const started: string[][] = [], { spawned, helper } = helpers();
  const mode = launchWindowsCompanies({ companies: { first, dir }, current: null, dataDir: first, bootAt: BOOT, now: NOW, start: (args) => { started.push(args); }, helper });
  assert.equal(mode, 'wake', 'its own start decides instead of ending at once');
  assert.deepEqual(started, [['--background', '--company=company-2']], 'open work: in the background');
  assert.deepEqual(spawned, ['--company=company-3'], 'nothing to do now: its wake helper, no start of the app');
  const own = beginLaunch({ dataDir: first, source: 'task', mode, now: NOW, bootAt: BOOT, pid: 1 });
  assert.deepEqual(own, { start: false, reason: 'unneeded' });
  assert.equal(sleeperAtLaunch(own, 'task', true), true);
  assert.deepEqual(JSON.parse(readFileSync(path.join(first, 'run-state.json'), 'utf8')), ENDS['the PC restarted'], 'a start that is not needed leaves no trace');
});

test('not started and no helper: taken out of a company (no wake.json), removed, "Wake while closed" off, unreadable settings', () => {
  const first = company(path.join(tmp, 'left', 'Autark'), { wakeHelper: false }), dir = companiesDir(first);
  const run = ENDS['the PC restarted'];
  company(path.join(dir, 'company-2'), { run, wakeFile: false }); // the folder stays, its wake.json went with the pairing
  writeFileSync(path.join(company(path.join(dir, 'company-3'), { run, work: NEEDS.open }), REMOVED_FILE), '');
  company(path.join(dir, 'company-4'), { run, work: NEEDS.open, wakeHelper: false, wakeFile: true });
  company(path.join(dir, 'company-5'), { run, work: NEEDS.open, settings: '{ malformed' });
  const { spawned, helper } = helpers();
  const start = () => assert.fail('opens nothing');
  launchWindowsCompanies({ companies: { first, dir }, current: null, dataDir: first, bootAt: BOOT, now: NOW, start, helper });
  helpClosedCompanies({ first, dir }, null, BOOT, helper);
  assert.deepEqual(spawned, []);
  assert.deepEqual(beginLaunch({ dataDir: path.join(dir, 'company-2'), source: 'task', mode: 'wake', now: NOW, bootAt: BOOT, pid: 1 }), { start: false, reason: 'unneeded' }, 'its own task: ends at once');
});

test('"Keep agents running" on: a company this PC was taken out of stays closed, by its own task and beside the others; let in again, it opens', () => {
  const run = ENDS['the PC restarted'], out = { open: false, next: null, removed: true } as const;
  // its wake.json went with the pairing; one that stayed only lets the helper wait, which nothing wakes
  assert.equal(taskStart({ openAtLogin: true, run, work: out, wakeFile: false }).outcome, 'closed');
  assert.equal(taskStart({ openAtLogin: true, run, work: out }).outcome, 'helper');
  assert.equal(taskStart({ openAtLogin: true, wakeHelper: false, run, work: out }).outcome, 'closed');
  assert.equal(taskStart({ openAtLogin: true, run, work: NEEDS.nothing, wakeFile: false }).outcome, 'opens', 'let in again');

  const first = company(path.join(tmp, 'out', 'Autark'), { openAtLogin: true, run }), dir = companiesDir(first);
  company(path.join(dir, 'company-2'), { openAtLogin: true, run, work: out, wakeFile: false });
  company(path.join(dir, 'company-3'), { openAtLogin: true, run });
  const started: string[][] = [], { spawned, helper } = helpers();
  const mode = launchWindowsCompanies({ companies: { first, dir }, current: null, dataDir: first, bootAt: BOOT, now: NOW, start: (args) => { started.push(args); }, helper });
  assert.equal(mode, 'login', 'the others keep the switch');
  assert.deepEqual(started.map((args) => args.at(-1)), ['--company=company-3']);
  assert.deepEqual(spawned, []);
});

test('the sign-in entry on Linux doesn\'t open a company this PC was taken out of; the person, and the entry of any other company, do', () => {
  const run = ENDS['the PC restarted'], entry = linuxAutostartEntry({ name: 'Autark company-2', executable: '/opt/a', company: 'company-2' });
  const signIn = launchFlags(/^Exec="[^"]+" (.+)$/m.exec(entry)![1]!.split(' ')), byHand = launchFlags(['--company=company-2']);
  assert.equal(signIn.launcher, false, 'so companyLaunchMode is not asked');
  const out = company(path.join(tmp, 'entry-out'), { openAtLogin: true, run, work: { open: false, next: null, removed: true } });
  assert.equal(ordinaryLaunchMode(out, signIn.signIn), 'off');
  assert.equal(ordinaryLaunchMode(out, byHand.signIn), 'login');
  const member = company(path.join(tmp, 'entry-in'), { openAtLogin: true, run });
  assert.equal(ordinaryLaunchMode(member, signIn.signIn), 'login');
  assert.equal(ordinaryLaunchMode(path.join(tmp, 'entry-new'), signIn.signIn), 'login', 'nothing written yet');
});

test('a company with a mark from this session is left to its own quit or crash; one last seen before the sign-in is looked after (Fast Startup)', () => {
  const first = company(path.join(tmp, 'session', 'Autark'), {}), dir = companiesDir(first);
  company(path.join(dir, 'company-2'), { run: ENDS['the person quit an hour ago, same session'], work: NEEDS.open });
  const at = (bootAt: Parameters<typeof launchWindowsCompanies>[0]['bootAt']) => {
    const started: string[][] = [], { spawned, helper } = helpers();
    launchWindowsCompanies({ companies: { first, dir }, current: null, dataDir: first, bootAt, now: NOW, start: (args) => { started.push(args); }, helper });
    return [started.length, spawned.length];
  };
  assert.deepEqual(at(BOOT), [0, 0]);
  assert.deepEqual(at(() => NOW - MIN), [1, 0], 'signed in a minute ago: that quit was before it');
});

test('beside a running company: the helper of each closed one with the switch on – also of one ended in the Task Manager –, never of one that runs', () => {
  const first = company(path.join(tmp, 'beside', 'Autark'), { run: ENDS['the person quit an hour ago, same session'] }), dir = companiesDir(first);
  company(path.join(dir, 'company-2'), { run: { state: 'running', at: NOW - 60 * MIN, pid: process.pid } });
  company(path.join(dir, 'company-3'), { run: ENDS['the power went'], openAtLogin: true });
  company(path.join(dir, 'company-4'), {});
  company(path.join(dir, 'company-5'), { run: { state: 'running', at: NOW - 60 * MIN, pid: 2_000_000_000 } }); // no such process
  company(path.join(dir, 'company-6'), { run: { state: 'running', at: NOW - 60 * MIN } }); // an older version's mark: nobody can tell
  const helped: string[] = [];
  helpClosedCompanies({ first, dir }, 'company-4', BOOT, (folder) => { helped.push(path.basename(folder)); });
  assert.deepEqual(helped, ['Autark', 'company-3', 'company-5']);
});

test('the Windows task and its siblings keep only file starts conditional, never agent work', () => {
  const run = { state: 'quit', by: 'rest', at: BOOT - MIN } as const;
  const files = { open: false, next: null, filesAt: NOW - MIN };
  const first = company(path.join(tmp, 'file-wake', 'Autark'), { run, work: files }), dir = companiesDir(first);
  company(path.join(dir, 'company-2'), { run, work: files });
  company(path.join(dir, 'company-3'), { run, work: NEEDS.passed });
  const started: string[][] = [];
  const mode = launchWindowsCompanies({ companies: { first, dir }, current: null, dataDir: first, bootAt: BOOT, now: NOW, start: args => { started.push(args); } });
  assert.deepEqual(started, [['--background', '--rest-only', '--company=company-2'], ['--background', '--company=company-3']]);
  const input = { dataDir: first, source: 'task', mode, now: NOW, bootAt: BOOT, pid: 1 } as const;
  assert.deepEqual(beginLaunch(input), { start: true, reason: 'needed', handoff: true, restOnly: true });
  writeFileSync(path.join(first, REMOVED_FILE), '');
  assert.equal(startingCompany(null, { first, dir }, true), undefined, 'no redirect to the next company');
  assert.equal(beginLaunch({ ...input, source: 'person', restOnly: true }).start, false);
});
