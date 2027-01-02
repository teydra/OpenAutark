// 16.11.2026 taking a company off this PC (src/main/company-remove.ts) on real temp folders with a fake bin, start
// registration and notice: the mark goes first, a bad or unknown id is refused before anything;
// the company open here hands over to the next one (a running one shows, else the first one left starts) and quits
// after the answer, hidden it only quits; another running one is asked to remove itself, then swept. The sweep waits
// while a company still runs, takes its start at sign-in off before the bin, moves another company's whole folder,
// and the first company's data into one folder beside the others – Electron's own entries, the mark and this PC's
// logins folder stay. A bin that refuses keeps everything and says where; an old mark's failure is only logged.
// 21.12.2026: the wake helper ends (unwake) after the start at sign-in went and before the bin; a failing one blocks nothing.
// 22.12.2026: the only company goes too – a new empty one takes its place (also when it was removed hidden; so it is with
// lastCompany off, else its person stays: last-company.test.ts) –, and one the
// person put back from the bin counts again: its mark goes, the first company's data returns to the app's own folder.
// HostServices routes company.remove.
// Owns: these assertions only. Never: starts a process, uses the real bin or touches the real data folders.

import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { companiesDir, remainingCompanies, startingCompany } from '../../../src/main/companies.ts';
import { moveFirstData, removeCompany, returnedCompanies, sweepRemoved, type RemoveDeps, type SweepDeps } from '../../../src/main/company-remove.ts';
import { HostServices, type HostServicesDeps } from '../../../src/main/host-services.ts';
import { commitStop, FOLLOW_FILE } from '../../../src/host/company-loading.ts';
import { openStop, prepareStop } from '../../../src/host/stop-mark.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { lastCompany } from '../../../src/shared/model/my-id.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-company-remove-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

function switchedOff(t: TestContext) {
  const before = lastCompany.on;
  lastCompany.on = false;
  t.after(() => { lastCompany.on = before; });
}

let n = 0;
/** A PC with the first company (a data entry and Electron's own) and company-2 / company-3, plus the logins folder. */
function pc() {
  const first = path.join(tmp, `pc-${++n}`, 'Autark');
  const dir = companiesDir(first);
  mkdirSync(path.join(first, 'agents'), { recursive: true });
  writeFileSync(path.join(first, 'workforce.db'), 'db');
  writeFileSync(path.join(first, 'settings.json'), '{}');
  mkdirSync(path.join(first, 'Local Storage'), { recursive: true });
  writeFileSync(path.join(first, 'Local State'), '{}');
  writeFileSync(path.join(first, 'Preferences'), '{}');
  for (const id of ['company-2', 'company-3']) { mkdirSync(path.join(dir, id, 'agents'), { recursive: true }); writeFileSync(path.join(dir, id, 'workforce.db'), 'db'); }
  mkdirSync(path.join(dir, 'logins', 'claude', 'home-1'), { recursive: true });
  return { first, dir, companies: { first, dir } };
}

function removeDeps(companies: { first: string; dir: string }, current: string | null, visible = true) {
  const calls: string[] = [];
  const deps: RemoveDeps = {
    companies, current, now: () => 1_000, visible: () => visible,
    spawn: (args) => { calls.push(`spawn ${args.join(' ')}`.trim()); },
    quit: () => { calls.push('quit'); },
    call: async (dir, id) => { calls.push(`call ${path.basename(dir)} ${id}`); return true; },
    sweep: () => { calls.push('sweep'); },
    setTimer: (fn) => { calls.push('tick'); fn(); },
  };
  return { calls, deps };
}

const code = async (run: () => Promise<unknown>) => { try { await run(); return 'none'; } catch (error) { return (error as WorkforceError).code; } };

