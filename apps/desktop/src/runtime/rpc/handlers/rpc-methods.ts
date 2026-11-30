// RPC handler: `rpc.methods` – what can be called, for programs and AIs: every name of the finished handler table with who may
// call it, its params and comment as the contract writes them (method-docs.generated.ts, written by each build, because a
// packaged app has no source). Like session.ts it reads the table at call time.
// Owns: that projection. Never: grants anything (the server checks every call) or lists a method the table does not have.

import '../../../shared/api/methods-rpc.ts';
import type { RpcMethodInfo, RpcMethodList } from '../../../shared/api/methods-rpc.ts';
import { METHOD_DOCS, TYPE_DOCS } from '../method-docs.generated.ts';
import { input, onlyKeys, optText } from '../params.ts';
import type { CallRule, HandlerTable } from '../table.ts';
import type { RpcNeed } from '../../security/rpc-needs.ts';

const namesIn = (text: string): string[] => [...new Set(text.match(/\b[A-Z]\w*\b/g) ?? [])].filter((name) => Object.hasOwn(TYPE_DOCS, name));

/** The method's statement as a program reads it: the agent rule, the transport rule and the other kinds of caller it is open to. */
function whoOf(rule: CallRule, need: RpcNeed | undefined): Pick<RpcMethodInfo, 'agent' | 'secure' | 'connector' | 'person'> {
  return {
    agent: need === undefined ? 'none' : typeof need === 'function' ? 'depends' : need, ...(rule.secure ? { secure: true as const } : {}),
    ...(rule.external ? { connector: true as const } : {}), ...(rule.person ? { person: rule.person } : {}),
  };
}

/** The named types `methods` use, the types those use included. */
function typesOf(methods: readonly RpcMethodInfo[]): Record<string, string> {
  const out: Record<string, string> = {};
  const queue = methods.flatMap((method) => namesIn(method.params));
  while (queue.length) {
    const name = queue.pop()!;
    if (out[name]) continue;
    out[name] = TYPE_DOCS[name];
    queue.push(...namesIn(out[name]));
  }
  return out;
}

export function methodList(table: HandlerTable, match?: string): RpcMethodList {
  const all = table.methods().flatMap((name): RpcMethodInfo[] => {
    const entry = table.get(name);
    if (!entry) return [];
    const doc = METHOD_DOCS[name];
    return [{ name, params: doc?.params ?? 'unknown', ...(doc?.note ? { note: doc.note } : {}), ...whoOf(entry.rule, table.needOf(name)) }];
  });
  const wanted = match?.trim().toLowerCase();
  if (!wanted) return { methods: all };
  const methods = all.filter((method) => method.name.toLowerCase().includes(wanted) || method.note?.toLowerCase().includes(wanted));
  return { methods, types: typesOf(methods) };
}

export function register(table: HandlerTable): void {
  table.add('rpc.methods', { agent: 'open' }, (params) => {
    const o = input(params);
    onlyKeys(o, ['match']);
    return methodList(table, optText(o, 'match', { max: 100 }));
  });
}
