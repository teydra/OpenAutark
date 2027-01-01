// RPC handlers: plugins on other devices than this one (runtime/plugins/orders/desk.ts).
// Who may call: the list is open to people and agents. Ordering, taking an order back and setting a bar is the person's, and in
// Trust AI mode also this company's own agents', for the person's own devices; what reaches other people's PCs is a CEO's own
// click, which the desk checks. The yes to what somebody ordered for this PC is the person's too, in Trust AI mode also their agents'.
// A dashboard and a plugin's own session reach none of these (security/page-calls.ts, plugin-calls.ts, and here once more).
// Owns: param checks and these rules. Never: whom an order means, or what a PC does with one.

import '../../../shared/api/methods-plugin-devices.ts';
import '../../contracts/plugins.ts';
import type { PluginTargets } from '../../../shared/api/methods-plugin-devices.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { OrderDesk } from '../../plugins/orders/desk.ts';
import { isStoreId } from '../../plugins/store/list.ts';
import { inTrustMode, isPersonClick, isPersonScope, trustsCaller } from '../../security/rpc-guard.ts';
import { bad, input, oneOf, optBool, optStrings, text, type Obj } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

/** As many devices as one order can name (orders/order.ts). */
const MAX_DEVICES = 100;
const MAX_KEY = 100;
const MAX_NAMES = 200;

/** The `on` of plugins.install and plugins.order, for the methods list. */
export const ON_SCHEMA = {
  type: ['string', 'array'], items: { type: 'string', maxLength: MAX_KEY }, maxItems: MAX_DEVICES,
  description: "Where: 'mine' for all devices of this person, 'company' for every PC of the company (only a CEO's own click), or a list of device keys from plugins.devices.",
} as const;

export function deskOf(services: RuntimeServices): OrderDesk {
  if (!services.pluginOrders) throw new WorkforceError('internal', 'This version of Autark cannot set plugins on other devices.');
  return services.pluginOrders;
}

/** `on` as it was sent; undefined when it was not. */
export function readOn(o: Obj): PluginTargets | undefined {
  const { on } = o;
  if (on === undefined || on === null) return undefined;
  if (on === 'mine' || on === 'company') return on;
  if (!Array.isArray(on) || !on.length) bad('on', "'mine', 'company' or a list of device keys");
  return optStrings(o, 'on', { maxItems: MAX_DEVICES, max: MAX_KEY });
}

/** Throws for whoever may not order: beside the phone's own screen an agent may be the one who taps, so there it is as for an agent. */
export function mustOrder(ctx: HandlerContext): { click: boolean } {
  const { scope } = ctx;
  if (scope && isPersonClick(scope)) return { click: true };
  if ((scope && isPersonScope(scope) && inTrustMode(ctx)) || (scope?.kind === 'owner' && !scope.page && trustsCaller(ctx))) return { click: false };
  throw new WorkforceError('forbidden', "Only the person sets plugins on their other devices, in Autark's window or on their phone; in Trust AI mode their agents may too.");
}

const names = (o: Obj, key: string): string[] => optStrings(o, key, { maxItems: MAX_NAMES, max: 255 }) ?? bad(key, 'a list of names');

export function register(table: HandlerTable): void {
  table.add('plugins.devices', { agent: 'open', secure: true, params: {
    type: 'object', description: "This person's devices (for a CEO every PC of the company too): which plugins stand there, what was ordered for them, and what waits for a yes at this PC.",
    properties: {}, additionalProperties: false,
  } }, async (_params, ctx) => {
    const { scope } = ctx;
    if (!scope || (!isPersonScope(scope) && (scope.kind !== 'owner' || scope.guest || scope.page || scope.plugin !== undefined))) throw new WorkforceError('forbidden', "Only the person and this company's own agents see its devices.");
    return deskOf(ctx.services).list(isPersonScope(scope));
  });

  table.add('plugins.order', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'Pauses, continues or removes a plugin from the store on other PCs too. A PC that is off does it when it is back.',
    properties: { id: { type: 'string', maxLength: 200, description: "The plugin's id in the store, '<owner>.<name>'." }, want: { type: 'string', enum: ['pause', 'resume', 'remove'] }, on: ON_SCHEMA },
    required: ['id', 'want', 'on'], additionalProperties: false,
  } }, async (params, ctx) => {
    const who = mustOrder(ctx);
    const o = input(params);
    const id = text(o, 'id', { max: 200 });
    if (!isStoreId(id)) throw new WorkforceError('not_found', 'The store has no plugin with this name.');
    await deskOf(ctx.services).order(id, oneOf(o, 'want', ['pause', 'resume', 'remove']), readOn(o) ?? bad('on', "'mine', 'company' or a list of device keys"), who);
    return { ok: true };
  });

  table.add('plugins.cancel', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'Takes back an order of this person: PCs that did not do it yet leave it. Where it was done, that stays.',
    properties: { key: { type: 'string', maxLength: 400, description: '`key` of one of the `orders` in plugins.devices.' } }, required: ['key'], additionalProperties: false,
  } }, async (params, ctx) => {
    const who = mustOrder(ctx);
    deskOf(ctx.services).cancel(text(input(params), 'key', { max: 400 }), who);
    return { ok: true };
  });

  table.add('plugins.bar', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: "The icon bar of one of this person's devices: which plugins do not show there, and the order of the others.",
    properties: {
      key: { type: 'string', maxLength: MAX_KEY, description: 'The device, by its `key` in plugins.devices.' },
      off: { type: 'array', items: { type: 'string', maxLength: 255 }, maxItems: MAX_NAMES }, order: { type: 'array', items: { type: 'string', maxLength: 255 }, maxItems: MAX_NAMES },
    },
    required: ['key', 'off', 'order'], additionalProperties: false,
  } }, async (params, ctx) => {
    mustOrder(ctx);
    const o = input(params);
    deskOf(ctx.services).bar(text(o, 'key', { max: MAX_KEY }), { off: names(o, 'off'), order: names(o, 'order') });
    return { ok: true };
  });

  table.add('plugins.answer', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: "The person's yes or no to what somebody ordered for this PC.",
    properties: {
      mark: { type: 'string', maxLength: 64, description: '`mark` of one of the `asks` in plugins.devices.' }, yes: { type: 'boolean' },
      agreed: { type: ['boolean', 'null'], description: 'They ticked what the plugin may do; needed when `ask` is true.' },
    },
    required: ['mark', 'yes'], additionalProperties: false,
  } }, async (params, ctx) => {
    if (!ctx.scope || (!isPersonClick(ctx.scope) && !trustsCaller(ctx))) throw new WorkforceError('forbidden', "Only the person at this PC answers this, in Autark's window or on their phone.");
    const o = input(params);
    deskOf(ctx.services).answer(text(o, 'mark', { max: 64 }), optBool(o, 'yes') ?? bad('yes', 'true or false'), optBool(o, 'agreed') === true);
    return { ok: true };
  });
}