test('company.remove: a bad or unknown id is refused before anything; the mark names it', async () => {
  const p = pc();
  const r = removeDeps(p.companies, 'company-2');
  assert.equal(await code(() => removeCompany({ id: '../x' } as never, r.deps)), 'bad_request');
  assert.equal(await code(() => removeCompany({ id: 'company-9' }, r.deps)), 'not_found');
  assert.deepEqual(r.calls, []);
  assert.deepEqual(await removeCompany({ id: 'company-3', name: 'Side Shop' }, r.deps), { ok: true });
  assert.deepEqual(JSON.parse(readFileSync(path.join(p.dir, 'company-3', REMOVED_FILE), 'utf8')), { at: 1_000, name: 'Side Shop' });
  assert.deepEqual(r.calls, ['sweep'], 'it does not run: straight to the sweep');
  assert.equal(await code(() => removeCompany({ id: 'company-3' }, r.deps)), 'not_found', 'once marked it is gone from here');
});

test('a new company that took the folder\'s name while the removal was being decided is not removed in its place', async () => {
  const p = pc();
  const r = removeDeps(p.companies, 'company-2');
  const dir = path.join(p.dir, 'company-3');
  const swap = () => { // the last thing asked before the mark is written
    renameSync(dir, path.join(tmp, `away-${++n}`));
    mkdirSync(dir);
    writeFileSync(path.join(dir, 'workforce.db'), 'new');
    return 1_000;
  };
  assert.equal(await code(() => removeCompany({ id: 'company-3' }, { ...r.deps, now: swap })), 'not_found');
  assert.deepEqual(readdirSync(dir), ['workforce.db'], 'no mark in the new company');
  assert.deepEqual(r.calls, [], 'nothing is swept');
});

test('22.12.2026: the only company on a PC goes like any other; a new empty one starts in its place, in the background where no window showed', async (t) => {
  switchedOff(t);
  const p = pc();
  for (const id of ['company-2', 'company-3']) renameSync(path.join(p.dir, id), path.join(tmp, `away-${++n}`));
  const shown = removeDeps(p.companies, null);
  assert.deepEqual(await removeCompany({ id: null, name: 'Solo' }, shown.deps), { ok: true });
  assert.ok(existsSync(path.join(p.first, REMOVED_FILE)));
  assert.deepEqual(shown.calls, ['spawn --company=company-2', 'tick', 'quit'], 'the first run opens in a folder of its own');
  assert.deepEqual(remainingCompanies(p.companies), ['company-2']);
  assert.equal(startingCompany(null, p.companies), 'company-2', 'a plain start opens it, never the removed one');
  const s = sweepDeps(p.companies);
  assert.deepEqual(await sweepRemoved(s.deps), [{ id: null, removed: true }], 'its start sweeps the removed one');
  writeFileSync(path.join(p.dir, 'company-2', 'workforce.db'), 'db');
  const hidden = removeDeps(p.companies, 'company-2', false);
  await removeCompany({ id: 'company-2' }, hidden.deps);
  assert.deepEqual(hidden.calls, ['spawn --company=company-3 --background', 'tick', 'quit'], 'left from another device: the app stays in the tray');
});

test('the new one in the only company\'s place is of the same user where they were added on this PC; else, and with the switch off, it names nobody', async (t) => {
  switchedOff(t);
  const added = '1c9f8a52-7f0e-4d2b-9a61-3f5b8c7d2e10';
  const older = '2c9f8a52-7f0e-4d2b-9a61-3f5b8c7d2e10';
  for (const [usersOn, saved, named] of [
    [true, JSON.stringify({ id: added, storeId: older, company: 'Solo' }), { id: added, storeId: older }],
    [true, JSON.stringify({ id: older, storeId: older }), undefined],
    [true, JSON.stringify({ id: '..', storeId: older }), undefined],
    [true, '{', undefined], [true, undefined, undefined],
    [false, JSON.stringify({ id: added, storeId: older }), undefined],
  ] as const) {
    const p = pc();
    for (const id of ['company-2', 'company-3']) renameSync(path.join(p.dir, id), path.join(tmp, `away-${++n}`));
    mkdirSync(path.join(p.dir, '.profiles', 'local', added), { recursive: true });
    if (saved !== undefined) writeFileSync(path.join(p.first, LOCAL_PROFILE_FILE), saved);
    const file = path.join(p.dir, 'company-2', LOCAL_PROFILE_FILE);
    const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined);
    const { deps } = removeDeps(p.companies, null);
    const started: unknown[] = [];
    deps.spawn = (args) => { started.push(args, read()); };
    await removeCompany({ id: null }, { ...deps, usersOn });
    assert.deepEqual(started, [['--company=company-2'], named], saved);
  }
});

