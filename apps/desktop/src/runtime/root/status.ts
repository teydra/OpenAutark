// <data>/STATUS.md – the one generated page that says, per part of the app, whether it runs (ok), runs on a stand-in
// (fallback), waits and goes on by itself (waits) or needs the person (needs you), plus the last problems from the log.
// "Die KI muss genau wissen, was im System passiert, ohne überladen zu sein": every agent's prompt carries ONE line about
// it (environmentNow: "System: all parts ok" or the first part that is not, + how many more), the skill system-doctor
// tells how to read and repair from it. Built like the README writer (root/readme.ts): a pure text builder, written
// only when the text changed, as the app's own write, gathered for GATHER_MS after a bus event or a new log problem.
// Einfach-Runde 29.11.2026: one facts function (statusFacts) feeds both the page and the prompt line – never a second check.
// identity-sync P9 (30.11.2026): the Devices part – one line per device of the company with its link state and since when,
// and a communication-only device an agent still runs on (root/status-devices.ts) – stands where "Linked PCs" stood; P6's
// Sync line beside it says which device lags behind in the version-vector sync (devices/sync/health.ts).
// 04.12.2026 (idle mark, DESIGN-2 §3): the Check-ins part – agents that stopped with work open (runtime/idle/presence.ts
// checkInFacts): ok with none, else waits – their check-ins come by themselves, a stuck one shows on Team and a task of it
// standing still a day goes to its lead (tasks/stuck-escalation.ts); nobody else is told, so it never needs the person.
// Last in the page's order: the prompt's one line names it only when nothing else is wrong.
// Owns: the facts' gathering from existing signals, the lines' words, the page's text, when it is written.
// Never: a token, secret or account e-mail (labels go through cleanLabel), a check of its own that costs more than a read,
// a throw out of the writer (a failure logs one warn), or a watcher owner.

import { statfsSync } from 'node:fs';
import path from 'node:path';
import type { Bus } from '../bus.ts';
import type { Logger, RuntimeServices } from '../contracts.ts';
import type { AccountState } from '../../shared/model/providers.ts';
import type { AppStatus } from '../../shared/model/apps.ts';
import type { BridgeStatus } from '../../shared/model/bridges.ts';
import type { RelayState } from '../../shared/model/relay.ts';
import type { SandboxOff } from '../../shared/model/system.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { ROOT_STATUS } from './layout.ts';
import { writeMap, GATHER_MS as README_GATHER_MS } from './readme.ts';
import type { OwnWrites } from './text-doc.ts';
import { openFileProblems, type OpenProblem } from './open-file.ts';
import { problemRing, type Problem, type ProblemRing } from '../system/log.ts';
import { BootJournal } from '../repair/journal.ts';
import { cleanLabel, holdState } from '../accounts/plan-hold.ts';
import { profileZone } from '../context/time.ts';
import { BridgeRepo } from '../bridges/repo.ts';
import { linkedPhones } from '../phone/linked.ts';
import { commOnlyHomes, deviceFacts, deviceLines, syncLine, type CommOnlyHome, type DeviceFact, type SyncFact } from './status-devices.ts';
import { syncHealth } from '../devices/sync/health.ts';
import { PHONE_RELAY_SHARE, RELAY_DAY_BUDGET } from '../devices/rendezvous/phone-traffic.ts';
import { checkInFacts } from '../idle/presence.ts';
import { LONG_WAIT_MS, type MemoryWaitState } from '../agents/dispatch-memory.ts'; // 08.12.2026
import { appsText } from '../system/memory-reading.ts';
import '../contracts/apps.ts'; // RuntimeServices.apps

/** Events are gathered this long before STATUS.md is written (a little slower than the README's team changes). */
export const STATUS_GATHER_MS = Math.round(README_GATHER_MS * 1.5);

const GB = 1024 ** 3;
/** Below this the data folder's disk is told (context/environment.ts diskLine uses the same limit). */
export const DISK_TELL_BYTES = 2 * GB;
/** Not-ok lines shown per part before "+N more". */
const MAX_LINES = 5;

