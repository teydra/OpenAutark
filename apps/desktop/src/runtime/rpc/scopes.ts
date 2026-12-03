// Which pushed events a client may see. Method access is decided by the handler table
// (table.ts: each method's statement); this file decides the event side for subscriptions.
//   owner   – every topic.
//   device  – a paired phone/browser of the owner (one tier, Einfach-Runde 2: the rules apply to everyone): over a
//             secure transport every topic and event the owner hears; over plain LAN http 'org', 'chats', 'chat:<id>',
//             'tasks' and 'runs:<agentId>' whole, and from 'providers' and 'system' only PLAIN_EVENTS (usage, models,
//             update state, theme, notify, knowledge, modes, an agent's SYSTEM.md, the stops of computer use and agent work,
//             the PC's side pane and its positions, settings.updated, the chat's receipts' sync.seen) – like the `secure` methods, what else travels there
//             (accounts, a browser's sessions, devices, connectors, calendar sources …) and a browser's live frames
//             ('browser:<agentId>') must not be read on the way.
//   external – C8: only 'chat:<its chat>', and there message.created/updated/removed and the
//             external.mention of itself or of one of its sub-identities (members 'ext:api:<its key>:…',
//             bridges/external-rpc.ts) – no run's row while it streams (B-075: its live values), no media, task or list events; messages as
//             `externalMessage` (no run id, no meta besides a status line's type and text and the model tag).
//   person  – an employee's device: runtime/people/events.ts decides (rpc/server.ts), not this file.
//   peer / agent – nothing (they never use the client RPC surface).
// The same rules serve every transport: /ws, POST /rpc and GET /events (http/rpc.ts, http/sse.ts).
// Bus-only events reach no client at all, whatever the scope (BUS_ONLY): 'task.changed' (ids, states and who
// changed it – runtime listeners only; task.upserted carries every change to the lists), phone use's own
// 'phoneUse.request' / 'phoneUse.reply' / 'phoneUse.attached'. identity-sync P8: 'phoneUse.request' is a call on the phone's own link (devices/phones), never an event – not even
// the owner's window hears it (it can carry text to type).
// Owns: topic syntax, the per-scope topic/event filter and per-scope event payloads (also the
// external agent's chat view, `externalChat`).
// Never: method permissions.

import type { EventMap, EventName } from '../../shared/api/events.ts';
import type { ClientScope, Topic } from '../../shared/api/protocol.ts';
import { callRecord, EXTERNAL_RING_ORIGIN, type LiveCall } from '../../shared/model/call.ts';
import type { ConversationSummary, Message } from '../../shared/model/chat.ts';
import { bad, input, isIdLike } from './params.ts';

const FIXED: ReadonlySet<string> = new Set(['chats', 'tasks', 'org', 'providers', 'system']);
/** The events of the 'providers' and 'system' topics a phone/browser hears over plain LAN http too (see the header). */
const PLAIN_EVENTS: ReadonlySet<string> = new Set([
  'usage.updated', 'models.updated', 'update.state', 'theme.updated', 'notify', 'settings.updated',
  'knowledge.upserted', 'knowledge.removed', 'modes.changed', 'agentCore.changed',
  'computer.activity', 'work.state', 'tabs.changed', 'tabs.position', 'sync.seen',
]);
/** Events for runtime listeners only: never sent to any client (see the header). */
const BUS_ONLY: ReadonlySet<string> = new Set(['task.changed', 'phoneUse.request', 'phoneUse.reply', 'phoneUse.attached']);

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

type ExternalScope = Extract<ClientScope, { kind: 'external' }>;
/** C8: what an external agent hears on its chat's topic. */
const EXTERNAL_EVENTS: ReadonlySet<string> = new Set(['message.created', 'message.updated', 'message.removed', 'external.mention']);

