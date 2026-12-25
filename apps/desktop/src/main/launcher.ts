// "Keep agents running" (B-044, preferences.openAtLogin), the start side: <userData>/run-state.json
// says whether the app is running or was quit on purpose (the person, an update install, the system
// ending the session) and remembers unexpected ends. Every start reads it before anything else runs
// (index.ts, before desktop.ts is even loaded). Who started this process (`LaunchSource`):
//   * 'person' – the person, an update relaunch (the install helper's `--updated` start, updates/install-helper.ts,
//     carries no `--launcher`, so the 10 minutes after an update quit never hold it back), the macOS/Linux sign-in
//     item (on Linux not for a company this PC was taken out of: launcher-companies.ts ordinaryLaunchMode): always starts,
//     counts an unexpected end and lifts the crash-loop cap;
//   * 'task' – the Windows task (launcher-windows.ts; `--launcher`): it fires at sign-in, after a crash or
//     hang of the app's executable (Application log events 1000/1002, 30 s later) and at the next due work
//     the person's last quit wrote – and cannot say which, so the state decides;
//   * 'unit' – the macOS LaunchAgent / Linux systemd unit (`--launcher`): a start after sign-in and a
//     restart of a unit-started app that exited with an error.
// A launcher start ('task', 'unit') goes on only when the app should be running and is not:
//   * the single-instance lock is held → index.ts quits before this file decides anything;
//   * the last state is 'running' (no deliberate quit since this boot) → an unexpected end: start in the
//     background with one quiet notice "Restarted after an unexpected close" – unless it is the 3rd
//     unexpected end within 30 minutes: then stop restarting (one notice) until the person starts the
//     app, or (Windows) a task start 30 minutes after the cap: a later sign-in or due work;
//   * an update install → not while its installer may run (10 minutes); the session ended (shutdown,
//     restart, log-off, Fast Startup: session-end.ts) or a 'running' state from before this boot → start;
//   * quit by the person → it stays quit (closing has to close): only a Windows task start from 5 minutes after the
//     quit on, or when the quit was before this boot (a sign-in), starts it; a macOS/Linux unit start never does;
//   * it ended itself to rest (company-rest.ts): in the same session only when it is needed now (company-need.ts), whatever the
//     mode; a rest from before this boot is a sign-in like any other. A quit that comes while it ends to rest counts instead.
// A Windows task start that goes on writes nothing and hands over (`handoff`): index.ts starts the app again detached
// as an ordinary 'person' start, so the app never runs as the task's instance (re-registering the task cannot end it,
// IgnoreNew never swallows a crash event). The boot journal (runtime/repair/journal.ts) is not touched.
// 12.1.3 (23.12.2026: a notebook restarted, one of its three companies was open, "the PC is off" stood for the other two and
// nothing could start them): with "Keep agents running" off, "Wake while closed" (devices.wakeHelper, absent = on) registers the
// launcher too (launchMode 'wake'). Such a start asks only whether the company is needed now (shared/model/company-need.ts, the
// wake helper's own rule): yes – it goes on in the background; no ('unneeded') – index.ts leaves the wake helper waiting and ends.
// Beside `ends` (the cap above) the state counts unexpected ends in a row (`fails`): that rule waits longer after each from the 3rd
// on, and the start after the 3rd says so once ('failing'). A start by hand, a quit and a run of 30 minutes (clearFails) end the count.
// While an update installs (the install helper's lock folder, younger than 10 minutes) a launcher start ends before
// anything else – no handoff, no sibling company, no wake helper (installHoldOff, index.ts): it would hold the files.
// Owns: the run-state file, the launch decision and the quit marks. Never: imports electron (index.ts
// and desktop.ts pass values in) or registers anything with the OS (launcher-tasks.ts, launcher-windows.ts).

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REMOVED_FILE } from '../shared/model/companies.ts';
import { resting } from '../shared/model/company-rest.ts';
import { CRASH_ENDS, failsOf, needOf, type Need } from '../shared/model/company-need.ts';
import { INSTALL_LOCK, INSTALL_LOCK_STALE_MS, NEXT_DUE_FILE, RUN_STATE_FILE, UPDATE_GRACE_MS, WORK_STATE_FILE, type NextDue, type QuitBy, type RunState, type WorkState } from '../shared/model/launch.ts';

