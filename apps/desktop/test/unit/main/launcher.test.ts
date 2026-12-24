// "Keep agents running" (B-044, src/main/launcher.ts): the launch decision by source – the person's start
// always starts; a macOS/Linux unit start ('unit') restarts after an unexpected end with one notice, stops
// at the 3rd within 30 minutes, leaves a deliberate quit alone (14.11.2026: also with work due – closing closes) and
// an update install alone, resumes a session the system ended; the Windows task ('task': sign-in, crash event,
// an update's due work – it cannot say which) follows the same rules, also starts from 5 minutes after the person's quit
// or after a quit before this boot (a sign-in; a crash while closing stays quit) and 30 minutes after a cap,
// and hands every start that goes on over (no write: the detached ordinary start decides again – same
// result); the files (run-state.json written atomically, next-due.json read, damaged files mean "start")
// and the quit marks (the first one wins); a company that ended itself to rest starts only when it is needed.
// Owns: these assertions only. Never: Electron, the real clock or the OS scheduler.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CAP_WINDOW_MS, NOTICES, QUIT_SETTLE_MS, RunStateMarks, beginLaunch, clearFails, decideLaunch, launchSource, readNextDue, readRunState,
  quitBy, writeRunState, type LaunchInput, type LaunchMode,
} from '../../../src/main/launcher.ts';
import { needOf } from '../../../src/shared/model/company-need.ts';
import { UPDATE_GRACE_MS } from '../../../src/shared/model/launch.ts';
import type { RunState } from '../../../src/shared/model/launch.ts';

const MIN = 60_000;
const NOW = Date.UTC(2026, 9, 25, 12, 0);
const BOOT = NOW - 5 * 60 * MIN;
const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-launcher-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

function launch(previous: RunState | undefined, patch: Partial<LaunchInput> = {}) {
  return decideLaunch({ previous, source: 'unit', now: NOW, bootAt: BOOT, pid: 42, ...patch });
}
const task = (previous: RunState | undefined, patch: Partial<LaunchInput> = {}) => launch(previous, { source: 'task', ...patch });
const CAPPED: RunState = { state: 'quit', by: 'launcher', at: NOW - MIN, ends: [NOW - 3 * MIN, NOW - 2 * MIN, NOW - MIN], capped: NOW - MIN };

test('the source: --launcher is the Windows task on Windows, a launchd/systemd unit elsewhere', () => {
  assert.equal(launchSource('win32', true), 'task');
  assert.equal(launchSource('darwin', true), 'unit');
  assert.equal(launchSource('linux', true), 'unit');
  assert.equal(launchSource('win32', false), 'person');
});

test('a normal start always starts, counts an unexpected end and lifts the cap', () => {
  const crashed = launch({ state: 'running', at: NOW - 10 * MIN, pid: 7 }, { source: 'person' });
  assert.deepEqual(crashed, { start: true, reason: 'start', write: { state: 'running', at: NOW, pid: 42, ends: [NOW], fails: 1 } });
  const capped = launch(CAPPED, { source: 'person' });
  assert.equal(capped.start, true);
  assert.equal(capped.write?.capped, undefined, 'the person opened it: the cap is gone');
  assert.equal(capped.notice, undefined, 'no "restarted" notice for a start the person made');
  assert.equal(capped.handoff, undefined);
});

