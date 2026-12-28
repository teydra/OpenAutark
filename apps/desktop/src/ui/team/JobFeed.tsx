// The person's view of jobs that keep running when their agent's turn ends. The shell follows state changes;
// only an open row reads its output, only a tap reads a machine's history. Neither read starts a cloud machine.
// Owns: the job feed for WhoWorks and the way from one job to its result and back. Never: decides who may read one.

import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { JobDetail, JobRef, RecentJob } from '../../shared/api/methods-work.ts';
import { agentJobs, jobDoor, type AgentJob } from '../lib/agent-jobs.ts';
import { logTime } from '../lib/format.ts';
import { navigate } from '../lib/router.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { agentName, isMobile } from '../lib/store.ts';
import { Icon, Spinner } from '../lib/ui.tsx';
import { useLoad } from '../lib/use-load.ts';
import { closeWhoWorks, openWhoWorks } from './WhoWorks.tsx';

const ref = ({ id, agentId, startedAt, kind }: JobRef): JobRef => ({ id, agentId, startedAt, kind });
const target = signal<string | undefined>(undefined);

export function JobFeed() {
  const who = session.value;
  useLoad(() => {
    if (!who || !can('jobs.list')) return;
    let live = true;
    let busy = false;
    let again = false;
    const refresh = () => {
      if (!live || session.peek() !== who) return;
      if (busy) { again = true; return; }
      busy = true;
      void rpc.call('jobs.list').then((jobs) => {
        if (live && session.peek() === who) agentJobs.value = jobs;
      }, () => { /* on reconnect the session and its rows load together */ }).finally(() => {
        busy = false;
        if (again) { again = false; refresh(); }
      });
    };
    const stop = async (job: AgentJob) => {
      try { return await rpc.call('jobs.stop', ref(job)); } finally { refresh(); }
    };
    jobDoor.value = {
      ...(can('jobs.stop') ? { stop } : {}),
      ...(can('jobs.detail') ? { detail: (job: AgentJob) => <Output key={job.state} job={job} machine={job.machineId} /> } : {}),
    };
    const off = rpc.on('jobs.changed', refresh);
    const cloud = rpc.on('cloud.changed', refresh);
    const removed = rpc.on('conversation.removed', refresh);
    refresh();
    return () => {
      live = false;
      off();
      cloud();
      removed();
      jobDoor.value = {};
      agentJobs.value = [];
      target.value = undefined;
    };
  }, [who]);
  return null;
}

function goTo(machine: string) {
  if (isMobile.peek()) closeWhoWorks();
  target.value = machine;
  navigate({ view: 'settings', section: 'devices' });
}

function Output({ job, machine, result }: { job: JobRef; machine?: string; result?: boolean }) {
  const body = useRef<HTMLDivElement>(null);
  const [detail, show] = useState<JobDetail>();
  const [error, fail] = useState('');
  const [read, refresh] = useState(0);
  useLoad(() => {
    let live = true;
    fail('');
    void rpc.call('jobs.detail', ref(job)).then(
      (value) => { if (live) show(value); },
      (reason: unknown) => { if (live) fail(errorText(reason)); },
    );
    return () => { live = false; };
  }, [job.id, job.startedAt, machine, read]);
  useEffect(() => {
    if (result && (detail || error)) body.current?.scrollIntoView({ block: 'nearest' });
  }, [result, detail, error]);
  return (
    <div class="job-detail" ref={body}>
      {error || detail?.note || (!detail ? <Spinner inline /> : !detail.output ? 'No output yet.' : '')}
      {!error && detail?.output && <pre dir="auto">{detail.output}</pre>}
      {job.kind === 'command' && <button type="button" class="link" onClick={() => refresh(read + 1)}>Refresh output</button>}
      {machine && can('jobs.recent') && can('cloud.list') && (
        <button type="button" class="link" onClick={() => goTo(machine)}>Recent jobs{detail?.machineName ? ' on ' + detail.machineName : ''}</button>
      )}
    </div>
  );
}

const state = { done: 'Done', failed: 'Failed', stopped: 'Stopped' };

function History({ machine }: { machine: string }) {
  const [jobs, show] = useState<RecentJob[]>();
  const [error, fail] = useState('');
  const [open, select] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const loaded = jobs !== undefined || !!error;
  // Only after the first answer does the page have room to scroll to the results.
  useEffect(() => {
    if (loaded) list.current?.scrollIntoView({ block: 'nearest' });
  }, [loaded]);
  useLoad(() => {
    let last = 0;
    const load = () => {
      const current = ++last;
      void rpc.call('jobs.recent', { machineId: machine }).then(
        (list) => { if (current === last) { show(list); fail(''); } },
        (reason: unknown) => { if (current === last) fail(errorText(reason)); },
      );
    };
    const off = rpc.on('cloud.changed', load);
    const removed = rpc.on('conversation.removed', load);
    load();
    return () => { last++; off(); removed(); };
  }, [machine]);
  if (error || !jobs?.length) return <div class="job-detail" ref={list}>{error || (jobs ? 'No recent results here.' : <Spinner inline />)}</div>;
  return <div ref={list}>{jobs.map((job) => (
    <div key={job.id}>
      <button type="button" class="job-result" aria-expanded={job.id === open} onClick={() => select(open === job.id ? undefined : job.id)}>
        {job.label}
        <span>{state[job.state]} · {agentName(job.agentId)} · {job.estimated ? 'Added ' : ''}{logTime(job.endedAt)}</span>
      </button>
      {job.id === open && <Output job={job} result />}
    </div>
  ))}</div>;
}

export function MachineJobs({ machine }: { machine: string }) {
  const [open, toggle] = useState(false);
  const recent = useRef<HTMLButtonElement>(null);
  const requested = target.value === machine;
  useEffect(() => {
    if (!requested) return;
    toggle(true);
    target.value = undefined;
    recent.current?.focus({ preventScroll: true });
    recent.current?.scrollIntoView({ block: 'center' });
  }, [requested]);
  if (!can('jobs.list') || !can('jobs.recent') || !can('jobs.detail')) return null;
  const count = agentJobs.value.filter((job) => job.machineId === machine).length;
  return (
    <div class="machine-jobs">
      {!!count && <button type="button" class="link" onClick={openWhoWorks}>{count} active {count === 1 ? 'job' : 'jobs'}</button>}
      <button type="button" class="link" ref={recent} aria-expanded={open} onClick={() => toggle(!open)}>
        Recent jobs <Icon name={open ? 'caret-up' : 'caret-down'} size={14} />
      </button>
      {open && <History machine={machine} />}
    </div>
  );
}
