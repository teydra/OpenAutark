// Composition of the cloud machines (2.1.107): the records and jobs (runtime/cloud) on RuntimeServices, with the Claude Code
// channel, their files and the wake of a job's agent. createCloud(s) picks up what was open when Autark last ended; with no
// open job nothing runs but the clearing of what earlier looks left on this PC (cloud/claude/left.ts). stopCloud(s) ends every wait – a job goes on on its machine and is asked for after the next start.
// Every change of a machine lets the line look again (cloud/line.ts), and with it which machine has no work (cloud/further.ts)
// and which one out of reach is asked again (cloud/look-again.ts).
// Owns: this wiring, which plan a new machine runs on, which homes may hold left copies and what of a job's output is kept. Never: behaviour.

import { readdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { jobWakeKey, OPEN_JOB, type CloudJob } from '../../shared/model/cloud-machine.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { switchedOff } from '../../shared/model/providers.ts';
import { SPLIT_TERMINAL } from '../../shared/model/splits.ts';
import { KEY_PATTERNS } from '../../shared/secrets/token-patterns.ts';
import { cleanText } from '../../shared/text/clean.ts';
import { jobHeldNote, jobNote, jobStoppedNote, planReserveText } from '../../shared/text/cloud-text.ts';
import { stripInvisible } from '../../shared/text/external.ts';
import { loginDir, storedHomes } from '../accounts/cli-homes.ts';
import type { ExecutableFinder } from '../accounts/executables.ts';
import { holdOf } from '../accounts/plan-hold.ts';
import { ALL_STOPPED, stopWords, workStopSignal } from '../agents/work-stop.ts';
import type { MachineChannel } from '../cloud/channel.ts';
import { ClaudeChannel } from '../cloud/claude/channel.ts';
import { clearLeftCopies, cloudCwd } from '../cloud/claude/left.ts';
import { CloudFiles } from '../cloud/files.ts';
import { FurtherMachines } from '../cloud/further.ts';
import { makeJobBundle } from '../cloud/job-bundle.ts';
import { CloudJobs } from '../cloud/jobs.ts';
import { LookAgain } from '../cloud/look-again.ts';
import { CloudMachines, type CloudClock } from '../cloud/machines.ts';
import { clockText, dateText, profileZone, stampText } from '../context/time.ts';
import type { RuntimeServices } from '../contracts.ts';
import '../contracts/cloud.ts';
import { REMOVED_REASON, removedHere } from '../devices/removed-here.ts';
import { gitOf } from '../git/exec.ts';
import { KvRepo } from '../store/kv.ts';
import { homeRoots, loginStores } from '../system/paths.ts';
import type { Supervisor } from '../system/supervisor.ts';
import { tellStopped } from '../tasks/stop-notices.ts';

const offs = new WeakMap<RuntimeServices, () => void>();
const COLOURS = /\u001b\[[0-9;?]*[A-Za-z]/g;

/** The Claude Code plan a new machine runs on: one that is signed in, first those with quota left, in the person's order;
 *  never one down to the share its owner keeps (29.12.2026, shared/model/plan-reserve.ts): with only such plans it says so. */
export function cloudAccount(s: Pick<RuntimeServices, 'accounts' | 'clock' | 'settings'>): string | undefined {
  const now = s.clock.now();
  const [first] = s.accounts.list()
    .filter((one) => one.provider === 'claude' && one.auth === 'cli' && one.enabled && ['ok', 'cooling', 'unknown'].includes(one.state))
    .map((one) => ({ one, hold: holdOf(one, now) }))
    .sort((a, b) => Number(Boolean(a.hold?.reserve)) - Number(Boolean(b.hold?.reserve)) || Number(Boolean(a.hold)) - Number(Boolean(b.hold)) || a.one.priority - b.one.priority);
  if (first?.hold?.reserve) throw new WorkforceError('unavailable', `${planReserveText(stampText(first.hold.until, profileZone(s), now))}.`);
  return first?.one.id;
}

/** Every Claude Code home on this PC: the plans', those that plans removed since left here, and the CLI's own, where a sign-in found
 *  on this PC runs. Other companies' plans lie in the same logins folders, an old one in its company's own folder (homeRoots). */
function claudeHomes({ accounts, paths, host }: Pick<RuntimeServices, 'accounts' | 'paths' | 'host'>): string[] {
  const companies = host.app?.companies;
  const others = companies ? [companies.first] : [];
  try { if (companies) others.push(...readdirSync(companies.dir).map((name) => path.join(companies.dir, name))); } catch { /* only the first company was ever here */ }
  return [
    ...[{ provider: 'claude' as const }, ...accounts.list().filter((one) => one.provider === 'claude')].flatMap((one) => loginDir(one) ?? []),
    ...[...loginStores(paths.accounts), ...homeRoots(paths), ...others.map((data) => path.join(data, 'accounts'))]
      .flatMap((root) => storedHomes(root, 'claude').map(({ home }) => home)),
  ];
}

/** What a job printed, as it may be kept and shown: no stored secret, no key by its shape, no colours or hidden characters. */
export function cleanOutput(text: string, redact: (text: string) => string): string {
  const masked = KEY_PATTERNS.reduce((out, { pattern, mark }) => out.replace(pattern, mark), redact(text.replace(COLOURS, '')));
  return stripInvisible(cleanText(masked)).text;
}

/** `channel`, `clock` and `idleMs` stand in for the machine and the time in tests. */
export function createCloud(s: RuntimeServices, { channel: given, clock: time, idleMs, ...deps }: { supervisor: Supervisor; finder: Pick<ExecutableFinder, 'find'>; channel?: MachineChannel; clock?: CloudClock; idleMs?: number }): void {
  const dir = path.join(s.paths.data, 'cloud');
  const kv = new KvRepo(s.db);
  const clock: CloudClock = time ?? { now: () => s.clock.now(), sleep: async (ms, signal) => { await sleep(ms, undefined, { ref: false, ...(signal ? { signal } : {}) }); } };
  let again: LookAgain | undefined;
  const changed = (id: string) => { s.bus.emit('cloud.changed', { id }); s.cloud?.further.look(); again?.plan(); };
  const files = new CloudFiles({ data: dir, workspace: s.paths.workspace });
  const channel = given ?? new ClaudeChannel({ ...deps, cwd: cloudCwd(s.paths.data), account: (id) => s.accounts.get(id) });
  const machines = new CloudMachines({
    kv, channel, clock, log: s.log, account: () => cloudAccount(s),
    off: (id) => { const plan = s.accounts.get(id); return plan !== undefined && switchedOff(plan); },
    changed: (id) => { // one that is gone, by the person's word or because its start was withdrawn, takes along the jobs that have no other place
      changed(id); if (!machines.get(id)) s.cloud?.jobs.drop(id);
      s.cloud?.jobs.poke(id); s.cloud?.jobs.spread();
    },
    bundle: async (key) => {
      const out = path.join(dir, 'repo');
      await makeJobBundle(gitOf(s), { out, runner: path.join(s.paths.resources, 'cloud', 'runner.mjs'), key });
      return out;
    },
  });
  // 'schedule': automatic, as a background command's wake – it counts against the task's brake
  const keyOf = (job: CloudJob) => jobWakeKey(job.id);
  /** Its end takes the place of the word that it stands still, also for a turn that took that word and is cut. */
  const wakeAgent = (job: CloudJob, note: string) => {
    s.wakes.outdateKey?.(job.agentId, keyOf(job), note);
    s.wakes.wake({ agentId: job.agentId, reason: 'schedule', ...(job.taskId ? { taskId: job.taskId } : job.conversationId ? { conversationId: job.conversationId } : {}), coalesceKey: keyOf(job), note });
  };
  const jobs = new CloudJobs({
    kv, channel, machines, files, clock, log: s.log, changed, whole: (act) => { s.db.tx(act); }, clean: (text) => cleanOutput(text, (value) => s.secrets.redact(value)),
    // The end of a part's job is that part's (splits/commands.ts); the agent's when no such part is known any more.
    wake: (job) => { if (!job.splitId || !s.splits?.commandEnded?.(job.splitId, job.id, jobNote(job))) wakeAgent(job, jobNote(job)); },
    held: (job, machine) => { const note = jobHeldNote(job, machine, `${dateText(clock.now(), profileZone(s))} ${clockText(clock.now(), profileZone(s))}`); if (!job.splitId || !s.splits?.commandHeld?.(job.splitId, job.id, note)) wakeAgent(job, note); },
    unheld: (job) => {
      s.wakes.outdateKey?.(job.agentId, keyOf(job));
      const now = s.cloud?.jobs.get(job.id); // a stop has a word of its own for the part (stopped)
      if (job.splitId && now && OPEN_JOB.has(now.state) && !now.stopping) s.splits?.commandResumed?.(job.splitId, job.id);
    },
    stopped: (job, why) => {
      const note = jobStoppedNote(job, why);
      if (!job.splitId || !s.splits?.commandEnded?.(job.splitId, job.id, note)) tellStopped(s, job, note);
    },
    comesBack: (job) => { const part = job.splitId ? s.splits?.get(job.splitId) : undefined; return !part || !SPLIT_TERMINAL.includes(part.split.status); },
  });
  const further = new FurtherMachines({ kv, machines, jobs, clock, time: (at) => stampText(at, profileZone(s), clock.now()), log: s.log, account: (id) => s.accounts.get(id), stopSignal: () => workStopSignal(s), ...(idleMs === undefined ? {} : { idleMs }) });
  s.cloud = { machines, jobs, further, files };
  again = new LookAgain({ machines, jobs, clock });
  const off = s.bus.on('account.upserted', (account) => machines.accountChanged(account));
  const left = given ? undefined : clearLeftCopies({ clock, data: s.paths.data, companies: s.host.app?.companies, homes: () => claudeHomes(s), log: s.log });
  offs.set(s, () => { off(); left?.(); again?.close(); further.close(); jobs.close(); machines.close(); });
  machines.recover();
  // From before the start: the person's "Stop all", or this PC's removal from the company, which Autark ended in the middle of. A job
  // it had not reached yet begins no more. When that fails, Autark starts all the same.
  try {
    if (workStopSignal(s)?.aborted) jobs.stopAll(ALL_STOPPED);
    else if (removedHere(s.db)) jobs.stopAll(stopWords(REMOVED_REASON));
  } catch (error) { s.log.warn('cloud jobs not stopped at the start', { error: String(error) }); }
  jobs.recover();
  further.look(); again.plan();
  s.splits?.settleCommands?.();
}

/** Shutdown: no wait and no listener stays. */
export function stopCloud(s: RuntimeServices): void {
  offs.get(s)?.();
  offs.delete(s);
}