test('unit: an unexpected end restarts with one quiet notice; the 3rd within 30 minutes stops it', () => {
  assert.deepEqual(launch(undefined), { start: true, reason: 'start', write: { state: 'running', at: NOW, pid: 42 } }, 'no state yet: start');
  const once = launch({ state: 'running', at: NOW - 20 * MIN, pid: 7 });
  assert.deepEqual(once, { start: true, reason: 'unexpected', write: { state: 'running', at: NOW, pid: 42, ends: [NOW], fails: 1 }, notice: 'restarted' });
  assert.equal(NOTICES.restarted.title, 'Restarted after an unexpected close');
  const twice = launch({ state: 'running', at: NOW - 5 * MIN, pid: 8, ends: [NOW - 20 * MIN], fails: 1 });
  assert.equal(twice.start, true);
  assert.deepEqual(twice.write?.ends, [NOW - 20 * MIN, NOW]);
  const third = launch({ state: 'running', at: NOW - 2 * MIN, pid: 9, ends: [NOW - 20 * MIN, NOW - 5 * MIN], fails: 2 });
  assert.deepEqual(third, { start: false, reason: 'capped', write: { state: 'quit', by: 'launcher', at: NOW, ends: [NOW - 20 * MIN, NOW - 5 * MIN, NOW], capped: NOW, fails: 3 }, notice: 'capped' });
  assert.deepEqual(launch(third.write), { start: false, reason: 'capped' }, 'capped: quiet, nothing written, no second notice');
  assert.deepEqual(launch(CAPPED, { now: NOW + 2 * CAP_WINDOW_MS }), { start: false, reason: 'capped' }, 'a unit never lifts it (the sign-in item does)');
  const old = launch({ state: 'running', at: NOW - 2 * MIN, pid: 9, ends: [NOW - CAP_WINDOW_MS - MIN, NOW - 5 * MIN] });
  assert.equal(old.start, true, 'ends older than 30 minutes do not count');
  assert.deepEqual(old.write?.ends, [NOW - 5 * MIN, NOW]);
});

test("unit: a 'running' state from before this boot ended with the system – resume without a notice", () => {
  assert.deepEqual(launch({ state: 'running', at: BOOT - MIN, pid: 7 }), { start: true, reason: 'resume', write: { state: 'running', at: NOW, pid: 42 } });
  assert.deepEqual(launch({ state: 'quit', by: 'system', at: NOW - 60 * MIN }), { start: true, reason: 'resume', write: { state: 'running', at: NOW, pid: 42 } });
});

test('unit: a deliberate quit stays quit, also with work due; an update install is left alone', () => {
  const quit: RunState = { state: 'quit', by: 'person', at: NOW - 30 * MIN };
  assert.deepEqual(launch(quit), { start: false, reason: 'quit' });
  assert.deepEqual(launch({ state: 'quit', by: 'update', at: NOW - MIN }), { start: false, reason: 'updating' }, 'the installer may still run');
  assert.equal(launch({ state: 'quit', by: 'update', at: NOW - UPDATE_GRACE_MS - MIN }).reason, 'resume', 'an update that did not relaunch the app');
});

test('the install helper\'s relaunch (--updated, no --launcher) starts right after the update quit', () => {
  const justUpdated: RunState = { state: 'quit', by: 'update', at: NOW - 20_000 };
  const helper = launchSource('win32', false);
  assert.deepEqual(launch(justUpdated, { source: helper }), { start: true, reason: 'start', write: { state: 'running', at: NOW, pid: 42 } });
  assert.deepEqual(launch(justUpdated, { source: launchSource('linux', false) }).start, true);
});

test('task: every start that goes on hands over without writing; the reason and the notice are kept', () => {
  assert.deepEqual(task(undefined), { start: true, reason: 'start', handoff: true });
  assert.deepEqual(task({ state: 'running', at: NOW - 20 * MIN, pid: 7 }), { start: true, reason: 'unexpected', notice: 'restarted', handoff: true }, 'a crash event');
  assert.deepEqual(task({ state: 'quit', by: 'system', at: NOW - 60 * MIN }), { start: true, reason: 'resume', handoff: true }, 'the sign-in after a shutdown');
  const third = task({ state: 'running', at: NOW - 2 * MIN, pid: 9, ends: [NOW - 20 * MIN, NOW - 5 * MIN] });
  assert.equal(third.start, false);
  assert.equal(third.write?.capped, NOW, 'the cap is written by the task start itself');
  assert.equal(third.notice, 'capped');
  assert.equal(third.handoff, undefined);
});