/** Free space of the disk `dir` lies on; undefined when it cannot be read. */
export function freeBytes(dir: string): number | undefined {
  try { const stats = statfsSync(dir); return Number(stats.bavail) * Number(stats.bsize); } catch { return undefined; }
}

export type StatusWord = 'ok' | 'fallback' | 'waits' | 'needs you';
export interface StatusLine { word: StatusWord; part: string; reason: string }

/** What the app knows now; a part whose source could not be read is absent (and has no line). */
export interface StatusFacts {
  engines?: Array<{ name: string; state: AccountState; hold?: string; why?: string }>;
  retries?: number;
  /** identity-sync P9: the other devices of the company, each with its link state and since when (root/status-devices.ts). */
  devices?: DeviceFact[];
  /** P9: communication-only devices an agent still runs on (no turn starts for it there). */
  commOnlyHomes?: CommOnlyHome[];
  /** `phonesOver` (02.12.2026): phones whose tunnel bytes today passed their share of the server's daily budget (phone-traffic.ts). */
  meeting?: { status: RelayState['status']; error?: string; held?: 'quota' | 'off'; phonesOver?: Array<{ name: string; mb: number }> };
  phones?: Array<{ name: string; via: 'app' | 'adb'; use?: 'on' | 'off' | 'away'; pc?: string }>;
  apps?: Array<{ name: string; status: AppStatus; error?: string }>;
  bridges?: Partial<Record<BridgeStatus, number>>;
  voice?: 'ready' | 'off' | 'missing';
  settings?: { notice?: string; held: string[] };
  /** Einfach-Runde 2 point 10: open files whose last good state is in use (root/open-file.ts). */
  files?: Array<Pick<OpenProblem, 'label' | 'problem'>>;
  /** Only when the disk is low. */
  disk?: { freeGb: number };
  boot?: { phase: string; attempts: number; lastError?: string; repair?: string };
  /** identity-sync P4: this device's number and its user's (runtime/numbers); {} while it has none. */
  numbers?: { device?: number; user?: number };
  /** identity-sync P6: per device of the company how many changes its vector does not show yet, and its last complete link-up (devices/sync/health.ts). */
  sync?: SyncFact[];
  /** 04.12.2026: the names of the agents open and not running (not stuck), and of the stuck ones (runtime/idle/presence.ts). */
  checkIns?: { open: string[]; stuck: string[] };
  /** 08.12.2026: turns waiting for memory at least LONG_WAIT_MS (agents/dispatch-memory.ts state). */
  memory?: MemoryWaitState;
  /** Linux: Autark runs without Chromium's sandbox (host/linux-sandbox.ts) – agents use that browser too. */
  sandbox?: SandboxOff;
  problems: Problem[];
}

/** What holds the turns, in the words of the gate's own reason (agents/dispatch-memory.ts short()). */
const MEMORY_SHORT: Record<NonNullable<MemoryWaitState['short']>, string> = {
  ram: 'RAM is full', commit: "Windows' commit limit is nearly used up", pressure: 'the system reports memory pressure',
  busy: 'Autark is busy with many turns',
};

function memoryLine(wait: MemoryWaitState): StatusLine {
  const minutes = Math.max(1, Math.round(wait.waitedMs / 60_000));
  const numbers = [
    ...(wait.short ? [MEMORY_SHORT[wait.short]] : []),
    `${(wait.freeMiB / 1024).toFixed(1)} GB RAM free`,
    ...(wait.commitUsedPct !== undefined ? [`commit ${Math.round(wait.commitUsedPct)} % used`] : []),
  ];
  const relieved = wait.relieved ? `; Autark already closed ${wait.relieved}` : '';
  const apps = wait.apps?.length ? `; biggest other apps: ${appsText(wait.apps)} – ask the person to close one` : '';
  return line('waits', 'Memory', `${plural(wait.waiting, 'turn')} wait${wait.waiting === 1 ? 's' : ''} for free memory, the oldest ${minutes} min (${numbers.join(', ')}) – each starts by itself when memory frees${relieved}${apps}`);
}

