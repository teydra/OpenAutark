// Human-readable output of the wf terminal client (C7): chats, messages, to-dos, tasks, agents and
// pushed events as short plain-text lines (no colours, so pipes and logs stay clean); a message
// list leaves out agents' notices about the person's edits and deletes (C6). `--json` output
// bypasses the layouts and prints the runtime's own data (`wf read --json` with those notices).
// Owns: line layouts, local times, author/assignee names, chat display names, and terminal-safe
// text (terminalText/terminalJson – run.ts passes every printed line through them).
// Never: talks to the runtime, decides exit codes or prints (callers write the lines).
// 04.12.2026: formatAgents says what agents.list says – working, open (n tasks, next look), stuck since, idle, paused – from
// the `open` list of agent.activity; the agent.activity event line names who has work open.

import type { ConversationSummary, Message } from '../../shared/model/chat.ts';
import { stoppedNow, type Agent } from '../../shared/model/org.ts';
import type { OpenWork } from '../../shared/api/events.ts';
import { runsFor, type AgentActivity } from '../../shared/model/runs.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { isAgentNotice } from '../../shared/model/message-changes.ts';
import { isLater, timerAt } from '../../shared/model/todo-later.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { externalMemberLabel, isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { chatName, excerpt, previewText } from '../../shared/text/chat-names.ts';
import { chatSection } from '../../shared/text/chat-sections.ts';
import { pluginQuote, said, wordsOf } from '../../shared/text/plugin-label.ts';

/** C0 controls except \t and \n, DEL and C1 (ESC, CSI, OSC, BEL, backspace …). */
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/**
 * Untrusted text (agent and external messages, titles, notes, event summaries) made safe for a
 * terminal: it cannot move the cursor, erase or overwrite lines, set the window title or write the
 * clipboard (OSC 52). A CR (lone or before LF) becomes a line break; every other control character
 * becomes a visible U+FFFD.
 */
export function terminalText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(CONTROLS, '�');
}

