// 21.12.2026 removed companies stay gone (src/main/wake-cleanup.ts): a wake helper is identified by its image and the
// wake.json its command line names – never another company's, the first company's for a company, or an unreadable one;
// unwake ends only an identified helper of the pid in sleeper.json, after its broker registration went, and never
// throws; the start's leftover sweep moves a company folder holding only logs\ or nothing (however new) to the bin,
// keeps a new one from "+" (its creation mark), a real one and a marked one (company-remove.ts takes that), and removes the registrations without a
// company (Windows: real registration paths). Injected process query, end and bin; real temp folders.
// Owns: these assertions only. Never: queries or ends a real process, uses the real bin or the real broker folder.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CREATING_FILE } from '../../../src/host/company-folder.ts';
import { companiesDir } from '../../../src/main/companies.ts';
import { wakerFile } from '../../../src/main/sleeper.ts';
import { isHelperOf, parseProcess, sweepLeftovers, unwake, type ProcessInfo, type WakeCleanupDeps } from '../../../src/main/wake-cleanup.ts';
import { REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { SLEEPER_FILE, WAKER_DIR } from '../../../src/shared/model/launch.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-wake-cleanup-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const ROAMING = 'C:\\Users\\Heess\\AppData\\Roaming';
const C7 = `${ROAMING}\\Autark Companies\\company-7`;
const EXE = 'C:\\Users\\Heess\\AppData\\Local\\Programs\\Autark\\Autark.exe';
const NATIVE = 'C:\\Users\\Heess\\AppData\\Local\\Programs\\Autark\\resources\\app.asar.unpacked\\resources\\broker\\AutarkWakeHelper.exe';
const native = (wake: string): ProcessInfo => ({ name: 'AutarkWakeHelper.exe', commandLine: `"${NATIVE}" "${wake}" --app "${EXE}" -- --company=company-7` });

test('a wake helper is told by its image and the wake.json it names – exactly this folder\'s, as the live one on teydra-server', () => {
  assert.equal(isHelperOf(native(`${C7}\\wake.json`), C7), true, 'the native helper of company-7');
  assert.equal(isHelperOf({ name: 'AutarkWakeHelper.exe', commandLine: `${NATIVE} ${C7.toLowerCase()}\\WAKE.json --app ${EXE}` }, C7), true, 'unquoted, other case');
  assert.equal(isHelperOf({ name: 'Autark.exe', commandLine: `"${EXE}" "C:\\...\\runtime\\sleeper.mjs" "${C7}\\wake.json" -- --company=company-7` }, C7), true, 'the Node helper');
  assert.equal(isHelperOf(native(`${C7}\\wake.json`), `${C7}\\`), true, 'a trailing separator is the same folder');

  assert.equal(isHelperOf(native(`${ROAMING}\\Autark Companies\\company-17\\wake.json`), C7), false, 'company-17 is not company-7');
  assert.equal(isHelperOf(native(`${C7}\\wake.json`), `${ROAMING}\\Autark Companies\\company-3`), false, 'another company\'s helper');
  assert.equal(isHelperOf(native(`${ROAMING}\\Autark\\wake.json`), C7), false, 'the first company\'s helper is not a company\'s');
  assert.equal(isHelperOf(native(`${C7}\\wake.json`), `${ROAMING}\\Autark`), false, 'nor the other way round');
  assert.equal(isHelperOf(native(`${C7}\\wake.json.bak`), C7), false, 'the whole argument, not a prefix');
  assert.equal(isHelperOf({ name: 'Autark.exe', commandLine: `"${EXE}" --company=company-7 "${C7}\\wake.json"` }, C7), false, 'the app itself (no sleeper.mjs) is no helper');
  assert.equal(isHelperOf({ name: 'notepad.exe', commandLine: `notepad "${C7}\\wake.json"` }, C7), false, 'another image');
  assert.equal(isHelperOf({ name: 'AutarkWakeHelper.exe' }, C7), false, 'an unreadable command line: left running');
  assert.equal(isHelperOf(undefined, C7), false, 'no such process');

  assert.deepEqual(parseProcess(JSON.stringify({ Name: 'AutarkWakeHelper.exe', CommandLine: 'x' })), { name: 'AutarkWakeHelper.exe', commandLine: 'x' });
  assert.deepEqual(parseProcess(JSON.stringify({ Name: 'AutarkWakeHelper.exe', CommandLine: null })), { name: 'AutarkWakeHelper.exe' }, 'another user\'s process: no line');
  for (const text of ['', 'null', '[]', 'not json', '{"CommandLine":"x"}']) assert.equal(parseProcess(text), undefined, text);
});

let n = 0;
/** A removed company's folder whose sleeper.json names `pid`; the deps of an installed Windows app with a fake process query and end. */
function removed(pid: number, info: ProcessInfo | undefined | (() => Promise<ProcessInfo | undefined>), options: Partial<WakeCleanupDeps> = {}) {
  const root = path.join(tmp, `pc-${++n}`);
  const dir = path.join(root, 'Autark Companies', 'company-7');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, SLEEPER_FILE), JSON.stringify({ pid, started: 1 }));
  const calls: string[] = [];
  const lines: string[] = [];
  const deps: WakeCleanupDeps = {
    companies: { first: path.join(root, 'Autark'), dir: path.dirname(dir) }, platform: 'win32', packaged: false, testMode: false, localAppData: undefined,
    trash: async () => { throw new Error('no bin here'); }, log: (line) => { lines.push(line); },
    inspect: async (target) => { calls.push(`inspect ${target}`); return typeof info === 'function' ? info() : info; },
    kill: (target) => { calls.push(`kill ${target}`); },
    ...options,
  };
  const helper = (folder = dir) => native(path.win32.join(path.win32.resolve(folder), 'wake.json'));
  return { root, dir, deps, calls, lines, helper };
}