const line = (word: StatusWord, part: string, reason: string): StatusLine => ({ word, part, reason });
const names = (items: string[]): string => items.join(', ');
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The lines of one part: not-ok ones as they are (at most MAX_LINES, then one "+N more"), ok ones joined by `okLine`. */
function fold(part: string, bad: StatusLine[], okNames: string[], okText: (names: string) => string): StatusLine[] {
  const out = bad.slice(0, MAX_LINES);
  if (bad.length > MAX_LINES) out.push(line('waits', part, `+${bad.length - MAX_LINES} more not ok`));
  if (okNames.length) out.unshift(line('ok', part, okText(names(okNames))));
  return out;
}

function engineLines(engines: NonNullable<StatusFacts['engines']>): StatusLine[] {
  const part = 'Engines & accounts';
  if (!engines.length) return [line('needs you', part, 'no account connected – the person connects one in Settings › Accounts')];
  const usable = (state: AccountState) => state === 'ok' || state === 'unknown' || state === 'cooling';
  const okNames: string[] = [];
  const bad: StatusLine[] = [];
  for (const account of engines) {
    const others = engines.some((other) => other !== account && usable(other.state) && !other.hold);
    const why = account.why ? ` (${account.why.replace(/\.$/, '')})` : ''; // 07.12.2026: what its check said
    if (account.state === 'needs_login') bad.push(line('needs you', part, `${account.name}: sign-in lapsed – accounts.sign_in starts it, the person finishes it`));
    else if (account.state === 'error') bad.push(others ? line('fallback', part, `${account.name}: error${why} – the other accounts take its turns`) : line('needs you', part, `${account.name}: error${why} and no other account runs`));
    else if (account.state === 'unreachable') bad.push(others ? line('fallback', part, `${account.name}: not running on this PC – the other accounts take its turns; it returns by itself once it answers`) : line('needs you', part, `${account.name}: not running on this PC and no other account runs – the person starts it`));
    else if (account.hold || account.state === 'cooling') bad.push(line('waits', part, `${account.name}: ${account.hold ?? 'cooling'}`));
    else okNames.push(account.name);
  }
  return fold(part, bad, okNames, (list) => `${list} signed in`);
}

function meetingLine(meeting: NonNullable<StatusFacts['meeting']>): StatusLine {
  const part = 'Meeting server';
  if (meeting.status === 'connected') return meeting.held ? line('fallback', part, `connected, its fallback tunnel is ${meeting.held === 'quota' ? 'used up for today' : 'switched off'} – direct links go on`) : line('ok', part, 'connected');
  if (meeting.status === 'off') return line('ok', part, 'off – no address set; PCs on this network still find each other');
  if (meeting.status === 'connecting') return line('waits', part, 'connecting');
  return line('fallback', part, `not reachable${meeting.error ? ` (${meeting.error})` : ''} – it retries; links on this network go on`);
}

/** 02.12.2026 (no WebRTC on phones – the counters are the health signal of the phones' relay bytes): one line for every
 *  phone past its share of the server's daily tunnel budget. */
function phonesOverLine(over: NonNullable<NonNullable<StatusFacts['meeting']>['phonesOver']>): StatusLine {
  const share = Math.round(PHONE_RELAY_SHARE * 100);
  const budget = Math.round(RELAY_DAY_BUDGET / 2 ** 20);
  return line('fallback', 'Meeting server', `${names(over.map((phone) => `${phone.name} (${phone.mb} MB)`))} through its tunnel today – past ${share} % of its daily budget per device (${budget} MB); a phone goes direct when it reaches an address of a device (same network, or the peer port open on the router), and past the budget a tunnel closes until 00:00 UTC`);
}

function phoneLines(phones: NonNullable<StatusFacts['phones']>): StatusLine[] {
  const part = 'Phones';
  const okNames: string[] = [];
  const bad: StatusLine[] = [];
  for (const phone of phones) {
    if (phone.via === 'adb') okNames.push(`${phone.name} (ADB${phone.pc ? `, on ${phone.pc}` : ''})`);
    else if (phone.pc) okNames.push(`${phone.name} (on ${phone.pc})`);
    else if (phone.use === 'off') bad.push(line('needs you', part, `${phone.name}: phone use is off – the person turns it on in the app`));
    else if (phone.use !== 'away') okNames.push(`${phone.name} (phone use on)`); // P9: one not connected is the Devices part's "waiting"
  }
  return fold(part, bad, okNames, (list) => `linked: ${list}`);
}

