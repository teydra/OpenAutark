// RPC for the person's emergency stop of all agent work on this PC (agents/work-stop.ts).
// Tiers like the computer-use brake (X02): every paired device may see the state and press the brake
// ('todo'); lifting it needs full access ('manage'). Agents have no tool for either.
// Owns: work.* and the person's single-job registrations. Never: the latch's or jobs' behaviour.

import type { JobRef } from '../../../shared/api/methods-work.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { cloudDetail, cloudJobs, recentCloudJobs, stopCloudJob } from '../../cloud/person-jobs.ts';
import { commandDetail, commandJobs, stopCommandJob } from '../../tools/builtin/background.ts';
import { id, input, num, oneOf } from '../params.ts';
import { workStopOf } from '../../agents/work-stop.ts';
import { actorOf } from '../actor.ts';
import { callerDeviceName } from '../device-name.ts';
import type { HandlerTable } from '../table.ts';

const person = { agent: 'person-secure', secure: true } as const;
const key = { type: 'string', maxLength: 128 };
const single = { ...person, params: {
  type: 'object', additionalProperties: false, required: ['kind', 'id', 'agentId', 'startedAt'],
  properties: { kind: { type: 'string', enum: ['command', 'cloud'] }, id: key, agentId: key, startedAt: { type: 'integer', minimum: 0 } },
} };

function jobRef(params: unknown): JobRef {
  const o = input(params);
  return { kind: oneOf(o, 'kind', ['command', 'cloud'] as const), id: id(o), agentId: id(o, 'agentId'), startedAt: num(o, 'startedAt', { min: 0 }) };
}

export function register(table: HandlerTable): void {
  // Unlike work.stop, these rows can include private details. No plain links or other members, agents only in Trust AI mode.
  table.add('jobs.list', { ...person, params: { type: 'object', properties: {}, additionalProperties: false } },
    (_, ctx) => {
      const { others } = actorOf(ctx);
      return [...commandJobs(ctx.services, others), ...cloudJobs(ctx.services, others)];
    });
  table.add('jobs.recent', { ...person, params: {
    type: 'object', required: ['machineId'], properties: { machineId: key }, additionalProperties: false,
  } }, (params, ctx) => recentCloudJobs(ctx.services, id(input(params), 'machineId'), actorOf(ctx).others));
  table.add('jobs.detail', single, async (params, ctx) => {
    const { services } = ctx;
    const { others } = actorOf(ctx);
    const ref = jobRef(params);
    const detail = ref.kind === 'command' ? await commandDetail(services, ref, others) : cloudDetail(services, ref, others);
    if (!detail) throw new WorkforceError('not_found', 'This job is no longer available.');
    return detail;
  });
  table.add('jobs.stop', single, (params, ctx) => {
    const { services } = ctx;
    const { others } = actorOf(ctx);
    const ref = jobRef(params);
    const stopped = ref.kind === 'command' ? stopCommandJob(services, ref, others) : stopCloudJob(services, ref, others);
    if (!stopped) throw new WorkforceError('not_found', 'This job is no longer running.');
    return { ok: true as const };
  });
  table.add('work.state', { agent: 'open', params: { type: 'object', description: 'Whether the person stopped all agent work on this PC (any paired device sees it).', properties: {} } }, (_params, ctx) => workStopOf(ctx.services).current());
  table.add('work.stop', { agent: 'open', params: {
    type: 'object',
    description: 'The person\'s emergency stop: every running turn ends now (tasks pause), no new turn until work.resume.',
    properties: {},
  } }, (_params, ctx) => workStopOf(ctx.services).stop(callerDeviceName(ctx)));
  table.add('work.resume', { agent: 'setup', params: { type: 'object', description: 'The person\'s Resume after work.stop: what waited runs; tasks the stop paused stay paused.', properties: {} } }, (_params, ctx) => workStopOf(ctx.services).resume(callerDeviceName(ctx)));
}
