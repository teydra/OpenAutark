// Chat model: conversations (WhatsApp-like channels), members and the canonical message log.
// Owns: shapes for chats/messages/attachments, message levels (B-050), sub-chats (B-078; rebuild tasks P6: no message threads), the mark of a task's
// room (Quests 20.11.2026: the conversation whose id is the task's – runtime/tasks/thread.ts; rebuild tasks P1, 30.11.2026:
// found by its task – ConversationSummary.task –, never by the id's form). Who works for a chat now is no part of it: the
// running runs say so (AgentActivity.chats). A chat is NOT an agent; agents are members.
// Never: duplicates message text anywhere else (tasks reference messages by id) – except a call row's transcript lines
// (shared/model/call.ts), kept in step by runtime/calls/call-log.ts.

import type { AppCallSource } from './app-calls.ts';
import type { StepKind } from '../text/step-label.ts';
import type { TextMarks } from '../voice/marks.ts';
import type { SpokenFrom } from '../voice/spoken-from.ts';

export type MemberKind = 'human' | 'agent' | 'external';

export interface Member {
  conversationId: string;
  memberId: string; // 'human', an agent id, or 'ext:<bridge>:<id>'
  kind: MemberKind;
  role: 'owner' | 'lead' | 'member' | 'observer'; // lead = answers un-addressed group messages
  readSeq: number; // human: read cursor; agent: last seq delivered into its context
  joinedAt: number;
  leftAt?: number;
}

export type NotificationLevel = 'default' | 'all' | 'mentions' | 'off';

/** How people with a meeting's guest link come in: the host lets each one in, they walk in, or there is no link. */
export type GuestAccess = 'ask' | 'direct' | 'off';
export const GUEST_ACCESS: readonly GuestAccess[] = ['ask', 'direct', 'off'];

export interface ConversationSettings {
  room?: true;
  roomEntry?: 'open' | 'ask'; // Admission to the live meeting, never visibility of its chat.
  automaticEntry?: 'open' | 'ask'; // The private meeting's original default until someone chooses Entry or moves it to Company.
  roomMatching?: boolean; // Offers from consenting speakers in company rooms (room-topics.ts).
  meeting?: 'restricted'; // a meeting for invited people and agents only: it has no room, membership is the lock (shared/model/meeting.ts)
  when?: { start: number; end: number }; // a meeting's start and end (epoch ms); set through chats.create / chats.update, never as a plain setting
  guests?: GuestAccess; // a meeting's guests (absent = 'ask'; ui/meeting/guest-host.ts)
  everyone?: boolean; // everyone in the company is a member, people who join later too (runtime/chat/everyone.ts); agents are not
  outsideLink?: string; // this meeting's own https link on Google Meet, Teams or Zoom (shared/model/meeting-addresses.ts outsideLinkOf)
  outsideAgents?: string[]; // b2 G6: the agents who may join that link (absent = every agent of the meeting; runtime/calls/outside/rights.ts)
  notifications?: NotificationLevel;
  sound?: boolean;
  mode?: string; // active mode for this chat (status line on change)
  image?: string; // file id or emoji for groups
  hiddenFromList?: boolean; // agent-only work groups ("Team activity")
  /**
   * App-owned chat (C1): the Customize chat, or the inert pre-B-054 To-do / Inbox chat. Such a chat is in no chat
   * list (shared/text/chat-sections.ts). Set by the runtime only – clients can never set it.
   */
  system?: SystemChat;
}

/** Kinds of app-owned chats (ConversationSettings.system). */
export type SystemChat = 'todo' | 'customize' | 'inbox'; // all inert: the old anchor chats (B-054) and the old overlay's Customize chat – kept for stored rows

export interface Conversation {
  id: string;
  /** Opaque identity for work kept across a change of chat number. Absent on older copies. */
  chatRef?: string;
  title: string;
  titleNamed: boolean; // true once a human/agent explicitly named it
  spaceId?: string;
  createdBy: string;
  pinned: boolean;
  settings: ConversationSettings;
  lastMessageAt?: number;
  lastSeq: number;
  createdAt: number;
  updatedAt: number;
  archivedAt?: number;
}

