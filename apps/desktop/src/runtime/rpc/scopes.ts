// Which pushed events a client may see. Method access is decided by the handler table
// (table.ts: each method's statement); this file decides the event side for subscriptions.
//   owner   – every topic. A plugin's own code (`plugin`) only what security/plugin-calls.ts lists, over events.subscribe
//             and over autark.on (plugins/host/events.ts) alike.
//   device  – a paired phone/browser of the owner (one tier, Einfach-Runde 2: the rules apply to everyone): over a
//             secure transport every topic and event the owner hears; over plain LAN http 'org', 'chats', 'chat:<id>',
//             'tasks' and 'runs:<agentId>' whole, and from 'providers' and 'system' only PLAIN_EVENTS (usage, models,
//             update state, theme, notify, knowledge, modes, an agent's SYSTEM.md, that a security text changed (its mode only), the stops of computer use and agent work,
//             the PC's side pane and its positions, settings.updated, the chat's receipts' sync.seen, that the unsent task line changed, screen.ask: a number only) – like the `secure` methods, what else travels there
//             (accounts, a browser's sessions, devices, connectors, calendar sources …) and a browser's live frames
//             ('browser:<agentId>') must not be read on the way.
//   person  – an employee's device: runtime/people/events.ts decides (rpc/server.ts), not this file.
//   peer / agent – nothing (they never use the client RPC surface).
// The same rules serve every transport: /ws and POST /rpc (http/ws.ts, http/rpc.ts).
// Bus-only events reach no client at all, whatever the scope (BUS_ONLY): 'task.changed' (ids, states and who
// changed it – runtime listeners only; task.upserted carries every change to the lists), 'link.up' (a PC's link changed
// under listeners that catch up; clients have device.upserted), 'chat.had' (an agent had more of a chat; clients have
// sync.seen), 'person.role' (a role was decided here; clients have person.upserted), phone use's own
// 'phoneUse.request' / 'phoneUse.reply' / 'phoneUse.attached'. identity-sync P8: 'phoneUse.request' is a call on the phone's own link (devices/phones), never an event – not even
// the owner's window hears it (it can carry text to type).
// Owns: topic syntax and the per-scope topic/event filter.
// Never: method permissions.

import type { EventName } from '../../shared/api/events.ts';
import type { ClientScope, Topic } from '../../shared/api/protocol.ts';
import { pluginHears, pluginTopic } from '../security/plugin-calls.ts';
import { bad, input, isIdLike } from './params.ts';

const FIXED: ReadonlySet<string> = new Set(['chats', 'tasks', 'org', 'providers', 'system']);
/** The events of the 'providers' and 'system' topics a phone/browser hears over plain LAN http too (see the header). */
const PLAIN_EVENTS: ReadonlySet<string> = new Set([
  'usage.updated', 'models.updated', 'update.state', 'theme.updated', 'notify', 'settings.updated',
  'knowledge.upserted', 'knowledge.removed', 'modes.changed', 'agentCore.changed', 'securityTexts.changed',
  'computer.activity', 'work.state', 'tabs.changed', 'tabs.position', 'sync.seen', 'task.draft', 'screen.ask',
]);
/** Events for runtime listeners only: never sent to any client (see the header). */
const BUS_ONLY: ReadonlySet<string> = new Set(['task.changed', 'link.up', 'chat.had', 'person.role', 'phoneUse.request', 'phoneUse.reply', 'phoneUse.attached']);

/** True for a syntactically valid topic ('chats' … or 'chat:<id>' / 'runs:<agentId>' / 'browser:<agentId>'). */
export function isTopic(value: unknown): value is Topic {
  if (typeof value !== 'string') return false;
  if (FIXED.has(value)) return true;
  const match = /^(chat|runs|browser):(.+)$/.exec(value);
  return Boolean(match && isIdLike(match[2]));
}

/** The `topics` of events.subscribe / unsubscribe: at most `max` valid topics (rpc/actor.ts topicLimit). */
export function topicsOf(params: unknown, max: number): Topic[] {
  const value = input(params).topics;
  if (!Array.isArray(value) || value.length > max) bad('topics', `a list of at most ${max} topics`);
  for (const topic of value) if (!isTopic(topic)) bad('topics', "topics like 'chats', 'tasks', 'org', 'providers', 'system', 'chat:<id>' or 'runs:<agentId>'");
  return value as Topic[];
}

type DeviceScope = Extract<ClientScope, { kind: 'device' }>;

/** The topics a phone/browser of the owner holds (a browser's live frames over a secure transport only). */
function deviceTopic(scope: DeviceScope, topic: Topic): boolean {
  return scope.secure === true || !topic.startsWith('browser:');
}

function deviceEvent(scope: DeviceScope, topic: Topic, event: EventName): boolean {
  if (scope.secure === true || (topic !== 'providers' && topic !== 'system')) return true;
  return PLAIN_EVENTS.has(event);
}

/** May this scope hold a subscription to `topic` at all? (Subscriptions it can never use are dropped.) */
export function maySubscribe(scope: ClientScope, topic: Topic): boolean {
  if (scope.kind === 'owner') return scope.plugin === undefined || pluginTopic(topic);
  if (scope.kind !== 'device') return false;
  return deviceTopic(scope, topic);
}

/** May this scope receive `event` (payload `data`) that travels on `topic`? */
export function mayReceive(scope: ClientScope, topic: Topic, event: EventName, data?: unknown): boolean {
  if (BUS_ONLY.has(event) || event === 'calls.signal' || event === 'guests.offer') return false; // exact endpoint only, handled by RpcServer
  if (scope.kind === 'owner') return scope.plugin === undefined || pluginHears(event, data);
  if (scope.kind !== 'device') return false;
  return deviceTopic(scope, topic) && deviceEvent(scope, topic, event);
}