export const REST_ONLY_FLAG = '--rest-only';
export const LAUNCHER_FLAG = '--launcher';
export const BACKGROUND_FLAG = '--background';
export const SIGN_IN_FLAG = '--sign-in'; // the Linux autostart entry's start
export const RESTARTED_FLAG = '--restarted'; // a Windows task start after an unexpected close handed over (its notice)
export const CAP_ENDS = 3;
export const CAP_WINDOW_MS = 30 * 60_000;
export const QUIT_SETTLE_MS = 5 * 60_000;

export type LaunchSource = 'person' | 'task' | 'unit';
export type LaunchNotice = 'restarted' | 'failing' | 'capped';
/** What starts a closed company without the person: 'login' – "Keep agents running", at every sign-in; 'wake' – only "Wake while closed", when it is needed; 'off' – neither. */
export type LaunchMode = 'login' | 'wake' | 'off';
export const launchMode = (openAtLogin: boolean, wakeHelper: boolean): LaunchMode => (openAtLogin ? 'login' : wakeHelper ? 'wake' : 'off');
/** When this session began: the PC's start – or, for a mark made at `at`, what the caller looks up for it (host/session-start.ts). */
export type SessionStart = number | ((at: number | undefined) => number);
export const sessionSince = (start: SessionStart, at: number | undefined): number => (typeof start === 'number' ? start : start(at));

export const NOTICES: Record<LaunchNotice, { title: string; body: string }> = {
  restarted: { title: 'Restarted after an unexpected close', body: '' },
  failing: { title: 'Closed unexpectedly 3 times in a row', body: 'It tries again by itself when work is waiting. You can also open it yourself.' },
  capped: { title: 'Closed unexpectedly 3 times', body: 'It stays closed for now. You can open it again yourself.' },
};

export interface LaunchInput {
  previous: RunState | undefined;
  source: LaunchSource;
  now: number;
  bootAt: number; // when this system booted (a 'running' state from before it ended with the system; a quit before it: a task start is a sign-in)
  pid: number;
  need?: Need | null; // 'wake' mode, and a company at rest: what company-need.ts says (null: nothing needs it)
  byHand?: boolean; // the person opened it on this PC (no --background, no --launcher): the unexpected ends in a row are over
}

export interface LaunchDecision {
  start: boolean;
  reason: 'start' | 'unexpected' | 'capped' | 'quit' | 'updating' | 'resume' | 'signin' | 'needed' | 'unneeded';
  write?: RunState; // the state to write now (none: leave the file as it is)
  notice?: LaunchNotice;
  restOnly?: true; // the Windows task hands over a file wake, not a due task
  handoff?: true; // a Windows task start that goes on: start the app again detached (it writes the state)
}

/** Where a start came from: `--launcher` is the Windows task on Windows, a launchd/systemd unit elsewhere. */
export function launchSource(platform: string, launcher: boolean): LaunchSource {
  return !launcher ? 'person' : platform === 'win32' ? 'task' : 'unit';
}

/** The pure decision (see the header). */
export function decideLaunch(input: LaunchInput): LaunchDecision {
  const decision = decide(input);
  if (input.source !== 'task' || !decision.start) return decision;
  const { start, reason, notice } = decision; // no write: the detached start decides again and writes
  const restOnly = reason === 'needed' && input.need?.why === 'files';
  return { start, reason, ...(notice ? { notice } : {}), handoff: true, ...(restOnly ? { restOnly: true as const } : {}) };
}