test("task: the person's quit – a crash while closing stays quit, a sign-in later starts", () => {
  const quit = (ago: number): RunState => ({ state: 'quit', by: 'person', at: NOW - ago });
  assert.deepEqual(task(quit(MIN)), { start: false, reason: 'quit' }, "the closing app's crash event (30 s after it) changes nothing");
  assert.deepEqual(task(quit(QUIT_SETTLE_MS - 1)), { start: false, reason: 'quit' });
  assert.deepEqual(task(quit(QUIT_SETTLE_MS)), { start: true, reason: 'signin', handoff: true }, 'a sign-in: "Keep agents running"');
  assert.deepEqual(task(quit(2 * MIN), { bootAt: NOW - MIN }), { start: true, reason: 'signin', handoff: true }, 'quit, restarted the PC, signed in within 5 minutes');
  assert.deepEqual(launch(quit(2 * MIN), { bootAt: NOW - MIN }), { start: false, reason: 'quit' }, 'a unit start (the login item signs in there) stays quit');
  assert.deepEqual(task({ state: 'quit', by: 'update', at: NOW - MIN }), { start: false, reason: 'updating' });
});

test('task: a cap holds for 30 minutes, then a task start (a later sign-in) lifts it', () => {
  assert.deepEqual(task(CAPPED, { now: NOW + 10 * MIN }), { start: false, reason: 'capped' });
  assert.deepEqual(task(CAPPED, { now: CAPPED.capped! + CAP_WINDOW_MS }), { start: true, reason: 'signin', handoff: true });
  const detached = launch(CAPPED, { source: 'person', now: CAPPED.capped! + CAP_WINDOW_MS });
  assert.equal(detached.write?.capped, undefined, 'the detached ordinary start writes the state without the cap');
});

test('files: run-state written atomically and read back; damaged or missing files mean "start"', () => {
  const dir = path.join(tmp, 'files');
  assert.equal(readRunState(dir), undefined);
  assert.equal(readNextDue(dir), undefined);
  writeRunState(dir, { state: 'running', at: NOW, pid: 5 });
  assert.deepEqual(readRunState(dir), { state: 'running', at: NOW, pid: 5 });
  assert.deepEqual(readdirSync(dir), ['run-state.json'], 'no temp file left');
  writeFileSync(path.join(dir, 'run-state.json'), '{"state":"maybe"');
  assert.equal(readRunState(dir), undefined);
  writeFileSync(path.join(dir, 'next-due.json'), JSON.stringify({ at: NOW + MIN }));
  assert.equal(readNextDue(dir), NOW + MIN);
  writeFileSync(path.join(dir, 'next-due.json'), JSON.stringify({ at: null }));
  assert.equal(readNextDue(dir), null);
  writeFileSync(path.join(dir, 'next-due.json'), 'x');
  assert.equal(readNextDue(dir), undefined);
});

