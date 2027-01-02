// RPC handlers: the store of plugins other people made (runtime/plugins/store/service.ts).
// Who may call: looking is open to people and agents. Installing and updating is the person's, and in Trust AI mode also this
// company's own agents'; the refusal for everyone else stands in the call itself, because it hands over the link. A dashboard
// and a plugin's own session reach none of these four (security/page-calls.ts, plugin-calls.ts, and here once more).
// Stars and switching on again go the same way. Installing on other devices too (`on`) follows the
// rules of plugin-devices.ts on top.
// Owns: param checks, these rules, and what an agent gets to read. Never: what an install does.

import '../../../shared/api/methods-plugin-store.ts';
import '../../contracts/plugins.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { OWN_BAR } from '../../../shared/model/plugins.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { isStoreId } from '../../plugins/store/list.ts';
import type { PluginStore, StoreCaller } from '../../plugins/store/service.ts';
import { onlyPerson, plainFor, plainLook } from '../../plugins/store/words.ts';
import { isPersonClick, isPersonScope, trustsCaller } from '../../security/rpc-guard.ts';
import { bad, input, optBool, optNum, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { deskOf, mustOrder, ON_SCHEMA, readOn } from './plugin-devices.ts';

const ID = { type: 'string', maxLength: 200, description: "The plugin's id in the store, '<owner>.<name>'." } as const;
const MAX_QUERY = 200;

function store(services: RuntimeServices): PluginStore {
  if (!services.pluginStore) throw new WorkforceError('internal', 'This version of Autark has no plugin store.');
  return services.pluginStore;
}

function idOf(params: unknown): string {
  const id = text(input(params), 'id', { max: 200 });
  if (!isStoreId(id)) throw new WorkforceError('not_found', 'The store has no plugin with this name.');
  return id;
}

/** Who installs; throws for whoever may not. */
function callerOf(ctx: HandlerContext, id: string): StoreCaller {
  const { scope } = ctx;
  if (scope && isPersonScope(scope)) return { person: true, click: isPersonClick(scope) };
  if (scope?.kind !== 'owner' || scope.guest || scope.page || scope.plugin !== undefined) throw new WorkforceError('forbidden', "Only the person and this company's own agents install a plugin from the store.");
  if (!trustsCaller(ctx)) throw new WorkforceError('forbidden', onlyPerson(id));
  return { person: false, key: scope.agentId ? `agent ${scope.agentId}` : 'session', by: scope.agentId ?? 'session' };
}

/** The device this person installs on, as the settings here name its bar; an agent sits at none. */
const deviceOf = ({ scope }: HandlerContext): string | undefined => (scope?.kind === 'device' ? scope.deviceId : scope && isPersonScope(scope) ? OWN_BAR : undefined);

function mustClick(ctx: HandlerContext, what: string): void {
  if (!ctx.scope || (!isPersonClick(ctx.scope) && !trustsCaller(ctx))) throw new WorkforceError('forbidden', `Only the person ${what}, in Autark's window or on their phone.`);
}

export function register(table: HandlerTable): void {
  table.add('plugins.find', { agent: 'open', secure: true, params: {
    type: 'object', description: 'The store of plugins other people made: the best matches first, or without a query the newest. At most 50.',
    properties: { query: { type: ['string', 'null'], maxLength: MAX_QUERY } }, additionalProperties: false,
  } }, async (params, ctx) => {
    const { query } = input(params ?? {});
    if (query !== undefined && query !== null && (typeof query !== 'string' || query.length > MAX_QUERY)) bad('query', `text of at most ${MAX_QUERY} characters`);
    const found = await store(ctx.services).find(typeof query === 'string' ? query : '');
    return ctx.scope && isPersonScope(ctx.scope) ? found : { ...found, plugins: found.plugins.map(plainFor) };
  });

  table.add('plugins.install', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Installs a plugin from the store or updates the installed one, in two steps: the first call only says what its files can access, the same call again installs exactly those. Without `on` it is for this device.',
    properties: {
      id: ID,
      shown: { type: ['string', 'null'], maxLength: 64, description: "The person's window only: `shown` of the first answer." },
      agreed: { type: ['boolean', 'null'], description: "The person's window only: they ticked what the first answer asked for." },
      on: ON_SCHEMA,
    },
    required: ['id'], additionalProperties: false,
  } }, async (params, ctx) => {
    const id = idOf(params);
    const caller = callerOf(ctx, id);
    const o = input(params);
    const shown = o.shown === undefined || o.shown === null ? undefined : text(o, 'shown', { max: 64 });
    const on = readOn(o);
    if (on !== undefined) mustOrder(ctx);
    const said = caller.person ? { shown, agreed: optBool(o, 'agreed') === true } : {};
    const { pluginOrders } = ctx.services;
    const answer = on === undefined && !pluginOrders ? await store(ctx.services).install(id, caller, said)
      : await deskOf(ctx.services).install(id, caller, said, { on, from: deviceOf(ctx) });
    return answer.step === 'look' && !caller.person ? plainLook(answer) : answer;
  });

  table.add('plugins.rate', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: "The person's stars for a plugin that is installed from the store.",
    properties: { id: ID, stars: { type: 'integer', minimum: 1, maximum: 5 } }, required: ['id', 'stars'], additionalProperties: false,
  } }, async (params, ctx) => {
    mustClick(ctx, 'gives stars');
    const id = idOf(params);
    const stars = optNum(input(params), 'stars', { min: 1, max: 5 });
    if (stars === undefined || !Number.isInteger(stars)) bad('stars', 'a whole number from 1 to 5');
    await store(ctx.services).rate(id, stars!);
    return { ok: true };
  });

  table.add('plugins.again', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'Switches on again what the store took out.', properties: { id: ID }, required: ['id'], additionalProperties: false,
  } }, async (params, ctx) => {
    mustClick(ctx, 'switches this on again');
    await store(ctx.services).again(idOf(params));
    return { ok: true };
  });
}