function decide(input: LaunchInput): LaunchDecision {
  const { previous, now } = input;
  const recent = (previous?.ends ?? []).filter((at) => Number.isFinite(at) && now - at >= 0 && now - at < CAP_WINDOW_MS);
  const unexpected = previous?.state === 'running' && previous.at >= input.bootAt;
  const ends = unexpected ? [...recent, now].slice(-CAP_ENDS) : recent;
  const fails = input.byHand ? 0 : failsOf(previous, previous && previous.at <= now ? previous.at : undefined, input.bootAt);
  const inARow = fails ? { fails } : {};
  const running: RunState = { state: 'running', at: now, pid: input.pid, ...(ends.length ? { ends } : {}), ...inARow };
  const failing = unexpected && fails === CRASH_ENDS; // once per row
  const again: LaunchNotice = failing ? 'failing' : 'restarted';
  const updating = previous?.state === 'quit' && previous.by === 'update' && now - previous.at < UPDATE_GRACE_MS;
  if (input.need !== undefined && input.source !== 'person') { // needOf has weighed the quit and the unexpected ends
    if (updating && previous.at >= input.bootAt) return { start: false, reason: 'updating' }; // no wake helper either: it would hold the files
    if (!input.need || input.need.at > now) return { start: false, reason: 'unneeded' };
    return { start: true, reason: 'needed', write: running, ...(unexpected ? { notice: again } : {}) };
  }
  if (input.source === 'person' || !previous) return { start: true, reason: 'start', write: running, ...(failing ? { notice: again } : {}) };
  if (previous.capped !== undefined) {
    if (input.source === 'task' && now - previous.capped >= CAP_WINDOW_MS) return { start: true, reason: 'signin', write: running };
    return { start: false, reason: 'capped' };
  }
  if (unexpected) {
    if (ends.length >= CAP_ENDS) return { start: false, reason: 'capped', write: { state: 'quit', by: 'launcher', at: now, ends, capped: now, ...inARow }, notice: 'capped' };
    return { start: true, reason: 'unexpected', write: running, notice: again };
  }
  if (previous.state === 'running') return { start: true, reason: 'resume', write: running }; // ended with the system before this boot
  if (updating) return { start: false, reason: 'updating' };
  if (previous.by === 'update' || previous.by === 'system' || previous.by === 'rest') return { start: true, reason: 'resume', write: running };
  if (input.source === 'task' && (now - previous.at >= QUIT_SETTLE_MS || previous.at < input.bootAt)) return { start: true, reason: 'signin', write: running };
  return { start: false, reason: 'quit' };
}

/**
 * 02.12.2026 (task_gvdwtm49): whether a launcher start holds off because an update installs right now – the install lock
 * (`lockMtimeMs`: its folder's time; undefined: none) is younger than INSTALL_LOCK_STALE_MS. A lock from the future by
 * more than a minute (a clock change) or an older one holds nothing, so a helper that never ended blocks no start for long.
 */
export function installHoldOff(lockMtimeMs: number | undefined, now: number): boolean {
  if (lockMtimeMs === undefined || !Number.isFinite(lockMtimeMs)) return false;
  const age = now - lockMtimeMs;
  return age >= -60_000 && age < INSTALL_LOCK_STALE_MS;
}

/**
 * 25.4.26 (09.12.2026): who ends this app at its quit. The person – unless its own update drains (`draining`) or another
 * company's update installs right now (the install lock, installHoldOff): the Windows installer closes every company's
 * Autark.exe with a close request, which looked like the person's quit, so that company stayed off after the update
 * (no wake by the updated start, companies.ts wakeCompanies; its next launcher start kept it quit) – on teydra-server the
 * linked PCs lost it for 23 minutes on 09.12.2026.
 * Trade-off (Vera, 09.12.2026): a company the person really quits by hand while the lock is held (≤10 min) counts as
 * the update's and is woken after it – once; that is cheaper than every update losing a company for 20+ minutes.
 */
export function quitBy(draining: boolean, lockMtimeMs: number | undefined, now: number): QuitBy {
  return draining || installHoldOff(lockMtimeMs, now) ? 'update' : 'person';
}

/** The install lock folder's time in the person's temp folder, or undefined when there is none. */
export function installLockTime(dir: string = os.tmpdir()): number | undefined {
  try { return statSync(path.join(dir, INSTALL_LOCK)).mtimeMs; } catch { return undefined; }
}

function readJson(file: string): unknown {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; }
}

/** The stored run state, or undefined when missing or unreadable. */
export function readRunState(dataDir: string): RunState | undefined {
  const value = readJson(path.join(dataDir, RUN_STATE_FILE)) as Partial<RunState> | undefined;
  if (!value || (value.state !== 'running' && value.state !== 'quit') || typeof value.at !== 'number') return undefined;
  return value as RunState;
}

/** The runtime's next due time, or null / undefined. */
export function readNextDue(dataDir: string): number | null | undefined {
  const value = readJson(path.join(dataDir, NEXT_DUE_FILE)) as Partial<NextDue> | undefined;
  return typeof value?.at === 'number' || value?.at === null ? value.at : undefined;
}

/** What the runtime last said about open work and the next time, or undefined (an older version, or unreadable). */
export function readWorkState(dataDir: string): Partial<WorkState> | undefined {
  const value = readJson(path.join(dataDir, WORK_STATE_FILE));
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Partial<WorkState> : undefined;
}