function appLines(apps: NonNullable<StatusFacts['apps']>): StatusLine[] {
  const part = 'Connectors';
  const okNames: string[] = [];
  const bad: StatusLine[] = [];
  for (const app of apps) {
    const why = app.error ? ` – ${app.error}` : '';
    if (app.status === 'ok') okNames.push(app.name);
    else if (app.status === 'off') continue;
    else if (app.status === 'connecting') bad.push(line('waits', part, `${app.name}: connecting`));
    else if (app.status === 'waiting') bad.push(line('needs you', part, `${app.name}: its sign-in page is open – the person finishes it there`));
    else if (app.status === 'signin') bad.push(line('needs you', part, `${app.name}: needs a sign-in${why} – apps.reconnect opens it`));
    else bad.push(line('needs you', part, `${app.name}: error${why}`));
  }
  return fold(part, bad, okNames, (list) => `connected: ${list}`);
}

function bridgeLines(bridges: NonNullable<StatusFacts['bridges']>): StatusLine[] {
  const part = 'Chat bridges';
  const count = (status: BridgeStatus) => bridges[status] ?? 0;
  const out: StatusLine[] = [];
  if (count('connected')) out.push(line('ok', part, `${plural(count('connected'), 'bridge')} connected`));
  if (count('connecting')) out.push(line('waits', part, `${plural(count('connecting'), 'bridge')} connecting`));
  if (count('error')) out.push(line('needs you', part, `${plural(count('error'), 'bridge')} in error – app.status and the log name the reason`));
  return out;
}

/** 04.12.2026: "Check-ins: 2 agents not finished, 1 stuck (Tom) – shown on Team; …" – see the header for the words. */
function checkInLine(checkIns: NonNullable<StatusFacts['checkIns']>): StatusLine {
  const part = 'Check-ins';
  const { open, stuck } = checkIns;
  if (!open.length && !stuck.length) return line('ok', part, 'no agent stopped with work open');
  const said = [open.length ? `${plural(open.length, 'agent')} not finished` : '', stuck.length ? `${stuck.length} stuck (${names(stuck)})` : ''].filter(Boolean).join(', ');
  return line('waits', part, `${said} – shown on Team; a task standing still a day goes to its lead`);
}

function bootLine(boot: NonNullable<StatusFacts['boot']>): StatusLine {
  const part = 'Start';
  if (boot.repair) return line('needs you', part, `the start is pinned to repair (${boot.repair}${boot.lastError ? `: ${boot.lastError}` : ''}) – the person presses Retry or restores data`);
  if (boot.phase === 'starting') return line('waits', part, `starting${boot.attempts > 1 ? `, attempt ${boot.attempts}` : ''}`);
  if (boot.attempts > 1 || boot.lastError) return line('fallback', part, `up after ${plural(Math.max(boot.attempts, 1), 'attempt')}${boot.lastError ? `; last error: ${boot.lastError}` : ''}`);
  return line('ok', part, 'up');
}

