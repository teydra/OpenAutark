// The cloud rows in Who is working, and the last results on a machine. Reads only this company's local records.
// Owns: what reaches a person and which single job a stop means. Never: contacts a machine for output or takes a wake.

import type { AgentJob, JobDetail, JobRef, RecentJob } from '../../shared/api/methods-work.ts';
import { OPEN_JOB, type CloudJob } from '../../shared/model/cloud-machine.ts';
import { KEY_PATTERNS } from '../../shared/secrets/token-patterns.ts';
import { cleanText } from '../../shared/text/clean.ts';
import { jobWhyText } from '../../shared/text/cloud-text.ts';
import { stripInvisible } from '../../shared/text/external.ts';
import type { RuntimeServices } from '../contracts.ts';

// The tail was cleaned when saved. Names and failure reasons were not; mask again with today's secrets.
function visible(s: RuntimeServices, text: string): string {
  const plain = stripInvisible(cleanText(text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, ''))).text;
  return KEY_PATTERNS.reduce((out, { pattern, mark }) => out.replace(pattern, mark), s.secrets.redact(plain));
}

function row(s: RuntimeServices, job: CloudJob): JobRef & { label: string } {
  const label = visible(s, job.name).replace(/\s+/g, ' ').trim().slice(0, 100) || 'Cloud job';
  return { kind: 'cloud', id: job.id, agentId: job.agentId, startedAt: job.at, label };
}

export function cloudJobs(s: RuntimeServices, hidden?: (chat: string | undefined) => boolean): AgentJob[] {
  const jobs = s.cloud?.jobs;
  if (!jobs) return [];
  const open = jobs.open();
  return open.filter((job) => !hidden?.(job.conversationId)).map((job) => {
    // A queued job may still be shared by all machines, regardless of the id saved on it.
    const machine = jobs.line.place(job);
    return { ...row(s, job), state: job.stopping ? 'stopping' : job.state === 'queued' ? 'queued' : 'running', ...(machine ? { machineId: machine } : {}) };
  });
}

export function recentCloudJobs(s: RuntimeServices, machineId: string, hidden?: (chat: string | undefined) => boolean): RecentJob[] {
  const ended = (job: CloudJob) => job.endedAt ?? job.at;
  return (s.cloud?.jobs.list() ?? [])
    .filter((job): job is CloudJob & { state: RecentJob['state'] } =>
      job.machine === machineId && !OPEN_JOB.has(job.state) && !hidden?.(job.conversationId))
    .sort((a, b) => ended(b) - ended(a) || b.at - a.at)
    .slice(0, 5)
    .map((job) => ({
      ...row(s, job), state: job.state, endedAt: ended(job), ...(job.endedAt === undefined ? { estimated: true as const } : {}),
    }));
}

function matching(s: RuntimeServices, ref: JobRef, hidden?: (chat: string | undefined) => boolean): CloudJob | undefined {
  const job = ref.kind === 'cloud' ? s.cloud?.jobs.get(ref.id) : undefined;
  return job && job.agentId === ref.agentId && job.at === ref.startedAt && !hidden?.(job.conversationId) ? job : undefined;
}

export function cloudDetail(s: RuntimeServices, ref: JobRef, hidden?: (chat: string | undefined) => boolean): JobDetail | undefined {
  const job = matching(s, ref, hidden);
  if (!job || !s.cloud) return undefined;
  const { jobs, machines } = s.cloud;
  const ended = !OPEN_JOB.has(job.state);
  const machine = ended ? job.machine : jobs.line.place(job);
  const name = machine && machines.get(machine)?.name;
  const output = job.tail && visible(s, job.tail).slice(-4000);
  const notes: string[] = [];
  if (job.state === 'failed') notes.push('Failed: ' + visible(s, jobWhyText(job)).slice(0, 600));
  if (job.state === 'queued') notes.push('Waiting for a cloud machine.');
  if (!output) notes.push(ended ? 'No output was saved.' : 'Output is available only after the job ends.');
  return {
    ...(name ? { machineName: visible(s, name) } : {}),
    ...(ended ? { ended: true } : {}),
    ...(output ? { output } : {}),
    ...(notes.length ? { note: notes.join(' ') } : {}),
  };
}

export function stopCloudJob(s: RuntimeServices, ref: JobRef, hidden?: (chat: string | undefined) => boolean): boolean {
  const job = matching(s, ref, hidden);
  if (!job || !OPEN_JOB.has(job.state)) return false;
  return !!job.stopping || !!s.cloud?.jobs.stop(job.id, 'The person stopped this job');
}