test('22.12.2026: a removed company put back from the recycle bin counts again and is not swept a second time', async () => {
  const p = pc();
  writeFileSync(path.join(p.dir, 'company-3', REMOVED_FILE), JSON.stringify({ at: 1_500, name: 'Side Shop' }));
  writeFileSync(path.join(p.first, REMOVED_FILE), JSON.stringify({ at: 1_600, name: 'Solo' }));
  const s = sweepDeps(p.companies);
  const bin = new Map<string, string>();
  s.deps.trash = async (folder) => { const to = path.join(tmp, `kept-${++n}`); renameSync(folder, to); bin.set(folder, to); };
  await sweepRemoved(s.deps);
  assert.equal(bin.size, 2);
  returnedCompanies(p.companies);
  assert.deepEqual(remainingCompanies(p.companies), ['company-2'], 'both are in the bin');
  for (const [folder, to] of bin) renameSync(to, folder); // the person restores them
  returnedCompanies(p.companies); // the next start, before it picks a company
  assert.deepEqual(remainingCompanies(p.companies), [null, 'company-2', 'company-3']);
  assert.deepEqual(readdirSync(p.first).sort(), ['Local State', 'Local Storage', 'Preferences', 'agents', 'settings.json', 'workforce.db'], 'the first company\'s data is back in the app\'s own folder');
  assert.deepEqual(readdirSync(p.dir).filter((name) => name.startsWith('first')), []);
  assert.deepEqual(await sweepRemoved(s.deps), []);
  // removed once more, it goes once more
  writeFileSync(path.join(p.dir, 'company-3', REMOVED_FILE), JSON.stringify({ at: 1_900, name: 'Side Shop' }));
  assert.deepEqual(await sweepRemoved(s.deps), [{ id: 'company-3', removed: true }]);
});

test('company.remove of the company open here: its window hands over to the next one, then it quits; hidden it only quits', async () => {
  const p = pc();
  const shown = removeDeps(p.companies, 'company-2');
  await removeCompany({ id: 'company-2' }, shown.deps);
  assert.deepEqual(shown.calls, ['spawn', 'tick', 'quit'], 'the first company (none running) starts, then this one quits after the answer');
  assert.ok(existsSync(path.join(p.dir, 'company-2', REMOVED_FILE)));
  const q = pc();
  writeFileSync(path.join(q.dir, 'company-3', 'runtime.json'), JSON.stringify({ port: 1, token: 'tok', pid: process.pid })); // company-3 runs
  const prefer = removeDeps(q.companies, null);
  await removeCompany({ id: null }, prefer.deps);
  assert.deepEqual(prefer.calls, ['spawn --company=company-3', 'tick', 'quit'], 'a running company shows itself first');
  const hidden = removeDeps(pc().companies, 'company-3', false);
  await removeCompany({ id: 'company-3' }, hidden.deps);
  assert.deepEqual(hidden.calls, ['tick', 'quit'], 'asked by another company (its window hidden): it only quits');
});

test('company.remove of another running company asks it to remove itself, then sweeps', async () => {
  const p = pc();
  writeFileSync(path.join(p.dir, 'company-3', 'runtime.json'), JSON.stringify({ port: 1, token: 'tok', pid: process.pid }));
  const r = removeDeps(p.companies, 'company-2');
  await removeCompany({ id: 'company-3' }, r.deps);
  assert.deepEqual(r.calls, ['call company-3 company-3', 'sweep']);
});

