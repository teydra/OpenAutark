// What a plugin's own code has of Autark (25.12.2026): the calls it may make with autark.rpc, the way that works instead
// for the others, and the events it hears. Its code is a program on this PC and keeps nothing from itself that it could
// read there; what this list keeps is who said something. Agents act on what the person says, so nothing a plugin does is
// stored or shown as said, answered, decided or done by the person. So this is a list of what a plugin has, not of what it
// lacks: a method or an event added later is refused to it until someone puts it here.
// Before a name goes on a list, its handler is read to the end, services it calls included:
// - PLUGINS_READ: it changes nothing anyone else sees, marks nothing as read, starts no model, and it is not there to give out
//   a secret value, a part of one, a code or a link that lets someone in. A row comes as a page has it (page-calls.ts seenBy),
//   without a meeting's links, the address a waiting task is woken at and where a login is kept; what somebody wrote into a task
//   or a chat is in it. What a tool answered an agent (runs.items, agents.log) is not on it: that is kept as the agent got it,
//   with such links and addresses. Nor is a way to another PC's files (device): a plugin's code is a program on one PC;
// - PLUGINS_STORE: it keeps something, and nobody is written down as the one who did it;
// - PLUGINS_SIGN: it writes for others to see, and its handler asks rpc/plugin-writes.ts first, so the plugin stands there as
//   the one who did it, and what the person or somebody else made stays theirs.
// An event goes to a plugin when the call that reads the same is on PLUGINS_READ: one rule for asking and for hearing.
// Owns: these lists and the refusals' words. Never: the check itself (calls: rpc-guard.ts, events: rpc/scopes.ts) or how a
// plugin's line and its tasks are written (rpc/plugin-writes.ts).

import type { EventName } from '../../shared/api/events.ts';
import type { MethodName } from '../../shared/api/methods.ts';
import { ownCalendar } from './page-calls.ts';

/** The calls that only read (events.* and agents.follow: what this plugin's own connection hears). */
export const PLUGINS_READ: ReadonlySet<string> = new Set<MethodName>([
  'rpc.methods', 'session.info', 'system.info', 'system.resources', 'theme.get', 'settings.get', 'events.subscribe', 'events.unsubscribe',
  'pages.list', 'pages.read', 'plugins.list', 'plugins.state', 'work.state', 'computer.activity', 'devices.list', 'folders.list', 'cloud.list',
  'abilities.status', 'security.fullAutark', 'settings.securityLog',
  'agents.list', 'agents.get', 'agents.activity', 'agents.follow', 'agents.runs', 'agents.instructions', 'agents.prompt',
  'agents.templates', 'agents.voices', 'splits.list', 'splits.get', 'spaces.list', 'people.list',
  'tasks.list', 'tasks.get', 'todos.list', 'calendar.list', 'calendar.sources', 'calendar.google', 'calendar.microsoft',
  'chats.list', 'chats.get', 'chats.search', 'chats.threadNews', 'messages.list', 'sync.receipts', 'notes.get', 'notes.meta', 'blocks.appHtml',
  'calls.state', 'calls.engines', 'voice.localModels',
  'files.get', 'files.read', 'files.piece', 'media.list', 'media.thumb', 'media.uses',
  'knowledge.list', 'skills.list', 'skills.open', 'modes.list',
  'accounts.list', 'accounts.running', 'models.list', 'models.runnable', 'models.uses', 'routing.preview', 'usage.list',
]);

/** The calls that keep something and name nobody: a file to hang on a line, and what the plugin itself keeps, its own keys too. */
export const PLUGINS_STORE: ReadonlySet<string> = new Set<MethodName>(['files.upload', 'files.uploadChunk', 'files.uploadPath', 'plugins.keep', 'plugins.secret']);

/** The calls that write under the plugin's own name. */
export const PLUGINS_SIGN: ReadonlySet<string> = new Set<MethodName>([
  'messages.send', 'messages.edit', 'messages.delete', 'tasks.create', 'tasks.update', 'tasks.give', 'tasks.finish',
]);

/** True for a method on one of the lists. */
export const pluginHas = (method: string): boolean => PLUGINS_READ.has(method) || PLUGINS_STORE.has(method) || PLUGINS_SIGN.has(method);