/** The status lines of these facts, in the page's order. */
export function statusLines(facts: StatusFacts): StatusLine[] {
  const out: StatusLine[] = [];
  if (facts.boot) out.push(bootLine(facts.boot));
  if (facts.engines) out.push(...engineLines(facts.engines));
  if (facts.memory) out.push(memoryLine(facts.memory)); // 08.12.2026: before the retries – it is why work waits
  if (facts.retries !== undefined) out.push(facts.retries ? line('waits', 'Work waiting to retry', `${plural(facts.retries, 'wake')} – each runs again by itself`) : line('ok', 'Work waiting to retry', 'none'));
  if (facts.devices?.length || facts.commOnlyHomes?.length) out.push(...deviceLines(facts.devices ?? [], facts.commOnlyHomes));
  if (facts.sync?.length) out.push(syncLine(facts.sync));
  if (facts.meeting) out.push(meetingLine(facts.meeting));
  if (facts.meeting?.phonesOver?.length) out.push(phonesOverLine(facts.meeting.phonesOver));
  if (facts.phones?.length) out.push(...phoneLines(facts.phones));
  if (facts.apps?.length) out.push(...appLines(facts.apps));
  if (facts.bridges) out.push(...bridgeLines(facts.bridges));
  if (facts.voice) out.push(facts.voice === 'ready' ? line('ok', 'Voice', 'speech to text ready – dictation and recordings are heard') : facts.voice === 'off' ? line('ok', 'Voice', 'speech to text is switched off') : line('needs you', 'Voice', 'no speech to text – the person downloads the local model or connects an account (Speech to text in Settings › Models)'));
  if (facts.settings) {
    if (facts.settings.held.length) out.push(line('needs you', 'Settings', `section${facts.settings.held.length === 1 ? '' : 's'} ${names(facts.settings.held)} of settings.json not applied (the last good values stay; the edit is kept in settings.rejected.json)${facts.settings.notice ? ` – ${excerpt(facts.settings.notice, 100)}` : ''}`));
    else if (facts.settings.notice) out.push(line('needs you', 'Settings', excerpt(facts.settings.notice, 140)));
    else out.push(line('ok', 'Settings', 'settings.json applied'));
  }
  for (const file of facts.files ?? []) out.push(line('needs you', 'Open files', `${file.label}: ${excerpt(file.problem, 100)} – its last good state stays in use until the file is fixed`));
  if (facts.numbers) {
    const { device, user } = facts.numbers;
    out.push(device !== undefined && user !== undefined
      ? line('ok', 'Numbers', `this device is ${device}, its user ${user} – new chats, agents, spaces and schedules take stamps ${user}.${device}.n`)
      : line('fallback', 'Numbers', 'this device has no number yet – new things take old-shape ids until a start or a link gives one (runtime/numbers)'));
  }
  if (facts.sandbox) out.push(facts.sandbox.fix
    ? line('needs you', 'Browser sandbox', 'off – websites in the browser are not walled off from this PC; Settings › General has the command that fixes it')
    : line('fallback', 'Browser sandbox', 'off – websites in the browser are not walled off from this PC (Autark was started with --no-sandbox)'));
  if (facts.disk) out.push(line('needs you', 'Disk',`only ${facts.disk.freeGb.toFixed(1)} GB free on this PC – make room (temp files, caches, build output)`));
  if (facts.checkIns) out.push(checkInLine(facts.checkIns));
  return out;
}

const when = (at: number): string => new Date(at).toISOString().slice(0, 19).replace('T', ' ');

function problemText(problem: Problem): string {
  const fields = problem.fields ? ` (${Object.entries(problem.fields).map(([key, value]) => `${key}=${value}`).join(', ')})` : '';
  return `- ${when(problem.at)} ${problem.level}: ${problem.message}${fields}`;
}

/** The text of <data>/STATUS.md. */
export function statusText(facts: StatusFacts): string {
  const lines = statusLines(facts);
  return [
    '# System status',
    '',
    'Written by the app and kept current; an edit here is overwritten. Each line starts with: ok (runs), fallback (runs on a stand-in), waits (goes on by itself) or needs you (a person or an agent has to act). Diagnosis and repair: skill system-doctor.',
    '',
    ...(lines.length ? lines.map((entry) => `${entry.word} – ${entry.part}: ${entry.reason}`) : ['No part could be read yet.']),
    '',
    facts.problems.length ? '## Recent problems (UTC, newest last; the whole log is logs/runtime.log)' : '## Recent problems',
    '',
    ...(facts.problems.length ? facts.problems.map(problemText) : ['none since this start']),
    '',
  ].join('\n');
}

/** The one prompt line: all parts ok, or the first one that is not (+ how many more). '' when nothing could be read. */
export function systemLine(facts: StatusFacts, file: string): string {
  const lines = statusLines(facts);
  if (!lines.length) return '';
  const bad = lines.filter((entry) => entry.word !== 'ok');
  if (!bad.length) return `System: all parts ok (details: ${file})`;
  const first = excerpt(`${bad[0].word} – ${bad[0].part}: ${bad[0].reason}`, 160);
  return `System: ${first} (${bad.length > 1 ? `+${bad.length - 1} more; ` : ''}details: ${file})`;
}