test('beginLaunch reads the state, decides and writes (not for a handoff); the quit marks keep the first quit', () => {
  const dir = path.join(tmp, 'begin');
  writeRunState(dir, { state: 'quit', by: 'person', at: NOW - 30 * MIN });
  writeFileSync(path.join(dir, 'next-due.json'), JSON.stringify({ at: NOW + 5 * MIN }));
  assert.equal(beginLaunch({ dataDir: dir, source: 'task', now: NOW, bootAt: BOOT, pid: 10 }).handoff, true);
  assert.deepEqual(readRunState(dir), { state: 'quit', by: 'person', at: NOW - 30 * MIN }, 'the handoff writes nothing');
  assert.equal(beginLaunch({ dataDir: dir, source: 'unit', now: NOW, bootAt: BOOT, pid: 11 }).reason, 'quit', 'work due in 5 minutes: still quit');
  assert.deepEqual(readRunState(dir), { state: 'quit', by: 'person', at: NOW - 30 * MIN }, 'a launcher start that stays quit writes nothing');
  assert.equal(beginLaunch({ dataDir: dir, source: 'person', now: NOW, bootAt: BOOT, pid: 11 }).reason, 'start');
  assert.deepEqual(readRunState(dir), { state: 'running', at: NOW, pid: 11 });
  const marks = new RunStateMarks(dir, undefined, () => NOW + MIN);
  assert.equal(marks.by, undefined);
  marks.quit('system');
  marks.quit('person');
  assert.equal(marks.by, 'system', 'the first mark: no due start is written for an ending session');
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'run-state.json'), 'utf8')), { state: 'quit', by: 'system', at: NOW + MIN });
  writeRunState(dir, { state: 'running', at: NOW, pid: 12, ends: [NOW - MIN] });
  new RunStateMarks(dir, undefined, () => NOW + 2 * MIN).quit('update');
  assert.deepEqual(readRunState(dir), { state: 'quit', by: 'update', at: NOW + 2 * MIN, ends: [NOW - MIN] }, 'the ends are kept for the cap');
  const lines: string[] = [];
  writeRunState(path.join(dir, 'run-state.json', 'nested'), { state: 'running', at: NOW }, (line) => lines.push(line));
  assert.equal(lines.length, 1, 'a failed write is logged, never thrown');
});

test('12.1.3: an app that dies a minute after each start is started ever more rarely, and says so once', () => {
  const open = { v: 1, at: NOW, open: true, next: null } as const;
  const start = (previous: RunState | undefined, now: number, byHand = false) => decideLaunch({ previous, source: 'person', now, bootAt: BOOT, pid: 1, byHand }); // the wake helper's start, or one by hand
  let state = start(undefined, NOW).write!;
  const waits: number[] = [], notices: Array<string | undefined> = [];
  for (let end = 1; end <= 8; end++) {
    const next = needOf({ work: open, nextDue: null, run: state, now: state.at + MIN, since: BOOT })!.at;
    waits.push((next - state.at) / MIN);
    const decision = start(state, next);
    notices.push(decision.notice);
    state = decision.write!;
  }
  assert.deepEqual(waits, [1, 1, 30, 60, 120, 240, 480, 480]);
  assert.deepEqual(notices, [undefined, undefined, 'failing', undefined, undefined, undefined, undefined, undefined]);
  assert.equal(state.fails, 8);
  const hand = start(state, state.at + MIN, true);
  assert.equal(hand.write?.fails, undefined, 'opened by hand: a new row');
  assert.equal(hand.notice, undefined);
  assert.equal(start({ ...state, at: BOOT - MIN }, NOW).write?.fails, undefined, 'the PC restarted');
  assert.equal(start({ state: 'quit', by: 'person', at: NOW, fails: 8 }, NOW + MIN).write?.fails, undefined, 'a quit in between');
});

test('12.1.3: after 30 minutes of running the row is over, and a quit writes none', () => {
  const dir = path.join(tmp, 'fails');
  writeRunState(dir, { state: 'running', at: NOW, pid: 5, ends: [NOW], fails: 3 });
  clearFails(dir, 6);
  assert.equal(readRunState(dir)?.fails, 3, "another process's state");
  clearFails(dir, 5);
  assert.deepEqual(readRunState(dir), { state: 'running', at: NOW, pid: 5, ends: [NOW] });
  writeRunState(dir, { state: 'running', at: NOW, pid: 5, fails: 3 });
  new RunStateMarks(dir, undefined, () => NOW + MIN).quit('person');
  assert.deepEqual(readRunState(dir), { state: 'quit', by: 'person', at: NOW + MIN });
  clearFails(dir, 5);
  assert.equal(readRunState(dir)?.state, 'quit', 'a quit stays a quit');
});