/** company-3 is being added and somebody pressed Stop; `waits`: it was filling, so it has to say first what it still owes. */
function stopping(p: ReturnType<typeof pc>, waits: boolean) {
  const dir = path.join(p.dir, 'company-3'), operation = 'c'.repeat(32), stop = operation + 'd'.repeat(32);
  writeFileSync(path.join(dir, FOLLOW_FILE), JSON.stringify({ key: 'shop', from: 'first', operation, stop: { nonce: stop, pid: process.pid } }));
  openStop(dir, stop, waits);
  return { dir, stop, runs: () => writeFileSync(path.join(dir, 'runtime.json'), JSON.stringify({ port: 1, token: 'tok', pid: process.pid })) };
}

test('27.12.2026 an add that is stopped: only its own claim removes it, and one that was filling is asked first, once', async () => {
  for (const waits of [false, true]) {
    const p = pc();
    const { dir, stop } = stopping(p, waits);
    const r = removeDeps(p.companies, 'company-2');
    assert.equal(await code(() => removeCompany({ id: 'company-3', stop: 'c'.repeat(64) }, r.deps)), 'conflict', 'another claim');
    assert.equal(await code(() => removeCompany({ id: 'company-3', stop: undefined }, r.deps)), 'conflict', 'a stop that names none is no ordinary removal');
    assert.deepEqual([existsSync(path.join(dir, REMOVED_FILE)), r.calls], [false, []]);
    assert.equal(await code(() => removeCompany({ id: 'company-3', stop }, r.deps)), waits ? 'unavailable' : 'none');
    assert.deepEqual([existsSync(path.join(dir, REMOVED_FILE)), r.calls], waits ? [false, []] : [true, ['sweep']]);
  }
  const answers: Array<[string, (dir: string, stop: string) => boolean, string]> = [
    ['it says no', () => false, 'unavailable'],
    ['it decided, and its answer came too late', (dir, stop) => { assert.ok(prepareStop(dir, stop) && commitStop(dir, stop)); return false; }, 'none'],
    ['it decided, and another sweep was faster', (dir, stop) => { assert.ok(prepareStop(dir, stop) && commitStop(dir, stop)); renameSync(dir, path.join(tmp, `bin-${++n}`)); return true; }, 'none'],
  ];
  for (const [what, answer, expected] of answers) {
    const p = pc();
    const { dir, stop, runs } = stopping(p, true);
    runs();
    const r = removeDeps(p.companies, 'company-2');
    const asked: unknown[] = [];
    r.deps.call = async (at, id, claim) => { asked.push([at, id, claim]); return answer(at, claim!); };
    assert.equal(await code(() => removeCompany({ id: 'company-3', stop }, r.deps)), expected, what);
    assert.deepEqual(asked, [[dir, 'company-3', stop]], what);
    assert.deepEqual(r.calls, expected === 'none' ? ['sweep'] : [], what);
  }
});

test('27.12.2026 an add stopped in its own window: it goes only once it was decided, then this app ends as after any removal', async () => {
  const p = pc();
  const { dir, stop } = stopping(p, true);
  const r = removeDeps(p.companies, 'company-3');
  assert.equal(await code(() => removeCompany({ id: 'company-3', stop }, r.deps)), 'unavailable');
  assert.equal(r.calls.length, 0, 'nothing ends, nothing starts');
  assert.ok(prepareStop(dir, stop) && commitStop(dir, stop));
  assert.deepEqual(await removeCompany({ id: 'company-3', stop }, r.deps), { ok: true });
  assert.equal(r.calls.at(-1), 'quit');
  assert.ok(!r.calls.some((line) => line.startsWith('call')), 'it does not ask itself');
});