/** List row projection: what the chat list needs without loading messages. */
export interface ConversationSummary extends Conversation {
  /** This viewer may read another CEO's chat by id but it never becomes one of their own. */
  readOnly?: boolean;
  members: Member[];
  unread: number;
  /** B-041: how many of the unread messages are marked important (priority 'important'); left out when none. */
  importantUnread?: number;
  /** The unread messages say "finished, nothing to do" (shared/text/chat-marks.ts onlyFinished): the list shows the green mark instead of the number. */
  finished?: true;
  /**
   * Einfach-Runde 29.11.2026: the newest non-silent row of the chat, whole – the row `messages.list` returns. A client puts it
   * into the chat's line list and reads every preview from that list; it keeps no second copy of the line (ui/lib/store.ts).
   */
  last?: Message;
  /** The newest silent message of an agent (chat-marks.ts isNote) when it is newer than `last`: its first sentence is the preview; the row's time and place stay. */
  note?: Message;
  /** A task's room: a task with this id exists (computed by the runtime, chat/summaries.ts – never read from the id's form). */
  task?: true;
  /** An agent-only task room two or more agents write in (runtime/chat/shared-rooms.ts): the window lists it under "Team activity". */
  shared?: true;
  openTasks: number;
  draft?: string;
  /** chats.list and chats.get: the chat's name as this caller sees it (shared/text/chat-names.ts displayTitle; a task's room: the task's title). A `shared` room always carries it. */
  displayTitle?: string;
}

export type MessageKind =
  | 'text' // normal message (markdown + fenced blocks)
  | 'task' // an older task card (no new one is posted since rebuild tasks P2); drawn as the task's live chip (ui/tasks/TaskChip.tsx)
  | 'status' // quiet system line: model switch, member joined, task done …
  | 'answer'; // a human's answer to an ask block / widget (rendered as a receipt)

/**
 * 'sending' (Einfach-Runde 29.11.2026): a line on its way – it exists on the device that wrote it only, in the chat's list
 * (ui/lib/store.ts) under the id the outbox keeps for it, until the row of a PC with the same id replaces it. A PC never stores or sends it.
 */
export type MessageState = 'streaming' | 'final' | 'failed' | 'stopped' | 'sending';

export interface Attachment {
  fileId: string; // sha256 of content
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  durationMs?: number;
}

export interface Message {
  id: string;
  conversationId: string;
  seq: number;
  authorId: string; // 'human', agent id, 'system'
  authorKind: 'human' | 'agent' | 'system' | 'external';
  kind: MessageKind;
  body: string; // markdown with ```mermaid/```ui/```app fences
  attachments: Attachment[];
  mentions: string[]; // agent ids addressed with @
  priority: 'normal' | 'important';
  replyTo?: string;
  runId?: string; // the agent run that produced it
  taskId?: string; // for kind 'task' and status lines about a task
  state: MessageState;
  silent: boolean; // quiet line: never unread/pushed
  meta: MessageMeta;
  createdAt: number;
  editedAt?: number;
}

export interface MessageMeta {
  /** The chat checked at send time. A matching number alone cannot confirm a queued line. */
  chatRef?: string;
  /** References only; values are stored by the vault before attachment. */
  secrets?: string[];
  model?: string; // which model produced an agent message (shown small, never as identity)
  effort?: string;
  via?: 'voice' | 'schedule' | 'bridge' | 'mini-app' | 'phone' | 'start'; // 'start': the line Autark wrote in the person's name at Start
  scheduleId?: string;
  error?: string; // short safe failure text for failed/stopped messages
  modelContextRequired?: number; // estimated minimum model context for a failed answer, including room for the answer
  modelContextRejected?: string; // catalog id of the model that reported this limit
  modelMissed?: string; // 3.4.60: with modelContextRequired – the chosen model did not run ("<model>: <why>"); the one that was too small stood in
  status?: StatusLine; // for kind 'status'
  answer?: { blockKey: string; taskId?: string; summary: string; question?: string }; // for kind 'answer'; question: what the block asked (B-076)
  level?: 'normal' | 'push' | 'quiet'; // an agent's line: the level it asked for (agents/chat-line.ts) – `silent` alone also marks a task room's normal line
  finished?: boolean; // an agent's line that says its work is finished and nothing is left for the person (shared/text/chat-marks.ts)
  [key: string]: unknown;
}

