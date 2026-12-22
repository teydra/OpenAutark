// Composition of the cloud machines (2.1.107): the records and jobs (runtime/cloud) on RuntimeServices, with the Claude Code
// channel, their files and the wake of a job's agent. createCloud(s) picks up what was open when Autark last ended; with no
// open job nothing runs. stopCloud(s) ends every wait – a job goes on on its machine and is asked for after the next start.
// Owns: this wiring, which plan a new machine runs on and what of a job's output is kept. Never: behaviour.

import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { KEY_PATTERNS } from '../../shared/secrets/token-patterns.ts';
import { cleanText } from '../../shared/text/clean.ts';
import { jobNote } from '../../shared/text/cloud-text.ts';
import { stripInvisible } from '../../shared/text/external.ts';
import type { ExecutableFinder } from '../accounts/executables.ts';
import { holdOf } from '../accounts/plan-hold.ts';
import { ClaudeChannel } from '../cloud/claude/channel.ts';
import { CloudFiles } from '../cloud/files.ts';
import { makeJobBundle } from '../cloud/job-bundle.ts';
import { CloudJobs } from '../cloud/jobs.ts';
import { CloudMachines, type CloudClock } from '../cloud/machines.ts';
import type { RuntimeServices } from '../contracts.ts';
import '../contracts/cloud.ts';
import { gitOf } from '../git/exec.ts';
import { KvRepo } from '../store/kv.ts';
import type { Supervisor } from '../system/supervisor.ts';

const offs = new WeakMap<RuntimeServices, () => void>();
const COLOURS = /\u001b\[[0-9;?]*[A-Za-z]/g;

/** The Claude Code plan a new machine runs on: one that is signed in, first those with quota left, in the person's order. */
export function cloudAccount(s: Pick<RuntimeServices, 'accounts' | 'clock'>): string | undefined {
  const now = s.clock.now();
  return s.accounts.list()
    .filter((one) => one.provider === 'claude' && one.auth === 'cli' && one.enabled && ['ok', 'cooling', 'unknown'].includes(one.state))
    .sort((a, b) => Number(Boolean(holdOf(a, now))) - Number(Boolean(holdOf(b, now))) || a.priority - b.priority)[0]?.id;
}

/** What a job printed, as it may be kept and shown: no stored secret, no key by its shape, no colours or hidden characters. */
export function cleanOutput(text: string, redact: (text: string) => string): string {
  const masked = KEY_PATTERNS.reduce((out, { pattern, mark }) => out.replace(pattern, mark), redact(text.replace(COLOURS, '')));
  return stripInvisible(cleanText(masked)).text;
}

export function createCloud(s: RuntimeServices, deps: { supervisor: Supervisor; finder: Pick<ExecutableFinder, 'find'> }): void {
  const dir = path.join(s.paths.data, 'cloud');
  const kv = new KvRepo(s.db);
  const clock: CloudClock = { now: () => s.clock.now(), sleep: async (ms, signal) => { await sleep(ms, undefined, { ref: false, ...(signal ? { signal } : {}) }); } };
  const changed = (id: string) => { s.bus.emit('cloud.changed', { id }); };
  const files = new CloudFiles({ data: dir, workspace: s.paths.workspace });
  const channel = new ClaudeChannel({ ...deps, cwd: path.join(dir, 'cwd'), account: (id) => s.accounts.get(id) });
  const machines = new CloudMachines({
    kv, channel, clock, log: s.log, account: () => cloudAccount(s),
    changed: (id) => { changed(id); s.cloud?.jobs.poke(id); },
    bundle: async (key) => {
      const out = path.join(dir, 'repo');
      await makeJobBundle(gitOf(s), { out, runner: path.join(s.paths.resources, 'cloud', 'runner.mjs'), key });
      return out;
    },
  });
  const jobs = new CloudJobs({
    kv, channel, machines, files, clock, log: s.log, changed, clean: (text) => cleanOutput(text, (value) => s.secrets.redact(value)),
    // 'schedule': automatic, as a background command's wake – it counts against the task's brake
    wake: (job) => { s.wakes.wake({ agentId: job.agentId, reason: 'schedule', ...(job.taskId ? { taskId: job.taskId } : job.conversationId ? { conversationId: job.conversationId } : {}), note: jobNote(job) }); },
  });
  s.cloud = { machines, jobs, files };
  const off = s.bus.on('account.upserted', (account) => machines.accountChanged(account));
  offs.set(s, () => { off(); jobs.close(); machines.close(); });
  machines.recover();
  jobs.recover();
}

/** Shutdown: no wait and no listener stays. */
export function stopCloud(s: RuntimeServices): void {
  offs.get(s)?.();
  offs.delete(s);
}