const LIVE = process.ppid; // a process that runs and is not this one
const DEAD = 2_147_483_644;

test('unwake ends the identified helper of sleeper.json\'s pid – nothing else, and it never throws', async () => {
  const hit = removed(LIVE, undefined);
  hit.deps.inspect = async (target) => { hit.calls.push(`inspect ${target}`); return hit.helper(); };
  await unwake(hit.dir, hit.deps);
  assert.deepEqual(hit.calls, [`inspect ${LIVE}`, `kill ${LIVE}`]);

  const other = removed(LIVE, undefined);
  other.deps.inspect = async () => other.helper(path.join(path.dirname(other.dir), 'company-3'));
  await unwake(other.dir, other.deps);
  assert.deepEqual(other.calls, [], 'company-3\'s helper (a pid reused) stays');
  assert.ok(other.lines.some((line) => line.includes('not identified')), other.lines.join('\n'));

  for (const info of [{ name: 'chrome.exe', commandLine: 'chrome' }, { name: 'AutarkWakeHelper.exe' }, undefined]) {
    const left = removed(LIVE, info);
    await unwake(left.dir, left.deps);
    assert.deepEqual(left.calls, [`inspect ${LIVE}`], `left running: ${JSON.stringify(info)}`);
  }

  const dead = removed(DEAD, { name: 'AutarkWakeHelper.exe', commandLine: 'x' });
  await unwake(dead.dir, dead.deps);
  assert.deepEqual(dead.calls, [], 'a helper that ended: not even looked up');

  const none = removed(LIVE, undefined);
  rmSync(path.join(none.dir, SLEEPER_FILE));
  await unwake(none.dir, none.deps);
  writeFileSync(path.join(none.dir, SLEEPER_FILE), '{"pid":"7"}');
  await unwake(none.dir, none.deps);
  await unwake(path.join(none.root, 'gone'), none.deps);
  assert.deepEqual(none.calls, [], 'no sleeper.json, no number, no folder: nothing');

  const self = removed(process.pid, { name: 'AutarkWakeHelper.exe', commandLine: 'x' });
  await unwake(self.dir, self.deps);
  assert.deepEqual(self.calls, [], 'never this app');

  const failing = removed(LIVE, async () => { throw new Error('WMI down'); });
  await unwake(failing.dir, failing.deps);
  assert.deepEqual(failing.calls, [`inspect ${LIVE}`], 'a failing query: left running');
  const refusing = removed(LIVE, undefined);
  refusing.deps.inspect = async () => refusing.helper();
  refusing.deps.kill = () => { throw new Error('EPERM'); };
  await unwake(refusing.dir, refusing.deps);
  assert.ok(refusing.lines.some((line) => line.includes('not ended: EPERM')), refusing.lines.join('\n'));

  for (const options of [{ platform: 'linux' }, { platform: 'darwin' }, { testMode: true }]) {
    const off = removed(LIVE, { name: 'AutarkWakeHelper.exe', commandLine: 'x' }, options);
    await unwake(off.dir, off.deps);
    assert.deepEqual(off.calls, [], JSON.stringify(options));
  }
});

