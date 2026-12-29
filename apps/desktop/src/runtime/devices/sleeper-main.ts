// Sicher-Runde 19.11.2026: the wake helper's program (bundled as app/sleeper.mjs, started by main/sleeper.ts as
// `ELECTRON_RUN_AS_NODE=1 <Autark.exe> sleeper.mjs <data>/wake.json -- <the app's own start arguments>`, and since 0.3.19
// by the broker service the same way, as the person, whenever neither the app nor a helper runs – resources/broker/Waker.cs).
// It reads the helper's file, ends at once when the app is running already (run-state.json 'running' with a live pid,
// sleeper-life.ts) or another helper holds this data folder (sleeper.json), and otherwise runs the helper (sleeper.ts)
// until a wake starts the app, the app starts by itself (run-state.json turns 'running': a directory watch)
// or another helper takes its key over. 12.1.3 (23.12.2026): it also starts the app when its company is needed – AI work was
// still open or a due time came, also one that passed while the PC was off (work-state.json, next-due.json of an older version;
// the rule: shared/model/company-need.ts). It looks at its start and when work-state.json or run-state.json changes, and arms one
// timer. Every start is one in the background (--background): no window jumps up on a PC someone works on.
// Its few lines go to <data>/logs/sleeper.log (never a key); <data>/sleeper.json carries its pid while it runs.
// 21.12.2026: helpers that outlived "Remove company" made its folder again (logs\sleeper.log only) – it now ends quietly (0) once its
// company is gone (sleeper-life.ts companyGone: at the start, on a change of the wake file or the mark, before each connection and
// at each server ping), never starts the app then, and a log line makes logs/ only inside a data folder that exists.
// 12.1.8 (23.12.2026): when the meeting server's name lookup fails or hangs, it connects to the server's last address that worked
// (relay-address.json, relay-address.ts); only for a wss:// one, and not with a proxy from the environment.
// 12.1.3 (24.12.2026): a wake another PC sent by itself starts the app only while run-state.json says that the company rests, read at
// that wake (shared/model/company-rest.ts resting). Unlike the native helper (WakeHelper.cs) it holds no power request: this PC may fall asleep.
// 12.1.21 (24.12.2026): a company nobody could wake (no linked device or nowhere to be asked, wake-sign.ts wakeable) has a helper too, for
// what is open or due. It connects to nothing, and on a Mac or Linux it ends with nothing planned unless a conditional start was handed off:
// only a run of the app plans something, and
// that run's end starts the next helper. Until then such a company takes no memory. On Windows it stays, like the small native helper: the
// broker starts one whenever none runs, but later each time one ended soon (Waker.cs), and what is planned meanwhile would wait for that.
// Owns: the helper process – its file, its mark, its app start (the Node switch removed, so the app starts as the app) and its end.
// Never: loads the runtime, the database or a window, or starts the app for anything but a wake, open work or work that came due.

import { spawnDesktopApp } from '../../host/child-process.ts';
import { appStart } from '../../host/linux-screen.ts';
import { sessionStart, windowsSignedInAt } from '../../host/session-start.ts';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { REMOVED_FILE } from '../../shared/model/companies.ts';
import { needOf, type Need } from '../../shared/model/company-need.ts';
import { NEXT_DUE_FILE, RUN_STATE_FILE, SLEEPER_FILE, WORK_STATE_FILE, type NextDue, type RunState, type SleeperMark, type WorkState } from '../../shared/model/launch.ts';
import { RELAY_ADDRESS_FILE, RelayAddresses } from './relay-address.ts';
import { Sleeper } from './sleeper.ts';
import { resting } from '../../shared/model/company-rest.ts';
import { appRunning, companyGone, dueDelay, DUE_TICK_MS, launchOnce, otherHelper } from './sleeper-life.ts';
import { parseWakeFile, wakeable } from './wake-sign.ts';
import { proxied } from '../http/env-proxy.ts';
import { nodeWorld } from './lines.ts';
import { TAKEN_FILE } from './wake-judge.ts';
import { Finder } from '../../shared/link/find/finder.ts';
import relays from '../../shared/link/find/relays-v1.json' with { type: 'json' };