/** JSON text for a terminal: JSON.stringify escapes C0 already; DEL and C1 get \u escapes too (lossless). */
export function terminalJson(json: string): string {
  return json.replace(/[\u007f-\u009f]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** Display name of an agent or plugin id (falls back to the id itself). */
export type NameOf = (id: string) => string;

export function namesOf(agents: readonly Pick<Agent, 'id' | 'name'>[]): NameOf {
  const names = new Map(agents.map((agent) => [agent.id, agent.name]));
  return (id) => (id === HUMAN_ID ? 'You' : id === SYSTEM_ID ? 'System' : names.get(id) ?? (isPluginAuthor(id) ? externalMemberLabel(id) : undefined) ?? id);
}

const pad2 = (value: number) => String(value).padStart(2, '0');

/** Local time: "14:02" today, "2026-10-19 14:02" on other days. */
export function clock(at: number, now: number): string {
  const date = new Date(at);
  const today = new Date(now);
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  if (date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()) return time;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${time}`;
}

/** "14:02:07" – the receive time of a pushed event. */
export function stamp(at: number): string {
  const date = new Date(at);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export function chatTitle(chat: Pick<ConversationSummary, 'id' | 'title' | 'titleNamed' | 'members'>, name: NameOf): string {
  const agents = chat.members.filter((member) => member.kind === 'agent' && !member.leftAt).map((member) => name(member.memberId));
  return chatName(chat.title, chat.titleNamed, agents) || chat.id;
}

/** A line's text on one line: a plugin's without another kind of line break or a sign nobody sees (an agent reads this output too). */
const oneLine = (message: Pick<Message, 'authorId' | 'body' | 'attachments'>, max: number): string =>
  excerpt(wordsOf(message.authorId, previewText(message.body ?? '', message.attachments ?? [], max)), max);

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** Two lines per chat: name with counters (who works for it: `active`, the running runs), then id and the last message. */
export function formatChats(chats: readonly ConversationSummary[], name: NameOf, now: number, active: readonly AgentActivity[] = []): string[] {
  if (!chats.length) return ['No chats.'];
  const lines: string[] = [];
  for (const chat of chats) {
    const section = chatSection(chat);
    const parts = [chatTitle(chat, name)];
    if (section !== 'main') parts.push(section === 'team' ? 'team room' : 'app chat');
    if (chat.pinned) parts.push('pinned');
    if (chat.unread) parts.push(`${chat.unread} unread`);
    const working = [...new Set(runsFor(active, chat.id).map((run) => run.agentId))];
    if (working.length) parts.push(`${working.map(name).join(', ')} working`);
    if (chat.openTasks) parts.push(plural(chat.openTasks, 'open task'));
    lines.push(parts.join(' · '));
    const newest = chat.last;
    const last = newest ? `${name(newest.authorId)}: ${newest.state === 'streaming' ? '' : oneLine(newest, 80)} (${clock(newest.createdAt, now)})` : 'no messages yet';
    lines.push(`  ${chat.id} · ${last}`);
  }
  return lines;
}

function messageFlags(message: Message): string {
  const flags: string[] = [];
  if (message.priority === 'important') flags.push('important');
  if (message.state === 'streaming') flags.push('typing');
  if (message.state === 'failed') flags.push('failed');
  if (message.state === 'stopped') flags.push('stopped');
  if (message.editedAt) flags.push('edited');
  return flags.length ? ` (${flags.join(', ')})` : '';
}

/** One message: "14:02  Manager: first line", further lines indented; status lines start with "·"; a plugin's lines are a quote. */
export function formatMessage(message: Message, name: NameOf, now: number): string[] {
  const time = clock(message.createdAt, now);
  const indent = ' '.repeat(time.length + 2);
  if (message.kind === 'status') {
    const text = message.meta.status?.text || previewText(message.body, message.attachments, 200);
    return [`${time}  · ${text}`];
  }
  let body = message.body.trim();
  // B-076: an answer is the person's line as they picked it; an older row kept its pick only in the summary.
  if (message.kind === 'answer' && message.meta.answer?.summary && (!body || body.startsWith('```'))) body = message.meta.answer.summary;
  if ((message.state === 'failed' || message.state === 'stopped') && message.meta.error) body = body ? `${body}\n${message.meta.error}` : message.meta.error;
  const plugin = isPluginAuthor(message.authorId);
  const lines = ((plugin ? pluginQuote(body) : body) || '(no text)').split(/\r\n?|\n/);
  const out = [`${time}  ${name(message.authorId)}${messageFlags(message)}: ${lines[0]}`];
  for (const line of lines.slice(1)) out.push(line ? indent + line : '');
  for (const file of message.attachments) {
    const what = `${file.name} (${file.mime}, ${file.size} bytes)`;
    out.push(`${indent}[file] ${plugin ? excerpt(wordsOf(message.authorId, what), 300) : what}`);
  }
  return out;
}

export function formatMessages(messages: readonly Message[], name: NameOf, now: number): string[] {
  const shown = messages.filter((message) => !isAgentNotice(message)); // C6: agents' edit notices are not for the person
  return shown.length ? shown.flatMap((message) => formatMessage(message, name, now)) : ['No messages.'];
}

function assignee(task: TaskView, name: NameOf): string {
  if (task.assigneeKind === 'human') return 'You';
  if (task.assigneeKind === 'agent' && task.assigneeId) return name(task.assigneeId);
  return 'Team';
}

/**
 * The person's to-dos: what is due now – title, widget, chat, its time, id – then the
 * "Later" ones (F04, shared/model/todo-later.ts) under "Later (n):" with when they ring.
 */
export function formatTodos(todos: readonly TaskView[], now: number): string[] {
  const later = todos.filter((todo) => isLater(todo, now));
  const due = todos.filter((todo) => !isLater(todo, now));
  const lines = due.length ? due.map((todo) => todoLine(todo, undefined, now)) : ['Nothing needs you right now.'];
  if (later.length) lines.push(`Later (${later.length}):`, ...later.map((todo) => todoLine(todo, laterWhen(todo, now), now)));
  return lines;
}

function todoLine(todo: TaskView, when: string | undefined, now: number): string {
  const parts = [`• ${said(todo.createdBy, todo.title)}`];
  if (todo.widget?.type) parts.push(todo.widget.type);
  if (todo.conversationTitle) parts.push(`in ${todo.conversationTitle}`);
  if (when) parts.push(when);
  else if (todo.at) parts.push(`at ${clock(todo.at, now)}`);
  parts.push(todo.id);
  return parts.join(' · ');
}

/** When a "Later" to-do comes: "rings 2026-10-23 09:00" (a timer), "at 2026-10-23 09:00". */
function laterWhen(todo: TaskView, now: number): string | undefined {
  const ring = timerAt(todo);
  if (ring !== undefined) return `rings ${clock(ring, now)}`;
  return todo.at === undefined ? undefined : `at ${clock(todo.at, now)}`;
}

export function formatTasks(tasks: readonly TaskView[], name: NameOf, now: number): string[] {
  if (!tasks.length) return ['No tasks.'];
  const width = Math.max(...tasks.map((task) => task.status.length));
  return tasks.map((task) => {
    const parts = [`${task.status.padEnd(width)}  ${said(task.createdBy, task.title)}`, assignee(task, name)];
    if (task.conversationTitle) parts.push(task.conversationTitle);
    if (task.progress.total) parts.push(`${task.progress.done}/${task.progress.total} to-dos`);
    if (task.running) parts.push('running');
    if (task.at) parts.push(`at ${clock(task.at, now)}`);
    parts.push(task.id);
    return parts.join(' · ');
  });
}

/** One line per agent: its state – archived, paused, working (a running run in `active`) or idle –, manager and id. */
export function formatAgents(agents: readonly Agent[], name: NameOf, active: readonly AgentActivity[] = [], open: readonly OpenWork[] = [], now = Date.now()): string[] {
  if (!agents.length) return ['No agents.'];
  const working = new Set(active.map((run) => run.agentId));
  const left = new Map(open.map((entry) => [entry.agentId, entry]));
  return agents.map((agent) => {
    const parts = [agent.name];
    if (agent.role && agent.role !== agent.name) parts.push(agent.role);
    const stopped = left.get(agent.id);
    parts.push(agent.archivedAt ? 'archived' : agent.status === 'paused' ? 'paused' : stoppedNow(agent) ? 'stopped' : working.has(agent.id) ? 'working' : stopped ? openWords(stopped) : 'idle');
    parts.push(`reports to ${agent.managerId ? name(agent.managerId) : 'You'}`);
    parts.push(agent.id);
    return parts.join(' · ');
  });
}

/** "open, not running (2 tasks)" – the words of agents.list for an agent stopped with work open. */
function openWords(entry: OpenWork): string {
  return `open, not running${entry.open ? ` (${entry.open} task${entry.open === 1 ? '' : 's'})` : ''}`;
}

/** Frames that are streams, not news: skipped in human output (still printed with --json) – browser frames and a run's live row as it updates. */
const STREAMS = new Set(['browser.frame']);
const streaming = (event: string, data: unknown) => event === 'message.updated' && (data as { state?: unknown } | undefined)?.state === 'streaming';

/** One line for a pushed event ("14:02:07  task.upserted  Draft plan · working"); undefined = skip. */
export function formatEvent(event: string, data: unknown, name: NameOf, now: number): string | undefined {
  if (STREAMS.has(event) || streaming(event, data)) return undefined;
  return `${stamp(now)}  ${event}  ${eventSummary(event, data, name)}`;
}

function eventSummary(event: string, data: unknown, name: NameOf): string {
  const value = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  switch (event) {
    case 'message.created':
    case 'message.updated': {
      const message = value as unknown as Message;
      return `${name(message.authorId)}: ${oneLine(message, 100) || '(no text)'} · ${message.state}`;
    }
    case 'conversation.upserted': {
      const chat = value as unknown as ConversationSummary;
      return `${chatTitle({ ...chat, members: chat.members ?? [] }, name)}${chat.unread ? ` · ${chat.unread} unread` : ''}`;
    }
    case 'task.upserted': {
      const task = value as unknown as TaskView;
      return `${said(task.createdBy, task.title)} · ${task.status}`;
    }
    case 'agent.upserted': {
      const agent = value as unknown as Agent;
      return `${agent.name} · ${agent.status}`;
    }
    case 'agent.activity': {
      const active = Array.isArray(value.active) ? value.active as Array<{ agentId: string; note: string; step?: string }> : [];
      const open = Array.isArray(value.open) ? value.open as OpenWork[] : [];
      const working = active.length ? active.map((entry) => `${name(entry.agentId)}: ${entry.step ?? entry.note}`).join('; ') : 'nobody working';
      return open.length ? `${working} · open, not running: ${open.map((entry) => name(entry.agentId)).join(', ')}` : working;
    }
    case 'notify':
      return `${String(value.title ?? '')}: ${String(value.body ?? '')}`;
    default:
      return genericSummary(value);
  }
}

/** Id, name/title and status when present, else a short JSON excerpt. */
function genericSummary(value: Record<string, unknown>): string {
  const parts = ['name', 'title', 'status', 'state', 'id'].map((key) => value[key]).filter((part) => typeof part === 'string' && part);
  if (parts.length) return parts.join(' · ');
  let text = '';
  try { text = JSON.stringify(value) ?? ''; } catch { text = ''; }
  return excerpt(text, 200);
}
