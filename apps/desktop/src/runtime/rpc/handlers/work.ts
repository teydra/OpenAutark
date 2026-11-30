// RPC for the person's emergency stop of all agent work on this PC (agents/work-stop.ts).
// Tiers like the computer-use brake (X02): every paired device may see the state and press the brake
// ('todo'); lifting it needs full access ('manage'). Agents have no tool for either.
// Owns: these three registrations. Never: the latch's behaviour.

import '../../../shared/api/methods-work.ts'; // the work.* method shapes (module augmentation)
import { workStopOf } from '../../agents/work-stop.ts';
import { callerDeviceName } from '../device-name.ts';
import type { HandlerTable } from '../table.ts';

export function register(table: HandlerTable): void {
  table.add('work.state', { agent: 'open', params: { type: 'object', description: 'Whether the person stopped all agent work on this PC (any paired device sees it).', properties: {} } }, (_params, ctx) => workStopOf(ctx.services).current());
  table.add('work.stop', { agent: 'open', params: {
    type: 'object',
    description: 'The person\'s emergency stop: every running turn ends now (tasks pause), no new turn until work.resume.',
    properties: {},
  } }, (_params, ctx) => workStopOf(ctx.services).stop(callerDeviceName(ctx)));
  table.add('work.resume', { agent: 'setup', params: { type: 'object', description: 'The person\'s Resume after work.stop: what waited runs; tasks the stop paused stay paused.', properties: {} } }, (_params, ctx) => workStopOf(ctx.services).resume(callerDeviceName(ctx)));
}