test('Windows: unwake removes the broker registration before it ends the helper, so the broker starts no new one', { skip: process.platform !== 'win32' && 'real Windows registration paths' }, async () => {
  const s = removed(LIVE, undefined, { packaged: true });
  s.deps.localAppData = path.join(s.root, 'Local');
  const registration = wakerFile(s.deps.localAppData, s.dir);
  const kept = wakerFile(s.deps.localAppData, path.join(path.dirname(s.dir), 'company-3'));
  mkdirSync(path.dirname(registration), { recursive: true });
  writeFileSync(registration, JSON.stringify({ v: 1, data: s.dir }));
  writeFileSync(kept, JSON.stringify({ v: 1, data: path.join(path.dirname(s.dir), 'company-3') }));
  s.deps.inspect = async () => s.helper();
  s.deps.kill = (target) => { s.calls.push(`kill ${target} (registration ${existsSync(registration) ? 'still there' : 'gone'})`); };
  await unwake(s.dir, s.deps);
  assert.deepEqual(s.calls, [`kill ${LIVE} (registration gone)`]);
  assert.ok(existsSync(kept), 'another company\'s registration stays');
  await unwake(s.dir, s.deps); // a second sweep: nothing left to remove, nothing thrown
});

/**
 * A PC: the first company, a real company-3, a marked company-5, a leftover company-6 (only logs, made a moment ago), a
 * leftover company-7 (only logs, an hour old), an old empty company-8, a new company-9 from "+" (its creation mark
 * alone), the logins, and person-memory holding only logs\ (as a wake helper started there left it, 21.12.2026) –
 * reserved folders that are never a company, so never a leftover either.
 */
function leftoverPc() {
  const root = path.join(tmp, `pc-${++n}`);
  const first = path.join(root, 'Autark');
  const dir = companiesDir(first);
  const at = (...parts: string[]) => path.join(dir, ...parts);
  mkdirSync(first, { recursive: true });
  writeFileSync(path.join(first, 'workforce.db'), 'db');
  mkdirSync(at('company-3', 'logs'), { recursive: true });
  writeFileSync(at('company-3', 'workforce.db'), 'db');
  mkdirSync(at('company-5'), { recursive: true });
  writeFileSync(at('company-5', REMOVED_FILE), '{"at":1}');
  mkdirSync(at('company-7', 'logs'), { recursive: true });
  writeFileSync(at('company-7', 'logs', 'sleeper.log'), 'wake helper started\n');
  mkdirSync(at('company-8'));
  mkdirSync(at('logins', 'claude'), { recursive: true });
  mkdirSync(at('person-memory', 'logs'), { recursive: true });
  writeFileSync(at('person-memory', 'logs', 'sleeper.log'), 'wake helper started\n');
  const old = new Date(Date.now() - 60 * 60_000);
  for (const entry of [at('company-7', 'logs', 'sleeper.log'), at('company-7', 'logs'), at('company-7'), at('company-8'), at('company-3', 'workforce.db'), at('company-3', 'logs'), at('company-3'), at('logins'), at('person-memory', 'logs', 'sleeper.log'), at('person-memory', 'logs'), at('person-memory')]) utimesSync(entry, old, old);
  mkdirSync(at('company-6', 'logs'), { recursive: true }); // 11:03: a helper's log line just now – still no company
  writeFileSync(at('company-6', 'logs', 'sleeper.log'), 'waiting for a wake at the meeting server\n');
  mkdirSync(at('company-9'));
  writeFileSync(at('company-9', CREATING_FILE), '{"at":1}\n');
  const trashed: string[] = [];
  const lines: string[] = [];
  const deps: WakeCleanupDeps = {
    companies: { first, dir }, platform: 'linux', packaged: true, testMode: false, localAppData: undefined,
    trash: async (folder) => { trashed.push(path.basename(folder)); renameSync(folder, path.join(root, `bin-${trashed.length}`)); },
    log: (line) => { lines.push(line); },
    inspect: async () => { throw new Error('no process query in the sweep'); }, kill: () => { throw new Error('no end in the sweep'); },
  };
  return { root, first, dir, deps, trashed, lines };
}