/** Structured payload of a quiet status line. */
export interface StatusLine {
  type:
    | 'model_switched' | 'mode_switched' | 'member_added' | 'member_removed' | 'renamed'
    | 'task_created' | 'task_claimed' | 'task_done' | 'task_blocked' | 'schedule_created'
    | 'handoff' | 'approval' | 'guardian' | 'note'
    | 'unarchived' | 'lead_changed'; // C2
  text: string; // one short English line
  details?: Record<string, unknown>;
}

/** Input to send a message (human or agent). */
export interface SendMessageInput {
  conversationId: string;
  /** For a queued line: the same chat must still have this number. */
  chatRef?: string;
  secrets?: string[];
  body: string;
  attachments?: Attachment[];
  mentions?: string[];
  priority?: 'normal' | 'important';
  replyTo?: string;
  /** The sender's key for this line: a message id it made, or any key of its own (runtime/chat/message-repo.ts
   *  messageIdFor). The same key again is the same message on every PC. */
  clientId?: string;
}

// ------------------------------------------------------------------ spoken messages

/** A dictated or spoken message (meta.speech, with meta.via 'voice'); the transcription runs on an endpoint (a row from before 0.3.x may still say 'windows'; nothing reads it). */
export interface SpeechMeta {
  source: 'endpoint';
  /** 2.1.114: where, how and with which microphone it was spoken; the hearing model reads it (voice/retake-prompt.ts). */
  from?: SpokenFrom;
  /** On the way in only (messages.send): the line's file that holds these words said – a voice message; stored as meta.dictation. */
  recording?: string;
}

export interface SendMessageInput {
  /** The message was dictated or spoken. */
  speech?: SpeechMeta;
  /** B-082: what travels beside the plain body (dictated spans with their notes, who speaks); stored as meta.marks after a check. */
  marks?: TextMarks;
}

export interface MessageMeta {
  speech?: SpeechMeta;
  /** B-082: beside the plain body: its spoken parts with their notes, and who speaks; only the agent's view shows them, an edit drops them. */
  marks?: TextMarks;
}

export interface MessageMeta {
  /** 2.1.173: the public key of the device a person sent this line from (chat/service.ts send, from the connection, never from
   *  the page). Agents read it as numbers (context/user-device.ts); no other person gets it (perspective.ts, sync/employee.ts). */
  device?: string;
}

// ------------------------------------------------------------------ added by C2 (archive, agent membership tools)

export interface ConversationSettings {
  /**
   * Who last renamed the chat ('human' or an agent id) – set by the runtime on a rename, never by
   * a client. Absent: a title given at creation was given by `createdBy`. Agents never rename a
   * chat the person named (tools/builtin/chat-update.ts).
   */
  namedBy?: string;
  /** Reply mode per agent member in a group (absent = 'auto'; runtime/chat/reply-modes.ts). */
  replyModes?: Record<string, ReplyMode>;
}

/**
 * How an agent answers un-addressed messages in one group chat: 'auto' (the lead or the responder decision picks),
 * 'mentions' (only when @mentioned), 'all' (every message of the person or an external member). A stored 'events'
 * (from the removed task subscriptions) reads as 'mentions'.
 */
export type ReplyMode = 'auto' | 'mentions' | 'all';
export const REPLY_MODES: readonly ReplyMode[] = ['auto', 'mentions', 'all'];

declare module '../api/methods.ts' {
  interface Methods {
    /** C2 ('chat'): the chat comes back into the list (archiving only hides it; its agents keep working). */
    'chats.unarchive': { params: { id: string }; result: { ok: true } };
    /** Quests 20.11.2026 ('chat'): a task's room, whose id is the task's – a part's is its top task's (one log per task, runtime/tasks/thread.ts); found, or made now. Rebuild tasks P6: no message threads. */
    'chats.thread': { params: { taskId: string; taskCreatedAt?: number }; result: ConversationSummary };
    /** Quests 20.11.2026 ('chat'): the tasks whose thread holds lines the caller has not read – the dot on a task. */
    'chats.threadNews': { params: void; result: string[] };
    /** What `settings.keep` with this time would take from the chat today: `count` messages. `offer`: the chat has no time yet and is worth asking about. */
    'chats.oldLines': { params: { id: string; keep: KeepTime }; result: { count: number; offer: boolean } };
    /** Messages that went from this PC as old, per chat: everything from before `before`. A phone that was away lets its copies go too (ui/pwa/install.ts). */
    'chats.oldRemoved': { params: void; result: Array<{ conversationId: string; chatRef?: string; before: number }> };
  }
}

