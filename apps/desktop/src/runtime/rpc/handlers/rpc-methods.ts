// RPC handler: `rpc.methods` – what can be called, for programs and AIs: every name of the finished handler table with its
// statement (rpc/table.ts: what an agent's wf needs, whether a phone needs a secure transport, the other kinds of caller
// it is open to, whether a page of <data>/pages or a plugin's code has it) and its params as the JSON Schema the table checks every call with (Einfach-Runde 2, point 21: described
// once – no build step scrapes the contract any more). Like session.ts it reads the table at call time.
// Owns: that projection. Never: grants anything (the server checks every call) or lists a method the table does not have.

import '../../../shared/api/methods-rpc.ts';
import type { RpcMethodInfo, RpcMethodList } from '../../../shared/api/methods-rpc.ts';
import type { ClientScope } from '../../../shared/api/protocol.ts';
import { scopeDenial, type CallRule, type HandlerTable } from '../table.ts';
import type { RpcNeed } from '../../security/rpc-needs.ts';
import { PAGES_MAY } from '../../security/page-calls.ts';
import { pluginHas } from '../../security/plugin-calls.ts';

/** A method that exists for people only: they call it with their own variant's params. */
const PERSON_ONLY = { type: 'object', description: 'For people of the organisation only (their own variant).' };

/** The method's statement as a program reads it: the agent rule, the transport rule and the other kinds of caller it is open to. */
function whoOf(rule: CallRule, need: RpcNeed | undefined): Pick<RpcMethodInfo, 'agent' | 'secure' | 'person'> {
  return {
    agent: need === undefined ? 'none' : typeof need === 'function' ? 'depends' : need, ...(rule.secure ? { secure: true as const } : {}),
    ...(rule.person ? { person: rule.person } : {}),
  };
}

export function methodList(table: HandlerTable, match?: string, scope?: ClientScope): RpcMethodList {
  const wanted = match?.trim().toLowerCase();
  const methods = table.methods().flatMap((name): RpcMethodInfo[] => {
    const entry = table.get(name);
    if (!entry || (scope && entry.rule.desktopOnly && scopeDenial(entry.rule, scope))) return [];
    const params = entry.params ?? PERSON_ONLY;
    if (wanted && !name.toLowerCase().includes(wanted) && !String(params.description ?? '').toLowerCase().includes(wanted)) return [];
    return [{ name, params, ...whoOf(entry.rule, table.needOf(name)), ...(PAGES_MAY.has(name) ? { page: true as const } : {}), ...(pluginHas(name) ? { plugin: true as const } : {}) }];
  });
  return { methods };
}

export function register(table: HandlerTable): void {
  table.add('rpc.methods', {
    agent: 'open',
    params: {
      type: 'object', description: 'Every method with its params. `match`: only names or descriptions holding this text.',
      properties: { match: { type: ['string', 'null'], maxLength: 100 } }, additionalProperties: false,
    },
  }, (params, ctx) => methodList(table, typeof params?.match === 'string' ? params.match : undefined, ctx.scope));
}