test('at the start, a company folder holding only logs\\ or nothing, however new, goes to the bin; a new one from "+", a real one and a marked one stay', async () => {
  const p = leftoverPc();
  assert.deepEqual((await sweepLeftovers(p.deps)).sort(), ['company-6', 'company-7', 'company-8']);
  assert.deepEqual([...p.trashed].sort(), ['company-6', 'company-7', 'company-8'], 'through the bin, never deleted');
  assert.deepEqual(readdirSync(p.dir).sort(), ['company-3', 'company-5', 'company-9', 'logins', 'person-memory'], 'company-9 is in creation; company-5 is the removal sweep\'s; logins and person-memory are no companies');
  assert.ok(existsSync(path.join(p.dir, 'person-memory', 'logs', 'sleeper.log')), 'person-memory untouched');
  assert.ok(existsSync(path.join(p.first, 'workforce.db')), 'the first company is never judged by it');
  assert.deepEqual(await sweepLeftovers(p.deps), [], 'once is enough');

  const q = leftoverPc();
  q.deps.trash = async () => { throw new Error('the bin refused'); };
  assert.deepEqual(await sweepLeftovers(q.deps), [], 'a refusing bin: it stays, and nothing throws');
  assert.ok(q.lines.some((line) => line.startsWith('leftover folder company-7 not moved')), q.lines.join('\n'));
  assert.deepEqual(await sweepLeftovers({ ...q.deps, companies: null }), [], 'a test profile: no companies');
});

test('Windows: the start removes the registrations of folders without a company – a gone one, a leftover, a marked first, logins and person-memory – and keeps the rest', { skip: process.platform !== 'win32' && 'real Windows registration paths' }, async () => {
  const p = leftoverPc();
  const local = path.join(p.root, 'Local');
  const wakers = path.join(local, ...WAKER_DIR);
  mkdirSync(wakers, { recursive: true });
  const register = (data: string) => { const file = wakerFile(local, data); writeFileSync(file, JSON.stringify({ v: 1, exe: 'Autark.exe', script: 's', data, args: [] })); return file; };
  const at = (id: string) => path.join(p.dir, id);
  // 21.12.2026: a registration for person-memory woke a whole runtime there ("Unnamed company (person-memory)"); reserved folders run none.
  const gone = { c2: register(at('company-2')), c6: register(at('company-6')), c7: register(at('company-7')), c8: register(at('company-8')), c5: register(at('company-5').toUpperCase()), logins: register(at('logins')), memory: register(at('person-memory')) };
  const kept = { first: register(p.first), c3: register(at('company-3')), c9: register(at('company-9')), other: register(path.join(p.root, 'Other Companies', 'company-2')), otherMemory: register(path.join(p.root, 'Other Companies', 'person-memory')) };
  writeFileSync(path.join(wakers, 'broken.json'), 'not json');
  writeFileSync(path.join(wakers, 'note.txt'), 'x');
  p.deps.platform = 'win32';
  p.deps.localAppData = local;
  p.deps.trash = async () => { throw new Error('the bin refused'); }; // company-6, -7 and -8 stay as leftovers: their registrations go anyway
  await sweepLeftovers(p.deps);
  for (const [name, file] of Object.entries(gone)) assert.ok(!existsSync(file), `${name} removed`);
  for (const [name, file] of Object.entries(kept)) assert.ok(existsSync(file), `${name} kept`);
  assert.ok(existsSync(path.join(wakers, 'broken.json')) && existsSync(path.join(wakers, 'note.txt')), 'what it cannot read stays');
  assert.ok(existsSync(path.join(p.dir, 'person-memory', 'logs', 'sleeper.log')), 'only the registration goes; person-memory itself stays as it is');

  writeFileSync(path.join(p.first, REMOVED_FILE), '{"at":1}');
  await sweepLeftovers(p.deps);
  assert.ok(!existsSync(kept.first), 'the first company marked: its registration goes too');
  assert.ok(existsSync(kept.c3) && existsSync(kept.c9));

  const off = leftoverPc();
  const file = wakerFile(local, path.join(off.dir, 'company-7'));
  writeFileSync(file, JSON.stringify({ v: 1, data: path.join(off.dir, 'company-7') }));
  await sweepLeftovers({ ...off.deps, platform: 'win32', localAppData: local, packaged: false });
  assert.ok(existsSync(file), 'not the installed app: registrations are left alone');
});