// ------------------------------------------------------------------ added by B-047 D4 (publishing)

/**
 * Where an agent's final text went (the run item 'Answer' carries it as data.visibility): kept in
 * its run journal only, posted quietly (no unread, no notification) or posted with a notification.
 */
export type AnswerVisibility = 'internal' | 'silent' | 'notify';

export interface MessageMeta {
  /**
   * The run during which the runtime created this process row – a task anchor or approval to-do
   * the run caused, a status line of the turn, the agent's chat.send status update. The UI may fold
   * it into that run's steps. Message.runId stays the run's own output (its answer, its posts).
   */
  fromRun?: string;
  /** B-059 #74: on a run's answer – how many tool calls the run made (or `thought`: it only reasoned); the chat shows its line from the first frame. */
  steps?: number;
  thought?: boolean;
}

// ------------------------------------------------------------------ added by B-050 (equal chats, three levels, model tag)

/** How loud a message is (K4), both ways; stored as `priority` + `silent`, read through messageLevel() (quiet wins over important). */
export type MessageLevel = 'normal' | 'important' | 'silent';

export function messageLevel(m: Pick<Message, 'priority' | 'silent'>): MessageLevel {
  return m.silent ? 'silent' : m.priority === 'important' ? 'important' : 'normal';
}

export interface ConversationSettings {
  direct?: boolean; // K1: the default 1:1 of a pair (runtime/chat/direct.ts); runtime-only (clients never set it); held while both of the pair are active members
  directPair?: [string, string]; // K1: that pair, sorted ids (a mark without it: its two active members)
  ownOf?: string; // several CEOs: the one whose own chat with an agent this is – `human` the first CEO, `per_…` a later one (runtime/chat/own-pair.ts); runtime-only, never changed
}

/** K1: the two members whose default 1:1 this is – the stored pair, else (an older mark) its two active members; undefined when unmarked. */
export function directPair(settings: ConversationSettings, active: ReadonlyArray<{ memberId: string }>): readonly string[] | undefined {
  if (settings.direct !== true) return undefined;
  if (settings.directPair?.length === 2) return settings.directPair;
  return active.length === 2 ? active.map((member) => member.memberId).sort() : undefined;
}

export interface SendMessageInput {
  silent?: boolean; // quiet: lands in the history, wakes only @mentioned members, never unread or pushed
}

// ------------------------------------------------------------------ a run's step

/**
 * A run step as a value: a step label (shared/text/step-label.ts) – never a tool's input or output. `thought`: a
 * reasoning summary's headline; `running`: the call still runs (or the thought is still written); `failed`: the call failed.
 */
export interface LiveStep { kind: StepKind; verb: string; active: string; target: string; running?: true; failed?: true; thought?: true }

// ------------------------------------------------------------------ added by B-078 (sub-chats)

export interface ConversationSettings {
  /**
   * A sub-chat: the chat it sits under in the list (one level – the parent is never a sub-chat itself; checked by
   * runtime/chat/children.ts). Set by the person (chats.update) or an agent (chat.update). Rebuild tasks P6: the message threads that
   * also used it are plain sub-chats now (migration 119 dropped their anchorId).
   */
  parentId?: string;
  /** How long this chat keeps its messages; absent (a chat from before) or 'always': all of them (runtime/chat/keep.ts). */
  keep?: KeepTime;
  /** When `keep` was last changed – runtime only, never from a client. The first removal comes a day later. */
  keepSince?: number;
  /** A meeting made for one call, archived when it ends – runtime only. */
  temporary?: boolean;
  /** Where that call comes from – runtime only. */
  source?: AppCallSource;
}

/** Older messages go once a day, the last ten always stay. */
export type KeepTime = 'week' | 'month' | 'year' | 'always';
export const KEEP_TIMES: readonly KeepTime[] = ['week', 'month', 'year', 'always'];