const [file = '', ...rest] = process.argv.slice(2);
const backgroundArgs = [...(rest[0] === '--' ? rest.slice(1) : rest), '--background']; // every start by the helper: no window
const restArgs = [...backgroundArgs, '--rest-only']; // Quit may replace rest before the app gets the single-instance lock
const dir = path.dirname(path.resolve(file || '.'));
const wakeName = path.basename(file);
const startedAt = Date.now();
const read = (target: string) => { try { return readFileSync(target, 'utf8'); } catch { return ''; } };
/** A file of <data>; one that is missing, broken or holds no object is no file. */
const json = <T>(name: string): Partial<T> | undefined => {
  try {
    const value: unknown = JSON.parse(read(path.join(dir, name)));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Partial<T> : undefined;
  } catch { return undefined; }
};
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException)?.code === 'EPERM'; } };
const runState = () => json<RunState>(RUN_STATE_FILE);
const running = () => appRunning(runState(), alive);
const gone = () => !file || companyGone({ folder: existsSync(dir), wake: existsSync(path.join(dir, wakeName)), removed: existsSync(path.join(dir, REMOVED_FILE)) });
const log = (line: string) => {
  try {
    if (gone()) return;
    const logs = path.join(dir, 'logs');
    // one level only (not recursive): a data folder moved to the recycle bin meanwhile is never made again
    try { mkdirSync(logs); } catch (error) { if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') return; }
    appendFileSync(path.join(logs, 'sleeper.log'), `${new Date().toISOString()} ${line}\n`);
  } catch { /* no log */ }
};
/** A file of <data> written whole: a reader sees the old one or the new one. */
const write = (name: string, text: string) => {
  const temp = path.join(dir, `${name}.${process.pid}.tmp`);
  try { writeFileSync(temp, text, 'utf8'); renameSync(temp, path.join(dir, name)); } catch (error) { rmSync(temp, { force: true }); throw error; }
};
const markFile = path.join(dir, SLEEPER_FILE);
const unmark = () => { if (json<SleeperMark>(SLEEPER_FILE)?.pid === process.pid) { try { rmSync(markFile, { force: true }); } catch { /* gone */ } } };

const wake = file ? parseWakeFile(read(file)) : undefined;
if (!wake || gone() || running() || otherHelper(json<SleeperMark>(SLEEPER_FILE), process.pid, alive)) process.exit(0);
try { write(SLEEPER_FILE, `${JSON.stringify({ pid: process.pid, at: startedAt } satisfies SleeperMark)}\n`); } catch { /* no mark: the broker may start a second helper, which the meeting server's key handover (4009) ends */ }

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE; // the app starts as the app
const spawn = (args: string[]) => {
  const child = spawnDesktopApp(...appStart(process.execPath, args), { detached: true, stdio: 'ignore', env });
  child.on('error', (error) => log(`app launch failed: ${error.name}`));
  child.unref();
};
const startOnce = launchOnce(() => running() || gone(), spawn);
// A conditional start can lose to Quit. Without a broker this helper is the only one left
// to take a later wake. Hold back repeats, but never a person's start or scheduled work.
let retryFilesAt = 0;
function startApp(restOnly: boolean): void {
  if (!restOnly) {
    needed = true;
    startOnce(backgroundArgs);
    return;
  }
  const now = Date.now();
  if (needed || now < retryFilesAt || running() || gone()) return;
  retryFilesAt = now + DUE_TICK_MS;
  lookIn(CHANGED_MS); // re-arm for the earlier of the next task and a retry
  spawn(restArgs);
}
const addresses = new RelayAddresses({
  read: () => read(path.join(dir, RELAY_ADDRESS_FILE)),
  write: (text) => { try { if (!gone()) write(RELAY_ADDRESS_FILE, text); } catch { /* not kept: the next connection tries again */ } },
  log,
});
let remote: string | undefined; // the open connection's address, when its name was looked up here
const sleeper = new Sleeper({
  file: wake!,
  socket: (url) => {
    const proxy = proxied(url, (line) => log(line)); // 2.1.87: a proxy from the environment – it looks the name up itself
    const kept = !proxy.agent && url.startsWith('wss:'); // a plain ws:// has no certificate that would refuse an address that is someone else's by now
    const ws = new WebSocket(url, { maxPayload: 70 * 1024, handshakeTimeout: 10_000, perMessageDeflate: false, ...(kept ? { lookup: addresses.lookup } : proxy) });
    remote = undefined;
    if (kept) ws.on('upgrade', (response) => { remote = response.socket.remoteAddress; });
    return ws;
  },
  // These timers keep the process alive: between two tries at the relays nothing else might
  find: (own) => new Finder({ ...nodeWorld({ warn: (line, fields) => log(`${line} ${JSON.stringify(fields ?? {})}`) }), timers: { set: setTimeout, clear: (one) => clearTimeout(one as ReturnType<typeof setTimeout>) } }, relays, own),
  taken: { read: () => read(path.join(dir, TAKEN_FILE)), write: (text) => write(TAKEN_FILE, text) },
  ready: () => addresses.worked(wake!.relay!, remote), // only a file with a meeting server connects
  startApp,
  exit: () => { log('ending'); unmark(); process.exit(0); },
  gone,
  rests: () => resting(runState()),
  log,
});

// When the company is needed (needOf): one look, one timer
const session = sessionStart(startedAt - os.uptime() * 1_000, process.platform === 'win32' ? windowsSignedInAt : () => undefined); // when this PC started or the person signed in
const CHANGED_MS = 200; // one change of a file comes as several events
const IDLE_MS = 20_000; // nothing planned and nobody to wait for: a state written late, or one that could not be read at the first look, still counts
let idle = false; // the look after that time
let armed: (Need & { what: string }) | undefined;
let planned = '';
let needed = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const iso = (at: number) => (Math.abs(at) <= 8.64e15 ? new Date(at).toISOString() : String(at));
const lookIn = (ms: number) => { clearTimeout(timer); timer = setTimeout(look, ms); };
function look(): void {
  if (needed) return;
  if (running() || gone()) { sleeper.end(); return; }
  const now = Date.now();
  // a start whose time has come is kept: without a run state the rule takes a time that just passed for an old one
  if (!armed || now < armed.at || armed.why === 'files') { // recheck rest even at the file slot: Quit cancels it
    const work = json<WorkState>(WORK_STATE_FILE);
    if (now < retryFilesAt && typeof work?.filesAt === 'number') work.filesAt = Math.max(work.filesAt, retryFilesAt);
    const nextDue = json<NextDue>(NEXT_DUE_FILE)?.at;
    const run = runState();
    const need = needOf({ work, nextDue, run, now, since: session(run?.at) });
    armed = need && { ...need, what: need.why === 'open' ? 'open work' : need.why === 'files' ? 'files' : `scheduled work of ${iso(Number(work ? work.next : nextDue))}` };
  }
  if (!armed) {
    // The Windows broker sees a live helper and leaves it alone. After a conditional handoff keep
    // watching on every platform too: a failed read need not be followed by a file change.
    if (process.platform === 'win32' || retryFilesAt > 0) { lookIn(DUE_TICK_MS); return; }
    if (wakeable(wake!)) return;
    if (idle) { sleeper.end(); return; }
    clearTimeout(timer);
    timer = setTimeout(() => { idle = true; look(); }, IDLE_MS); // a change of a file looks again instead
    return;
  }
  idle = false;
  if (now < armed.at) {
    const plan = `${armed.what} starts the app at ${iso(armed.at)}`;
    if (plan !== planned) log(plan);
    planned = plan;
    lookIn(dueDelay(armed.at, now));
    return;
  }
  log(`${armed.what}: starting the app`);
  startApp(armed.why === 'files');
  if (needed) setTimeout(() => sleeper.end(), 1_000);
}

try {
  watch(dir, (_event, name) => {
    if (name === RUN_STATE_FILE && running()) sleeper.end();
    else if (name === RUN_STATE_FILE || name === WORK_STATE_FILE) lookIn(CHANGED_MS);
    else if ((name === wakeName || name === REMOVED_FILE) && gone()) sleeper.end();
  }).on('error', () => { if (gone()) sleeper.end(); }); // the folder itself went (Windows: EPERM) – never an uncaught crash
} catch { /* no watch: the helper waits on; a wake while the app runs changes nothing (single instance, in the background) */ }
process.on('exit', unmark);
log(`started (pid ${process.pid})`);
look();
if (!needed) sleeper.start();
