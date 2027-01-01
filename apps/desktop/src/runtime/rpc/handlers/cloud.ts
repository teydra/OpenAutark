// RPC handlers of the cloud machines' rows (Settings › Devices, 2.1.107). Starting, renaming and removing one is the person's
// own step in Secure mode: it runs on their Claude plan, and Claude Code asks them whether it may trust and upload the machine's small folder
// – in a window on this PC, so a phone starts none. Once it stands, agents start further ones (cloud.run, 6.1.12).
// Owns: param checks and scope rules. Never: the machines' behaviour (runtime/cloud/machines.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import '../../../shared/api/methods-cloud.ts';
import type { CloudMachineView } from '../../../shared/model/cloud-machine.ts';
import '../../contracts/cloud.ts';
import type { CloudService } from '../../contracts/cloud.ts';
import { actorOf } from '../actor.ts';
import { id, input, optId, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

const ID = { type: 'string', maxLength: 128 };

function cloudOf(ctx: HandlerContext): CloudService {
  if (!ctx.services.cloud) throw new WorkforceError('unavailable', 'Cloud machines are not available here.');
  return ctx.services.cloud;
}

function views(ctx: HandlerContext, cloud: CloudService) {
  const { others } = actorOf(ctx);
  // Work still occupies the machine even when the caller may not see who or what it is for.
  const open = cloud.jobs.open();
  const hidden = new Set(open.filter((job) => others(job.conversationId)).map((job) => job.id));
  const all = cloud.jobs.line.views(open);
  return hidden.size ? all.map((view) => ({ ...view, jobs: view.jobs.filter((job) => !hidden.has(job.id)) })) : all;
}

function viewOf(ctx: HandlerContext, cloud: CloudService, machine: string): CloudMachineView {
  const view = views(ctx, cloud).find((one) => one.id === machine);
  if (!view) throw new WorkforceError('not_found', 'This cloud machine is not here any more.');
  return view;
}

export function register(table: HandlerTable): void {
  table.add('cloud.list', { agent: 'open', secure: true, params: {
    type: 'object', description: "This PC's cloud machines with their state and open jobs.", properties: {}, additionalProperties: false,
  } }, (_params, ctx) => { const cloud = cloudOf(ctx); return views(ctx, cloud); });

  table.add('cloud.start', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: "Starts this PC's first cloud machine, or a failed one anew (id, else the first): Claude Code opens in a window here and asks the person its questions.", properties: { id: ID }, additionalProperties: false,
  } }, (params, ctx) => {
    if (ctx.scope.kind === 'device') throw new WorkforceError('forbidden', 'Start it in Autark on the PC: Claude Code asks its questions in a window there.');
    const cloud = cloudOf(ctx);
    return viewOf(ctx, cloud, cloud.machines.start(optId(input(params), 'id')).id);
  });

  table.add('cloud.check', { agent: 'open', secure: true, params: {
    type: 'object', description: 'Looks at the machine once now; the state it finds stands. Costs no model call and wakes nothing.', properties: { id: ID }, required: ['id'], additionalProperties: false,
  } }, async (params, ctx) => {
    const cloud = cloudOf(ctx);
    return viewOf(ctx, cloud, (await cloud.machines.check(id(input(params)))).id);
  });

  table.add('cloud.rename', { agent: 'person-secure', secure: true, params: {
    type: 'object', properties: { id: ID, name: { type: 'string', maxLength: 60 } }, required: ['id', 'name'], additionalProperties: false,
  } }, (params, ctx) => {
    const cloud = cloudOf(ctx);
    const o = input(params);
    return viewOf(ctx, cloud, cloud.machines.rename(id(o), text(o, 'name', { max: 60 }).trim()).id);
  });

  table.add('cloud.remove', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: "Forgets the machine here; its open jobs fail. The session stays in the person's Claude account.", properties: { id: ID }, required: ['id'], additionalProperties: false,
  } }, (params, ctx) => {
    const cloud = cloudOf(ctx);
    cloud.machines.remove(id(input(params))); // its open jobs end with it (compose/cloud.ts)
    return { ok: true as const };
  });
}
