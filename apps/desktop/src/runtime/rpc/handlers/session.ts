// RPC handler: `session.info` – who this connection is (owner, device or a person of the organisation), whether its
// transport is secure, exactly which methods it may call and which it could call over a secure transport only (`insecure`:
// the interface says "Open the HTTPS address" there), computed from the handler table with the rule the server enforces
// (table.ts scopeDenial). The UI gates its controls with it instead of guessing from the platform or keeping a list of its
// own (Einfach-Runde 2). One handler for everyone (point 22): a person's session names them, and without the right to start
// chats it holds no chats.create, so their app offers no "+ Chat" that would be refused. `device` (2.1.163): the device asking,
// `deviceKind`: what its row says it is.
// Owns: that projection. Never: grants anything – the server still checks every call.

import type { MethodName, SessionInfo } from '../../../shared/api/methods.ts';
import type { ClientScope } from '../../../shared/api/protocol.ts';
import type { Person } from '../../../shared/model/people.ts';
import { PAGES_MAY } from '../../security/page-calls.ts';
import { pluginHas } from '../../security/plugin-calls.ts';
import { personOf } from '../actor.ts';
import { scopeDenial, secureScope } from '../table.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

/** The old capability list older interfaces check (shared/api/methods-devices.ts SessionInfo.capabilities). */
const OLD_CAPABILITIES: Readonly<Record<'owner' | 'device' | 'person', readonly string[]>> = {
  owner: ['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions'],
  device: ['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions'],
  person: ['todo', 'chat', 'tasks'],
};

/** The methods `scope` may call, and those it could call over a secure transport only; `also` narrows the allowed ones. */
function methodsFor(table: HandlerTable, scope: ClientScope, also: (method: string) => boolean = () => true): Pick<SessionInfo, 'allowedMethods' | 'insecure'> {
  const allowedMethods: string[] = [];
  const insecure: string[] = [];
  for (const method of table.methods()) {
    const entry = table.get(method);
    if (!entry) continue;
    const denial = scopeDenial(entry.rule, scope);
    if (denial === undefined && also(method)) allowedMethods.push(method);
    else if (denial === 'insecure') insecure.push(method);
  }
  return { allowedMethods: allowedMethods as MethodName[], insecure: insecure as MethodName[] };
}

/** The session as `scope` sees it on this table; `person`: the person of the organisation it belongs to (see the header). */
export function sessionInfo(table: HandlerTable, scope: ClientScope, person?: Person): SessionInfo {
  const listed = scope.kind !== 'owner' ? undefined // a page's and a plugin's own lists (security/page-calls.ts, plugin-calls.ts)
    : scope.page === true ? (method: string) => PAGES_MAY.has(method) : scope.plugin !== undefined ? pluginHas : undefined;
  const methods = methodsFor(table, scope, (method) => (!listed || listed(method)) && (!person || method !== 'chats.create' || person.scopes.startChats));
  const takes = {
    ...(methods.allowedMethods.includes('voice.transcribe') ? { voicedWindow: true as const } : {}),
    ...(methods.allowedMethods.includes('files.uploadChunk') ? { anySizeUpload: true as const } : {}),
  };
  const asking = { chatRefs: true as const, taskRefs: true as const, ...('deviceId' in scope && scope.deviceId ? { device: scope.deviceId } : {}) }; // so a phone finds itself in the devices list
  if (person) {
    return {
      ...asking, kind: 'person', secure: scope.kind === 'person' && scope.secure === true, capabilities: OLD_CAPABILITIES.person,
      ...methods, ...takes,
      person: { id: person.id, name: person.name, title: person.title, scopes: person.scopes, role: person.role === 'ceo' ? 'ceo' : 'member' },
    };
  }
  const kind = scope.kind === 'owner' ? 'owner' : 'device';
  return { ...asking, kind, secure: secureScope(scope), ...methods, ...takes, capabilities: OLD_CAPABILITIES[kind] };
}

/** What the asking phone or browser is, so that a plugin for PCs or for phones only shows where it belongs. */
function kindOfAsking({ scope, services }: HandlerContext): Pick<SessionInfo, 'deviceKind'> {
  if (!('deviceId' in scope) || !scope.deviceId) return {};
  const kind = services.devices?.list().find((device) => device.id === scope.deviceId)?.kind;
  return kind ? { deviceKind: kind } : {};
}

export function register(table: HandlerTable): void {
  table.add('session.info', { agent: 'open', person: 'member', params: {
    type: 'object', description: 'Who this connection is and which methods it may call (open to every authenticated client).', properties: {},
  } }, (_params, ctx) => ({ ...sessionInfo(table, ctx.scope, personOf(ctx)), ...kindOfAsking(ctx) }));
}