function sweepDeps(companies: { first: string; dir: string }, options: { refuse?: boolean; now?: number } = {}) {
  const trashed: string[] = [];
  const unregistered: Array<string | null> = [];
  const notices: string[] = [];
  const lines: string[] = [];
  const deps: SweepDeps = {
    companies, now: () => options.now ?? 2_000, waitMs: 300, pollMs: 10, graceMs: 0,
    trash: async (folder) => {
      if (options.refuse) throw new Error('the bin refused');
      trashed.push(folder);
      renameSync(folder, path.join(tmp, `bin-${++n}`)); // the bin takes the whole folder
    },
    unregister: async (id) => { unregistered.push(id); },
    notify: (title, body) => { notices.push(`${title}: ${body}`); },
    log: (line) => { lines.push(line); },
  };
  return { deps, trashed, unregistered, notices, lines };
}

test('the sweep moves another company\'s whole folder after its start at sign-in went; the logins folder stays', async () => {
  const p = pc();
  writeFileSync(path.join(p.dir, 'company-3', REMOVED_FILE), JSON.stringify({ at: 1_500, name: 'Side Shop' }));
  const s = sweepDeps(p.companies);
  assert.deepEqual(await sweepRemoved(s.deps), [{ id: 'company-3', removed: true }]);
  assert.deepEqual(s.trashed, [path.join(p.dir, 'company-3')]);
  assert.deepEqual(s.unregistered, ['company-3']);
  assert.deepEqual(s.notices, ['Company removed: Side Shop is in the recycle bin.']);
  assert.ok(existsSync(path.join(p.dir, 'company-2', 'workforce.db')) && existsSync(path.join(p.dir, 'logins', 'claude', 'home-1')), 'the others and the logins stay');
  assert.deepEqual(await sweepRemoved(s.deps), [], 'nothing marked any more');
});

test('the first company: its data goes in one folder to the bin; Electron\'s entries and the mark stay; all or nothing', async () => {
  const p = pc();
  writeFileSync(path.join(p.first, REMOVED_FILE), JSON.stringify({ at: 1_900 }));
  const s = sweepDeps(p.companies);
  assert.deepEqual(await sweepRemoved(s.deps), [{ id: null, removed: true }]);
  assert.equal(s.trashed.length, 1);
  assert.match(path.basename(s.trashed[0]), /^first – removed \d{4}-\d\d-\d\d \d{4}$/);
  assert.equal(path.dirname(s.trashed[0]), p.dir, 'beside the companies, never a company id');
  assert.deepEqual(readdirSync(p.first).sort(), [REMOVED_FILE, 'Local State', 'Local Storage', 'Preferences'].sort(), 'Electron\'s own entries and the mark stay');
  assert.deepEqual(s.unregistered, [null]);
  assert.deepEqual(s.notices, ['Company removed: first is in the recycle bin.']);
  assert.deepEqual(await sweepRemoved(s.deps), [], 'nothing of it left to move');

  const q = pc();
  const holder = moveFirstData(q.companies, 0);
  const again = moveFirstData({ first: path.join(tmp, 'empty-first'), dir: q.dir }, 0);
  assert.notEqual(again, holder, 'a second holder of the same minute gets its own name');
  assert.deepEqual(readdirSync(holder).sort(), ['agents', 'settings.json', 'workforce.db'], 'no mark here: none was in the first folder');
});

test('a company that still runs is not moved; a bin that refuses keeps it and says where; an old mark only goes into the log', async () => {
  const p = pc();
  writeFileSync(path.join(p.dir, 'company-3', 'runtime.json'), JSON.stringify({ port: 1, token: 'tok', pid: process.pid })); // this test process stands in
  writeFileSync(path.join(p.dir, 'company-3', REMOVED_FILE), JSON.stringify({ at: 1_990, name: 'Side Shop' }));
  const running = sweepDeps(p.companies);
  assert.deepEqual(await sweepRemoved(running.deps), [{ id: 'company-3', removed: false }]);
  assert.deepEqual(running.trashed, []);
  assert.deepEqual(running.unregistered, [], 'its start at sign-in stays while it runs');
  assert.match(running.notices[0] ?? '', /^Company not removed: Side Shop did not end/);
  rmSync(path.join(p.dir, 'company-3', 'runtime.json'));
  const refused = sweepDeps(p.companies, { refuse: true });
  assert.deepEqual(await sweepRemoved(refused.deps), [{ id: 'company-3', removed: false }]);
  assert.deepEqual(refused.notices, [`Company not removed: The recycle bin did not take Side Shop. Its folder stays in ${path.join(p.dir, 'company-3')}.`]);
  assert.ok(existsSync(path.join(p.dir, 'company-3', 'workforce.db')) && existsSync(path.join(p.dir, 'company-3', REMOVED_FILE)), 'kept, still marked for the next start');
  const later = sweepDeps(p.companies, { refuse: true, now: 1_990 + 11 * 60_000 });
  await sweepRemoved(later.deps);
  assert.deepEqual(later.notices, [], 'an old mark is not told again at every start');
  assert.ok(later.lines.some((line) => line.startsWith('company company-3 not removed')));
});

