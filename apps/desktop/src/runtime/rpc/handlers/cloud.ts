// RPC handlers of the cloud machines' rows (Settings › Devices, 2.1.107). Starting, renaming and removing one is the person's
// own step, and so is how many Autark may run (6.1.12): they run on their Claude plan, and Claude Code asks them whether it
// may trust and upload the machine's small folder – in a window on this PC, so a phone starts none and allows no more.
// Owns: param checks and scope rules. Never: the machines' behaviour (runtime/cloud/machines.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import '../../../shared/api/methods-cloud.ts';
import { MOST_MACHINES, type CloudMachineView } from '../../../shared/model/cloud-machine.ts';
import '../../contracts/cloud.ts';
import type { CloudService } from '../../contracts/cloud.ts';
import { id, input, num, optId, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

const ID = { type: 'string', maxLength: 128 };

function cloudOf(ctx: HandlerContext): CloudService {
  if (!ctx.services.cloud) throw new WorkforceError('unavailable', 'Cloud machines are not available here.');
  return ctx.services.cloud;
}

function viewOf(cloud: CloudService, machine: string): CloudMachineView {
  const view = cloud.jobs.line.views(cloud.jobs.open()).find((one) => one.id === machine);
  if (!view) throw new WorkforceError('not_found', 'This cloud machine is not here any more.');
  return view;
}

export function register(table: HandlerTable): void {
  table.add('cloud.list', { agent: 'open', secure: true, params: {
    type: 'object', description: "This PC's cloud machines with their state and open jobs.", properties: {}, additionalProperties: false,
  } }, (_params, ctx) => { const cloud = cloudOf(ctx); return cloud.jobs.line.views(cloud.jobs.open()); });

  table.add('cloud.line', { agent: 'open', secure: true, params: {
    type: 'object', description: 'How many cloud machines the person lets Autark run side by side, and how many jobs wait for a free one.', properties: {}, additionalProperties: false,
  } }, (_params, ctx) => { const cloud = cloudOf(ctx); return cloud.jobs.line.view(cloud.jobs.open()); });

  table.add('cloud.allow', { agent: 'person', secure: true, params: {
    type: 'object', description: "How many cloud machines Autark may run side by side on the person's Claude plan. Above 1 it starts a further one by itself when all are busy.", properties: { machines: { type: 'integer', minimum: 1, maximum: MOST_MACHINES } }, required: ['machines'], additionalProperties: false,
  } }, (params, ctx) => {
    if (ctx.scope.kind === 'device') throw new WorkforceError('forbidden', 'Change it in Autark on the PC: a further machine opens a window there.');
    const cloud = cloudOf(ctx);
    cloud.jobs.line.allow(num(input(params), 'machines', { min: 1, max: MOST_MACHINES }));
    ctx.services.bus.emit('cloud.changed', { id: cloud.machines.list()[0]?.id ?? '' });
    cloud.jobs.spread();
    return cloud.jobs.line.view(cloud.jobs.open());
  });

  table.add('cloud.start', { agent: 'person', secure: true, params: {
    type: 'object', description: "Starts this PC's first cloud machine, or a failed one anew (id, else the first): Claude Code opens in a window here and asks the person its questions.", properties: { id: ID }, additionalProperties: false,
  } }, (params, ctx) => {
    if (ctx.scope.kind === 'device') throw new WorkforceError('forbidden', 'Start it in Autark on the PC: Claude Code asks its questions in a window there.');
    const cloud = cloudOf(ctx);
    return viewOf(cloud, cloud.machines.start(optId(input(params), 'id')).id);
  });

  table.add('cloud.check', { agent: 'open', secure: true, params: {
    type: 'object', description: 'Looks at the machine once now; the state it finds stands. Costs no model call and wakes nothing.', properties: { id: ID }, required: ['id'], additionalProperties: false,
  } }, async (params, ctx) => {
    const cloud = cloudOf(ctx);
    return viewOf(cloud, (await cloud.machines.check(id(input(params)))).id);
  });

  table.add('cloud.rename', { agent: 'person', secure: true, params: {
    type: 'object', properties: { id: ID, name: { type: 'string', maxLength: 60 } }, required: ['id', 'name'], additionalProperties: false,
  } }, (params, ctx) => {
    const cloud = cloudOf(ctx);
    const o = input(params);
    return viewOf(cloud, cloud.machines.rename(id(o), text(o, 'name', { max: 60 }).trim()).id);
  });

  table.add('cloud.remove', { agent: 'person', secure: true, params: {
    type: 'object', description: "Forgets the machine here; its open jobs fail. The session stays in the person's Claude account.", properties: { id: ID }, required: ['id'], additionalProperties: false,
  } }, (params, ctx) => {
    const cloud = cloudOf(ctx);
    const machine = id(input(params));
    cloud.machines.remove(machine);
    cloud.jobs.drop(machine);
    return { ok: true as const };
  });
}