/** The seams of the gathering (tests pass their own). */
export interface StatusSources {
  now?: () => number;
  /** Free bytes of the disk `dir` lies on. */
  disk?: (dir: string) => number | undefined;
  /** boot.json as the BootJournal reads it. */
  boot?: () => { phase: string; attempts: number; lastError?: string; repair?: { code: string } } | undefined;
  /** The meeting server's last state (from 'relay.updated'). */
  relay?: () => RelayState | undefined;
  problems?: () => Problem[];
}

const quiet = <T>(read: () => T): T | undefined => { try { return read(); } catch { return undefined; } };

/** Every fact, each read in its own try – a source that is not wired or throws leaves its part out. */
export function statusFacts(s: RuntimeServices, sources: StatusSources = {}): StatusFacts {
  const facts: StatusFacts = { problems: sources.problems?.() ?? [] };
  const now = quiet(() => (sources.now ?? (() => s.clock.now()))()) ?? Date.now();
  facts.boot = quiet(() => {
    const boot = sources.boot?.() ?? new BootJournal({ dataDir: s.paths.data }).read();
    return boot ? { phase: boot.phase, attempts: boot.attempts, ...(boot.lastError ? { lastError: excerpt(boot.lastError, 100) } : {}), ...(boot.repair ? { repair: boot.repair.code } : {}) } : undefined;
  });
  facts.engines = quiet(() => {
    const zone = profileZone(s);
    return s.accounts.list().filter((account) => account.enabled !== false && account.state !== 'disabled').map((account) => {
      const hold = holdState(account, now, zone);
      return { name: cleanLabel(account.label, account.email), state: account.state, ...(hold ? { hold } : {}), ...(account.checkMessage ? { why: account.checkMessage } : {}) };
    });
  });
  // Einfach-Runde 2 point 3: work waiting by itself – a turn's wake that went back (agents/dispatch-runs.ts) and a due wake the
  // account gate holds while no account can run a turn (agents/dispatch-gate.ts); the engine lines above say until when.
  facts.retries = quiet(() => Number(s.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM wakes WHERE claimed_at IS NULL AND (attempts > 0 OR due_at <= ?)', [s.clock.now()])?.n ?? 0));
  facts.devices = quiet(() => deviceFacts(s, now)); // identity-sync P9: one line per device, its link state and since when
  facts.commOnlyHomes = quiet(() => { const homes = commOnlyHomes(s); return homes.length ? homes : undefined; });
  facts.sync = quiet(() => syncHealth(s).map((device) => ({ ...device, name: cleanLabel(device.name) }))); // identity-sync P6: who lags behind
  const relay = quiet(() => sources.relay?.());
  const phonesOver = (relay?.phones ?? []).filter((phone) => phone.overShare).map((phone) => ({ name: cleanLabel(phone.name), mb: Math.round(phone.relay / 2 ** 20) }));
  if (relay) facts.meeting = { status: relay.status, ...(relay.error ? { error: excerpt(relay.error, 60) } : {}), ...(relay.held ? { held: relay.held } : {}), ...(phonesOver.length ? { phonesOver } : {}) };
  facts.phones = quiet(() => linkedPhones(s).map((phone) => ({ name: cleanLabel(phone.name), via: phone.via, ...(phone.use ? { use: phone.use } : {}), ...(phone.pc ? { pc: cleanLabel(phone.pc) } : {}) })));
  facts.apps = quiet(() => s.apps?.list().map((app) => ({ name: cleanLabel(app.name), status: app.status, ...(app.error ? { error: excerpt(app.error, 80) } : {}) })));
  facts.bridges = quiet(() => {
    const byStatus: Partial<Record<BridgeStatus, number>> = {};
    for (const bridge of new BridgeRepo(s.db).list()) byStatus[bridge.status] = (byStatus[bridge.status] ?? 0) + 1;
    return byStatus;
  });
  facts.voice = quiet(() => s.stt.state());
  facts.settings = quiet(() => {
    const notice = s.settings.notice?.();
    const held = s.settings.held?.() ?? [];
    return { ...(notice ? { notice } : {}), held };
  });
  facts.files = quiet(() => { const list = openFileProblems.list().map(({ label, problem }) => ({ label, problem })); return list.length ? list : undefined; });
  facts.numbers = quiet(() => (s.numbers ? s.numbers.self() ?? {} : undefined));
  facts.checkIns = quiet(() => (s.org && s.tasks && s.wakes ? checkInFacts(s) : undefined)); // 04.12.2026: the idle mark's check-ins
  facts.memory = quiet(() => { const wait = s.memoryWaits?.(); return wait && wait.waitedMs >= LONG_WAIT_MS ? wait : undefined; }); // 08.12.2026: the gate's one threshold
  facts.sandbox = quiet(() => s.host.app.sandboxOff);
  facts.disk = quiet(() => {
    const free = (sources.disk ?? freeBytes)(s.paths.data);
    return free !== undefined && free < DISK_TELL_BYTES ? { freeGb: Math.floor((free / GB) * 10) / 10 } : undefined;
  });
  for (const key of Object.keys(facts) as Array<keyof StatusFacts>) if (facts[key] === undefined) delete facts[key];
  return facts;
}

/** Bus events that can change a line (run.upserted only when the run failed or was interrupted). */
// 04.12.2026: agent.activity – a turn that starts or ends moves the Check-ins part (gathered like every event, written only on a change).
const WATCHED: ReadonlySet<string> = new Set(['account.upserted', 'account.removed', 'device.upserted', 'numbers.changed', 'agent.upserted', 'relay.updated', 'pwa.updated', 'bridge.upserted', 'apps.changed', 'update.state', 'settings.updated', 'voice.pull', 'run.upserted', 'agent.activity']);
const FAIL_WARN = 'STATUS.md not written';

export interface StatusMapDeps {
  /** The runtime's services, read when they are needed (they are built after this map). */
  services: () => RuntimeServices;
  bus: Pick<Bus, 'onAny'>;
  log: Logger;
  writes?: OwnWrites;
  sources?: StatusSources;
  ring?: ProblemRing;
}

/** Keeps <data>/STATUS.md current; start() follows the bus and the log ring, stop() ends that. */
export class StatusMap {
  private readonly deps: StatusMapDeps;
  private timer?: NodeJS.Timeout;
  private relay?: RelayState;
  private off: Array<() => void> = [];

  constructor(deps: StatusMapDeps) {
    this.deps = deps;
  }

  get file(): string {
    return path.join(this.deps.services().paths.data, ROOT_STATUS);
  }

  start(): void {
    this.stop();
    this.off = [
      this.deps.bus.onAny((event, data) => {
        const name = String(event);
        if (!WATCHED.has(name)) return;
        if (name === 'relay.updated') this.relay = data as RelayState;
        if (name === 'run.upserted' && !['failed', 'interrupted'].includes((data as { status?: string } | undefined)?.status ?? '')) return;
        this.later();
      }),
      (this.deps.ring ?? problemRing).listen((problem) => { if (problem.message !== FAIL_WARN) this.later(); }),
      openFileProblems.listen(() => this.later()), // a broken open file's line comes and goes with it
    ];
    this.later(); // the first write waits for the services that are built after this map
  }

  stop(): void {
    for (const off of this.off) off();
    this.off = [];
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** The facts now – the one source of the page and of the prompt line. */
  facts(disk?: (dir: string) => number | undefined): StatusFacts {
    const sources = this.deps.sources ?? {};
    return statusFacts(this.deps.services(), { ...sources, relay: sources.relay ?? (() => this.relay), problems: sources.problems ?? (() => (this.deps.ring ?? problemRing).list()), ...(disk ? { disk } : {}) });
  }

  /** The page's text now. */
  text(): string { return statusText(this.facts()); }

  /** "System: …" for "## My environment now" (context/environment.ts); '' when nothing could be read. */
  line(disk?: (dir: string) => number | undefined): string {
    return systemLine(this.facts(disk), this.file);
  }

  /** The page now (written when missing or out of date); never throws. */
  write(): boolean {
    try { return writeMap(this.file, this.text(), this.deps.writes); } catch (error) {
      this.deps.log.warn(FAIL_WARN, { error: String(error) });
      return false;
    }
  }

  private later(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; this.write(); }, STATUS_GATHER_MS);
    this.timer.unref?.();
  }
}