test('21.12.2026: the sweep ends a removed company\'s wake helper after its start at sign-in and before the bin; a failing one blocks nothing', async () => {
  const p = pc();
  writeFileSync(path.join(p.dir, 'company-3', REMOVED_FILE), JSON.stringify({ at: 1_500, name: 'Side Shop' }));
  writeFileSync(path.join(p.first, REMOVED_FILE), JSON.stringify({ at: 1_500 }));
  writeFileSync(path.join(p.first, 'sleeper.json'), '{"pid":1}');
  const steps: Array<{ who: string; step: string }> = [];
  const s = sweepDeps(p.companies);
  const trash = s.deps.trash;
  s.deps.unregister = async (id) => { steps.push({ who: id ?? 'first', step: 'unregister' }); };
  s.deps.unwake = async (dir) => {
    const who = dir === p.first ? 'first' : path.basename(dir);
    steps.push({ who, step: existsSync(path.join(dir, who === 'first' ? 'sleeper.json' : 'workforce.db')) ? 'unwake' : 'unwake too late' });
  };
  s.deps.trash = async (folder) => { steps.push({ who: path.basename(folder).startsWith('first') ? 'first' : path.basename(folder), step: 'trash' }); await trash(folder); };
  assert.deepEqual(await sweepRemoved(s.deps), [{ id: null, removed: true }, { id: 'company-3', removed: true }]);
  const of = (who: string) => steps.filter((entry) => entry.who === who).map((entry) => entry.step);
  assert.deepEqual(of('company-3'), ['unregister', 'unwake', 'trash']);
  assert.deepEqual(of('first'), ['unregister', 'unwake', 'trash'], 'the first company gets it too, on its own folder while its data (sleeper.json) is still there');

  for (const unwake of [async () => { throw new Error('no such process'); }, () => { throw new Error('sync'); }] as Array<SweepDeps['unwake']>) {
    const q = pc();
    writeFileSync(path.join(q.dir, 'company-2', REMOVED_FILE), JSON.stringify({ at: 1_500, name: 'Shop' }));
    const t = sweepDeps(q.companies);
    t.deps.unwake = unwake;
    assert.deepEqual(await sweepRemoved(t.deps), [{ id: 'company-2', removed: true }], 'the folder still goes to the bin');
    assert.ok(t.lines.some((line) => line.startsWith('company company-2: wake helper not ended')), t.lines.join('\n'));
  }
});

test('HostServices routes company.remove to company-remove.ts; without it (a test profile) it is unavailable', async () => {
  const seen: unknown[] = [];
  const deps = { removeCompany: async (args: unknown) => { seen.push(args); return { ok: true }; } } as unknown as HostServicesDeps;
  assert.deepEqual(await new HostServices(deps).handle({ id: 1, type: 'host', op: 'company.remove', args: { id: 'company-2', name: 'X' } }), { ok: true });
  assert.deepEqual(seen, [{ id: 'company-2', name: 'X' }]);
  await assert.rejects(new HostServices({} as unknown as HostServicesDeps).handle({ id: 2, type: 'host', op: 'company.remove', args: { id: null } }), (error: WorkforceError) => error.code === 'unavailable');
});
