// The person's view of cloud jobs, including those still in the shared line after a turn.
// Owns: checks of the local projection and the exact stop request. Never: a real machine, secret or wake.

import assert from 'node:assert/strict';
import test from 'node:test';
import { cloudDetail, cloudJobs, recentCloudJobs, stopCloudJob } from '../../../src/runtime/cloud/person-jobs.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { OPEN_JOB, type CloudJob } from '../../../src/shared/model/cloud-machine.ts';
import { jobRow, machineRow, T0 } from './fake.ts';

function local(...rows: CloudJob[]) {
  const stops: string[][] = [];
  const get = (id: string) => rows.find((job) => job.id === id);
  const jobs = {
    get, list: () => rows, open: () => rows.filter((job) => OPEN_JOB.has(job.state)),
    line: { place: (job: CloudJob) => job.id === 'shared' ? undefined : 'cm_one' },
    stop(id: string, why: string) { stops.push([id, why]); return get(id); },
  };
  const services = {
    cloud: { jobs, machines: { get: (id: string) => id === 'cm_one' ? machineRow() : undefined } },
    secrets: { redact: (text: string) => text.replaceAll('masked-value', '***') },
  } as unknown as RuntimeServices;
  return { services, stops };
}

test('open jobs follow the line, not a queued placeholder; rows expose neither scripts nor output', () => {
  const { services } = local(
    jobRow('shared', { name: 'Build\nmasked-value', tail: 'not in list' }),
    jobRow('pinned', { after: 'earlier' }), jobRow('working', { state: 'running' }),
    jobRow('ending', { state: 'sent', stopping: true }), jobRow('old', { state: 'done' }),
  );
  const rows = cloudJobs(services);
  assert.deepEqual(rows[0], { kind: 'cloud', id: 'shared', label: 'Build ***', agentId: 'ag_one', startedAt: T0, state: 'queued' });
  assert.deepEqual(rows.map((job) => job.state), ['queued', 'queued', 'running', 'stopping']);
  assert.equal(rows[1].machineId, 'cm_one');
  assert.equal(cloudDetail(services, rows[0])?.machineName, undefined);
  assert.equal(cloudDetail(services, rows[1])?.machineName, 'Cloud machine');
  assert.match(cloudDetail(services, rows[2])!.note!, /after the job ends/);
});

test('one stop with the reason for the part; stale rows cannot read or stop another job', () => {
  const { services, stops } = local(jobRow('first', { splitId: 'part' }), jobRow('second', { state: 'running', stopping: true }));
  const [first, second] = cloudJobs(services);
  for (const change of [{ id: 'gone' }, { agentId: 'other' }, { startedAt: T0 + 1 }, { kind: 'command' as const }]) {
    const stale = { ...first, ...change };
    assert.equal(cloudDetail(services, stale), undefined);
    assert.equal(stopCloudJob(services, stale), false);
  }
  assert.ok(stopCloudJob(services, second));
  assert.ok(stopCloudJob(services, first));
  assert.deepEqual(stops, [['first', 'The person stopped this job']]);
});

test('recent jobs: latest five ends on this machine, including the oldest start; legacy rows use given time', () => {
  const { services } = local(
    ...Array.from({ length: 6 }, (_, i) => jobRow(String(i), { state: 'done', at: T0 + i, endedAt: T0 + 50 - i })),
    jobRow('other', { machine: 'cm_two', state: 'done', endedAt: T0 + 99 }),
    jobRow('pending', { at: T0 + 100 }),
    jobRow('legacy', { state: 'stopped', at: T0 + 60 }),
  );
  const rows = recentCloudJobs(services, 'cm_one');
  assert.deepEqual(rows.map((job) => job.id), ['legacy', '0', '1', '2', '3']);
  assert.deepEqual(rows[0], { kind: 'cloud', id: 'legacy', agentId: 'ag_one', label: 'legacy', state: 'stopped', startedAt: T0 + 60, endedAt: T0 + 60, estimated: true });
  assert.equal(rows[1].endedAt, T0 + 50);
});

test('a hidden chat contributes no live row, result, detail or stop', () => {
  const { services, stops } = local(
    jobRow('live', { conversationId: 'hidden' }),
    jobRow('over', { conversationId: 'hidden', state: 'done' }),
    jobRow('shared', { state: 'done' }),
  );
  const hidden = (chat?: string) => chat === 'hidden';
  const [job] = cloudJobs(services);
  assert.deepEqual(cloudJobs(services, hidden), []);
  assert.deepEqual(recentCloudJobs(services, 'cm_one', hidden).map((j) => j.id), ['shared']);
  assert.equal(cloudDetail(services, job, hidden), undefined);
  assert.equal(cloudDetail(services, { ...job, id: 'over' }, hidden), undefined);
  assert.equal(stopCloudJob(services, job, hidden), false);
  assert.deepEqual(stops, []);
});

test('failure without output explains why; cached output is masked without a call to the machine', () => {
  const { services, stops } = local(
    jobRow('error', { state: 'failed', why: 'exit', exit: 17, at: T0 + 1 }),
    jobRow('done', { state: 'done', tail: '\u001b[31mred\u001b[0m\u200b masked-value' }),
  );
  const [failed, done] = recentCloudJobs(services, 'cm_one');
  assert.match(cloudDetail(services, failed)!.note!, /exit code 17/);
  assert.equal(stopCloudJob(services, failed), false);
  assert.deepEqual(stops, []);
  assert.deepEqual(cloudDetail(services, done), { machineName: 'Cloud machine', ended: true, output: 'red ***' });
});