function externalEvent(scope: ExternalScope, topic: Topic, event: EventName, data: unknown): boolean {
  if (topic !== `chat:${scope.conversationId}` || !EXTERNAL_EVENTS.has(event)) return false;
  if (event === 'message.created' || event === 'message.updated') return (data as Message | undefined)?.state !== 'streaming'; // B-075
  if (event !== 'external.mention') return true;
  const mentioned = (data as { memberId?: unknown } | undefined)?.memberId;
  return mentioned === scope.memberId || (typeof mentioned === 'string' && mentioned.startsWith(`${scope.memberId.split(':').slice(0, 3).join(':')}:`));
}

/** May this scope hold a subscription to `topic` at all? (Subscriptions it can never use are dropped.) */
export function maySubscribe(scope: ClientScope, topic: Topic): boolean {
  if (scope.kind === 'owner') return true;
  if (scope.kind === 'external') return topic === `chat:${scope.conversationId}`;
  if (scope.kind !== 'device') return false;
  return deviceTopic(scope, topic);
}

/** May this scope receive `event` (payload `data`) that travels on `topic`? */
export function mayReceive(scope: ClientScope, topic: Topic, event: EventName, data?: unknown): boolean {
  if (BUS_ONLY.has(event)) return false;
  if (scope.kind === 'owner') return true;
  if (scope.kind === 'external') return externalEvent(scope, topic, event, data);
  if (scope.kind !== 'device') return false;
  return deviceTopic(scope, topic) && deviceEvent(scope, topic, event);
}

/** The person’s window and paired devices may display a connector’s reason; launch-token scripts and agents may not. */
export function mayDisplayRingWhy(scope: ClientScope): boolean {
  return scope.kind === 'device' || (scope.kind === 'owner' && scope.person === true && !scope.agentId);
}

export function withoutRingWhy(message: Message): Message {
  const call = callRecord(message);
  if (!call?.ring?.from) return message;
  const { say: _say, ...ring } = call.ring;
  const status = message.meta.status;
  return { ...message, body: EXTERNAL_RING_ORIGIN,
    meta: { ...message.meta, ...(status ? { status: { ...status, text: EXTERNAL_RING_ORIGIN } } : {}),
      call: { ...call, ring: { ...ring, why: EXTERNAL_RING_ORIGIN } } } };
}

export function visibleLiveCalls(scope: ClientScope, calls: LiveCall[]): LiveCall[] {
  return mayDisplayRingWhy(scope) ? calls : calls.map((call) => call.external ? { ...call, why: EXTERNAL_RING_ORIGIN } : call);
}

/** C8: a message as an external agent sees it – no run id, no meta besides a status line's type and text and the model tag (B-050 K6). */
export function externalMessage(message: Message): Message {
  const { runId: _run, meta, ...rest } = withoutRingWhy(message);
  return {
    ...rest,
    meta: {
      ...(meta?.status ? { status: { type: meta.status.type, text: meta.status.text } } : {}),
      ...(meta?.modelHint ? { modelHint: meta.modelHint } : {}),
    },
  };
}

/** C8: its chat as an external agent sees it – no chat settings, space, draft or read cursors (runs at work are no part of a chat). */
export function externalChat(chat: ConversationSummary): ConversationSummary {
  const { settings: _settings, spaceId: _space, draft: _draft, importantUnread: _important, ...rest } = chat;
  return {
    ...rest, settings: {}, pinned: false, unread: 0,
    members: chat.members.filter((member) => member.leftAt === undefined).map((member) => ({ ...member, readSeq: 0 })),
  };
}

/** The payload `scope` receives for an event it may see (messages for an external agent). */
export function visibleData(scope: ClientScope, event: EventName, data: unknown): unknown {
  if (event === 'message.created' || event === 'message.updated') {
    const message = data as Message;
    if (scope.kind === 'external') return externalMessage(message);
    if (!mayDisplayRingWhy(scope)) return withoutRingWhy(message);
  }
  if (event === 'calls.live') return { calls: visibleLiveCalls(scope, (data as EventMap['calls.live']).calls) };
  if (event === 'notify' && !mayDisplayRingWhy(scope)) {
    const note = data as EventMap['notify'];
    if (note.call?.external) return { ...note, body: EXTERNAL_RING_ORIGIN };
  }
  return data;
}