test('a company at rest: a launcher start in the same session starts it only when it is needed, whatever the mode', () => {
  const dir = path.join(tmp, 'rest');
  const word = (open: boolean, next: number | null = null) => writeFileSync(path.join(dir, 'work-state.json'), JSON.stringify({ v: 1, at: NOW - 60 * MIN, open, next }));
  const rest: RunState = { state: 'quit', by: 'rest', at: NOW - 60 * MIN };
  const begin = (source: LaunchInput['source'], mode?: LaunchMode) => beginLaunch({ dataDir: dir, source, now: NOW, bootAt: BOOT, pid: 11, ...(mode ? { mode } : {}) });
  for (const mode of ['login', 'wake', undefined] as const) for (const source of ['unit', 'task'] as const) {
    writeRunState(dir, rest);
    word(false);
    assert.deepEqual(begin(source, mode), { start: false, reason: 'unneeded' }, `${source} ${mode}: nothing to do`);
    word(false, NOW + 90 * MIN);
    assert.deepEqual(begin(source, mode), { start: false, reason: 'unneeded' }, `${source} ${mode}: not due yet`);
    assert.deepEqual(readRunState(dir), rest, 'it goes on resting');
    word(true);
    const open = begin(source, mode);
    assert.deepEqual([open.start, open.reason], [true, 'needed'], `${source} ${mode}: open work`);
    writeRunState(dir, rest);
    word(false, NOW - MIN);
    const due = begin(source, mode);
    assert.deepEqual([due.start, due.reason], [true, 'needed'], `${source} ${mode}: its time is due`);
  }
  writeRunState(dir, rest);
  word(false);
  assert.equal(begin('person').reason, 'start', 'the person opens it');
  writeRunState(dir, { ...rest, at: BOOT - MIN });
  assert.equal(begin('unit', 'login').reason, 'resume', 'a rest from before this boot is a sign-in like any other');
});

test('the mark of a rest: whether the wake helper keeps the PC awake for it stands beside it', () => {
  const dir = path.join(tmp, 'rest-mark');
  writeRunState(dir, { state: 'running', at: NOW - MIN, pid: 5 });
  new RunStateMarks(dir, undefined, () => NOW).quit('rest', true);
  assert.deepEqual(readRunState(dir), { state: 'quit', by: 'rest', at: NOW, awake: true });
  new RunStateMarks(dir, undefined, () => NOW).quit('rest');
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'run-state.json'), 'utf8')), { state: 'quit', by: 'rest', at: NOW });
});

test('a rest is the only mark a later quit replaces: the company stays closed as that quit says', () => {
  const dir = path.join(tmp, 'rest-taken');
  for (const by of ['person', 'system', 'update'] as const) {
    writeRunState(dir, { state: 'running', at: NOW - MIN, pid: 5, ends: [NOW - 2 * MIN] });
    let at = NOW;
    const marks = new RunStateMarks(dir, undefined, () => at);
    marks.quit('rest', true);
    at += MIN;
    marks.quit('rest');
    assert.deepEqual(readRunState(dir), { state: 'quit', by: 'rest', at: NOW, awake: true, ends: [NOW - 2 * MIN] }, 'one rest, one mark');
    marks.quit(by);
    assert.equal(marks.by, by);
    assert.deepEqual(readRunState(dir), { state: 'quit', by, at: NOW + MIN, ends: [NOW - 2 * MIN] }, `${by}: nothing of the rest is left`);
    at += MIN;
    for (const later of ['person', 'rest', 'system'] as const) marks.quit(later, true);
    assert.deepEqual([marks.by, readRunState(dir)?.at], [by, NOW + MIN], 'from there on the first quit wins, as ever');
  }
});

test('25.4.26: a quit while another company\'s update installs is the update\'s, not the person\'s', () => {
  const now = 1_000_000_000;
  assert.equal(quitBy(false, undefined, now), 'person', 'no install running: the person quit');
  assert.equal(quitBy(true, undefined, now), 'update', 'this company\'s own update drains');
  assert.equal(quitBy(false, now - 30_000, now), 'update', 'the installer closes this company while the install lock is held');
  assert.equal(quitBy(false, now - 11 * 60_000, now), 'person', 'a stale lock holds nothing');
});