/** Whether a closed company is needed, from its three small files (company-need.ts). */
export function readNeed(dataDir: string, now: number, since: number): Need | undefined {
  return needOf({ work: readWorkState(dataDir), nextDue: readNextDue(dataDir), run: readRunState(dataDir), now, since });
}

/** Small atomic write (temp file + rename); never throws (a missing file only means "start"). */
export function writeRunState(dataDir: string, state: RunState, log?: (line: string) => void): void {
  const file = path.join(dataDir, RUN_STATE_FILE);
  try {
    mkdirSync(dataDir, { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(state)}\n`, 'utf8');
    renameSync(temp, file);
  } catch (error) {
    log?.(`run state not written: ${(error as Error)?.message ?? 'error'}`);
  }
}

/** The helper saw a rest before starting us. A quit or a removal on the way wins, as does uncertainty. */
function mayResumeRest(dataDir: string, previous: RunState | undefined): boolean {
  if (!resting(previous) || !Number.isFinite(previous?.at) || existsSync(path.join(dataDir, REMOVED_FILE))) return false;
  const work = readWorkState(dataDir);
  return work?.v === 1 && Number.isFinite(work.at) && typeof work.open === 'boolean' &&
    (work.next === null || Number.isFinite(work.next)) && work.removed === undefined;
}

/** Reads the state, decides and writes the new state (index.ts, before anything else starts). */
export function beginLaunch(input: Omit<LaunchInput, 'previous' | 'need' | 'bootAt'> & { dataDir: string; bootAt: SessionStart; mode?: LaunchMode; restOnly?: boolean }): LaunchDecision {
  const previous = readRunState(input.dataDir);
  if (input.restOnly && !mayResumeRest(input.dataDir, previous)) return { start: false, reason: 'quit' };
  const bootAt = sessionSince(input.bootAt, previous?.at);
  const sameSessionRest = previous && resting(previous) && previous.at >= bootAt;
  const need = input.mode === 'wake' || sameSessionRest ? readNeed(input.dataDir, input.now, bootAt) ?? null : undefined;
  if (input.source !== 'person' && need?.why === 'files' && !mayResumeRest(input.dataDir, previous)) return { start: false, reason: 'quit' };
  const decision = decideLaunch({ ...input, previous, bootAt, ...(need === undefined ? {} : { need }) });
  if (decision.write) writeRunState(input.dataDir, decision.write);
  return decision;
}

/** The app of `pid` has run for 30 minutes (index.ts): the unexpected ends before it are over. */
export function clearFails(dataDir: string, pid: number, log?: (line: string) => void): void {
  const state = readRunState(dataDir);
  if (state?.state !== 'running' || state.pid !== pid || state.fails === undefined) return;
  writeRunState(dataDir, { state: 'running', at: state.at, pid, ...(state.ends ? { ends: state.ends } : {}) }, log);
}

/**
 * The quit marks of one process: the first deliberate quit wins (an ending session's 'system' is
 * not turned into 'person' by the quit that follows it; an update's quit stays 'update'). Only a rest, which nobody
 * asked for, gives way to the first quit after it (shutdown.ts).
 */
export class RunStateMarks {
  private readonly dataDir: string;
  private readonly log?: (line: string) => void;
  private readonly now: () => number;
  private mark: QuitBy | undefined;

  constructor(dataDir: string, log?: (line: string) => void, now: () => number = Date.now) {
    this.dataDir = dataDir;
    this.log = log;
    this.now = now;
  }

  /** The quit mark of this process (none yet: undefined). */
  get by(): QuitBy | undefined {
    return this.mark;
  }

  /** A helper found this instance still holding the lock. A quit here wins even if its file write failed. */
  mayResumeRest(): boolean {
    return this.mark === 'rest' && mayResumeRest(this.dataDir, readRunState(this.dataDir));
  }

  quit(by: QuitBy, awake = false): void {
    if (this.mark && (this.mark !== 'rest' || by === 'rest')) return;
    this.mark = by;
    const previous = readRunState(this.dataDir);
    writeRunState(this.dataDir, { state: 'quit', by, at: this.now(), ...(awake ? { awake: true as const } : {}), ...(previous?.ends?.length ? { ends: previous.ends } : {}) }, this.log);
  }
}