/** What works instead, by the start of the method's name; the first that fits. */
const WAYS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^tasks\.delete$/, "tasks.finish with status 'dropped' ends a task the plugin made."],
  [/^(tasks|todos)\./, 'its own tasks it handles with tasks.create, tasks.update, tasks.give and tasks.finish, and what stands on the Tasks page is for the person to do.'],
  [/^calendar\./, 'tasks.create with a time in `at` puts something into the calendar.'],
  [/^messages\./, 'messages.send writes a line under its own name; a turn is stopped or tried again by the person.'],
  [/^(chats\.export|files\.(readPath|writePath|listPath|print)|system\.backup)$/, 'its code reads and writes the files of this PC itself, with node:fs.'],
  [/^(runs\.items|agents\.log)$/, 'agents.runs tells which turns an agent had, agents.activity what it does now.'],
  [/^(chats|notes)\./, 'messages.send writes into a chat that is there, under its own name.'],
  [/^blocks\.(answer|state|event|file)$/, 'what a question gets as its answer comes from the person.'],
  [/^calls\./, 'a call is held by the person and the agents; calls.state tells how one stands.'],
  [/^plugins\./, 'it keeps its own data with autark.state and its own keys with autark.secret, has in autark.settings what the person filled in, and plugins are added and removed in Settings › Plugins.'],
  [/^(accounts|models|routing|usage)\./, 'it brings a model account of its own with autark.provider.'],
  [/^companies\.tool$/, 'it only carries tool calls from one company to another.'],
  [/^(browser|computer|phone|phoneUse|screen|pointers|apps|cloud|voice|media|knowledge|skills|modes|pages|agents|spaces|work|splits)\./, 'a line to an agent (messages.send) or a task for one (tasks.create) asks for it, and the agent decides.'],
  [/^(settings|security|secrets|profiles|remote|devices|people|companies|myId|github|privacy|onboarding|system|texts|theme|pwa|abilities)\./, 'the person does this in Autark, and a task for them (tasks.create) asks for it.'],
];
const OTHERWISE = 'rpc.methods marks the calls a plugin has with "plugin"; for the rest, a line to an agent (messages.send) or a task (tasks.create) asks.';

/** Why this plugin may not make this call, for whoever writes the plugin; undefined when it is listed (a switch may still be closed). */
export function pluginRefusal(method: string, params: Record<string, unknown>, plugin: string): string | undefined {
  if ((method === 'plugins.keep' || method === 'plugins.state') && params.id !== plugin) return `A plugin cannot call ${method} for another plugin: it keeps its own data with autark.state.`;
  if (method === 'plugins.secret' && params.id !== plugin) return 'A plugin cannot call plugins.secret for another plugin: it keeps its own keys with autark.secret.';
  if (method === 'files.uploadPath' && params.device !== undefined && params.device !== null) return 'A plugin cannot call files.uploadPath for another PC: it has the files on this PC, without `device`.';
  if (pluginHas(method)) return undefined;
  return `A plugin cannot call ${method}: ${WAYS.find(([start]) => start.test(method))?.[1] ?? OTHERWISE}`;
}

/** The events a plugin hears, each with the call that reads the same: without that call on PLUGINS_READ it is held back. */
export const PLUGINS_HEAR: Readonly<Partial<Record<EventName, MethodName>>> = {
  'conversation.upserted': 'chats.list', 'conversation.removed': 'chats.list',
  'message.created': 'messages.list', 'message.updated': 'messages.list', 'message.removed': 'messages.list', 'messages.oldRemoved': 'messages.list',
  'notes.updated': 'notes.get', 'sync.seen': 'sync.receipts', 'calls.state': 'calls.state', 'media.upserted': 'media.list',
  'task.upserted': 'tasks.list', 'task.removed': 'tasks.list',
  'calendar.upserted': 'calendar.list', 'calendar.removed': 'calendar.list', 'calendar.sources': 'calendar.sources',
  'agent.upserted': 'agents.list', 'agent.removed': 'agents.list', 'agent.activity': 'agents.activity',
  'agentCore.changed': 'agents.instructions', 'run.upserted': 'agents.runs', 'split.upserted': 'splits.get',
  'space.upserted': 'spaces.list', 'person.upserted': 'people.list', 'person.removed': 'people.list',
  'knowledge.upserted': 'knowledge.list', 'knowledge.removed': 'knowledge.list', 'skills.changed': 'skills.list', 'modes.changed': 'modes.list',
  'account.upserted': 'accounts.list', 'account.removed': 'accounts.list', 'usage.updated': 'usage.list', 'models.updated': 'models.list',
  'device.upserted': 'devices.list', 'cloud.changed': 'cloud.list', 'computer.activity': 'computer.activity', 'work.state': 'work.state',
  'settings.updated': 'settings.get', 'theme.updated': 'theme.get',
  'pages.updated': 'pages.list', 'plugins.updated': 'plugins.list',
};

/** Is this an event a plugin can hear at all? No call reads `notify`: it is the notice that something of the above happened. */
export function pluginCanHear(event: string): boolean {
  const reads = PLUGINS_HEAR[event as EventName];
  return event === 'notify' || (reads !== undefined && PLUGINS_READ.has(reads));
}

/** Does a plugin hear this one? Of the calendar only the rows calendar.list answers it. */
export const pluginHears = (event: EventName, data?: unknown): boolean => pluginCanHear(event) && ownCalendar(event, data);

/** What the plugin's log says of a name in autark.on that brings nothing, for whoever writes the plugin. `activity.changed` goes
 *  only to a connection that called agents.follow, never over the bus autark.on listens to. */
export const pluginDeaf = (event: string): string => `autark.on(${JSON.stringify(event.slice(0, 80))}) brings nothing: ${event === 'activity.changed'
  ? 'agent.activity brings the agents at work, each time that changes.'
  : `a plugin hears ${[...Object.keys(PLUGINS_HEAR), 'notify'].join(', ')}.`}`;

/** The topics a plugin's events.subscribe keeps; any other, an agent's live browser for one, is dropped. */
const TOPICS = /^(chats|tasks|org|providers|system|chat:.+|runs:.+)$/;
export const pluginTopic = (topic: string): boolean => TOPICS.test(topic);
