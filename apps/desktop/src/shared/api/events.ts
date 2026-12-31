// Events the runtime pushes to subscribed clients (and that runtime modules publish on the
// in-process bus). Owns: event names → payload types and which topic carries them.
// Never: sends full state snapshots for small changes – events are deltas. Who works for a chat travels in its
// summary (ConversationSummary.live, conversation.upserted – runtime/chat/live.ts).
// 04.12.2026: agent.activity also carries `open` – who stopped with work open (OpenWork, derived in runtime/idle/presence.ts).

import type { Agent, Space } from '../model/org.ts';
import type { ConversationSummary, Message } from '../model/chat.ts';
import type { TaskView } from '../model/tasks.ts';
import type { Account, CliInstalling, ModelInfo, UsageSummary } from '../model/providers.ts';
import type { Device, PwaState } from '../model/devices.ts';
import type { AgentActivity, Run, RunItem } from '../model/runs.ts';
import type { RunChanges } from '../model/run-changes.ts';
import type { Settings, UpdateState } from '../model/system.ts';
import type { KnowledgeItem } from '../model/knowledge.ts';
import type { MediaInfo } from '../model/media.ts';
import type { ComputerActivityState } from '../model/computer.ts';
import type { MoonMarks } from '../model/moon-marks.ts';
import type { MoonwalkState } from '../model/moonwalk.ts';
import type { WorkStopState } from '../model/work-stop.ts';
import type { BrowserFrame, BrowserViewState } from '../model/browser.ts';
import type { PointerState } from '../model/pointers.ts'; // B-055
import type { CalendarEvent } from '../model/calendar.ts';
import type { LiveCall, PhoneRing } from '../model/call.ts'; // B-081
import type { Topic } from './protocol.ts';

/**
 * 08.12.2026: due work no account can run now (runtime/agents/dispatch-gate.ts): `why` in words, `taskIds` the tasks that due
 * work is on (none: only chat lines wait), `until` when an account is free again by itself, `paid` only the paid-use lock keeps it,
 * 09.12.2026 `busy` a model IS set up and only pauses for a few minutes after an error (slow or overloaded) – not "no model" (task 3.4.32);
 * `notRunning` the name of a model server on this PC (Ollama …) that does not answer – the person starts it, no model to set up.
 */
export interface HeldWork { why: string; taskIds: string[]; until?: number; paid?: true; busy?: true; notRunning?: string; keyRefused?: { accountId: string; name: string; auth: 'api_key' | 'env' } }

/** An agent not running that has work open (04.12.2026): `open` its open tasks, `held` why its work waits for an AI model. */
export interface OpenWork { agentId: string; open: number; held?: HeldWork }

export interface EventMap {
  // chats / messages
  'conversation.upserted': ConversationSummary;
  /** Chats that changed together by the sync with another device, in one go; each follows as conversation.upserted too (runtime/devices/sync/chat-hold.ts). */
  'chats.loaded': { chats: ConversationSummary[] };
  /** This device is catching up on its chats: the list changes when they are here (topic: chats; the last one goes to every new subscriber). */
  'chats.loading': { loading: boolean };
  'conversation.removed': { id: string; chatRef?: string };
  'message.created': Message & { chatRef?: string };
  'message.updated': Message & { chatRef?: string };
  'message.removed': { id: string; conversationId: string; chatRef?: string };
  /** The chat's messages from before this time went at the daily clean-up (runtime/chat/old-lines.ts). */
  'messages.oldRemoved': { conversationId: string; chatRef?: string; before: number };
  /** B-081: the ringing and running calls changed (shared/model/call.ts LiveCall; topic 'chats': every device of the person). */
  'calls.live': { calls: LiveCall[] };
  /** 1.1.33: the person took calls out of the Calls page's list, here or on another PC of theirs: read calls.recent again (topic 'chats'). */
  'calls.cleared': Record<string, never>;
  // tasks
  'task.upserted': TaskView;
  'task.removed': { id: string; conversationId?: string }; // no conversationId: a chat-free task (B-054)
  /** The unsent task line left from when page and bubble shared one was emptied (shared/model/task-draft.ts): ids only, read it with tasks.draft (topic system – the one the phone's app holds; never a person of the organisation). */
  'task.draft': { store: string; rev: number; save: string };
  /** Runtime only: a colleague (per_…) is told about a task – given to them, due, or ended after they gave it (runtime/tasks/give.ts tell → pwa/person-push.ts). */
  'person.notice': { personId: string; kind: 'todo' | 'blocker' | 'important' | 'done' | 'reply' | 'info'; title: string; body: string; taskId?: string; conversationId?: string; notDevice?: string; route?: string; tag?: string; silent?: boolean; clear?: string };
  /** B-041 (shared/model/calendar.ts): a calendar row of a member was created or changed (topic 'tasks', 'todo' devices). */
  'calendar.upserted': CalendarEvent;
  /** B-041: a calendar row went (ids only; topic 'tasks', 'todo' devices); `sourceId`: it was one of a connected calendar. */
  'calendar.removed': { id: string; ownerId: string; taskId?: string; sourceId?: string; meetingId?: string };
  /** B-041: a member's connected calendars changed – read them with calendar.sources (topic 'system', owner only). */
  'calendar.sources': { ownerId: string };
  /** A connector was added, changed (status, tools) or removed – read them with apps.list
   *  (topic 'system', secure Settings devices; `id` the connector that changed). */
  'apps.changed': { id: string };
  /** 2.1.107: a cloud machine's record or one of its jobs changed – read them with cloud.list (topic 'system'; an id only). */
  'cloud.changed': { id: string };
  /** A command changed state. No job data here: the person's view reads jobs.list over a secure link. */
  'jobs.changed': Record<string, never>;
  /** A skill was saved or deleted (skills are plain SKILL.md folders); topic 'system' (owner). */
  'skills.changed': { name?: string };
  // org
  /** The agent without its instructions (SYSTEM.md: agents.instructions; a change there is 'agentCore.changed'). A new step
   *  note alone is no agent.upserted. */
  'agent.upserted': Agent;
  'agent.removed': { id: string };
  'agent.request': { id: string };
  /** `open` (04.12.2026): the agents stopped with work open – not running, with open tasks
   *  (runtime/idle/presence.ts; only the owner's windows and phones get it). */
  'agent.activity': { active: AgentActivity[]; open?: OpenWork[] };
  /** 24.12.2026: what changed in that list since `n - 1`, instead of agent.activity, for a client that asked agents.follow
   *  (rpc/follow-runs.ts); `open` whole when it changed. The RPC server sends it, nothing publishes it on the bus. */
  'activity.changed': { n: number; open?: OpenWork[] } & RunChanges;
  'space.upserted': Space;
  'run.upserted': Run;
  'run.item': RunItem;
  // providers
  'account.upserted': Account;
  /** `twinOf`: the row was the same login as that one and went on this PC only (accounts/twins.ts). */
  'account.removed': { id: string; twinOf?: string };
  /** AF-024 (Autark-Plus #24): an agent's own sign-in ended with its refusal (Gemini CLI: Google no longer serves personal accounts). */
  'account.sign_in_failed': { id: string; message: string };
  /** Task 2.1.101: a plan's program is being fetched into a phone's Linux (accounts/phone-install.ts). */
  'account.installing': CliInstalling;
  'usage.updated': UsageSummary[];
  'models.updated': ModelInfo[];
  // system
  'settings.updated': Settings;
  'device.upserted': Device;
  /** A user or device entry changed here or arrived by sync (runtime/numbers). */
  'numbers.changed': { list: 'users' | 'devices'; n: number };
  /** Runtime only (rpc/scopes.ts): a new link to a PC is in use, also one that took over without an offline between (devices/mesh.ts attach). */
  'link.up': { deviceId: string };
  /** Runtime only (rpc/scopes.ts): a model call of the agent has had more of the chat – the PCs linked to the one that runs it hear of it (devices/sync/notices.ts). */
  'chat.had': { conversationId: string; agentId: string };
  /** Runtime only (rpc/scopes.ts): a person was made a CEO or is one no longer, decided on this device (people/service.ts) – the company passes it on (company/role-words.ts). */
  'person.role': { id: string; role: 'ceo' | 'member' };
  /** To a phone itself (devices/phones/link.ts), never on the bus: it has another way to this PC; what went over the way before may be lost. */
  'link.way': Record<string, never>;
  'pwa.updated': PwaState;
  'update.state': UpdateState; // forwarded from main (updater lives in main)
  /** F03 (16.11.2026): how the desktop broker's setup stands (main/broker-setup.ts, forwarded from main; 'later': the
   *  person chose Later in Autark's dialog; 'unanswered': the Windows prompt got no answer in time, 02.12.2026; 'other-user': it serves another Windows user of this PC, 03.12.2026); the computer
   *  tools say it while the secure desktop is out of reach (runtime/computer/broker.ts). */
  'broker.setup': { state: 'installed' | 'later' | 'declined' | 'unanswered' | 'failed' | 'other-user'; code?: number; script: string };
  'knowledge.upserted': KnowledgeItem;
  /** CTX5: items forgotten permanently – every version of the forgotten item's correction chain (topic: system). */
  'knowledge.removed': { ids: string[] };
  /** CTX8: a user mode was saved or deleted – cached modes.list copies are stale (topic: system, 'chat' devices). */
  'modes.changed': { key: string };
  // added by R4 contracts
  /** A media row was created or changed (topic: its chat, or 'chats' when not linked to one). */
  'media.upserted': MediaInfo;
  /** Something that deserves the human's attention (UI decides toast vs OS notification); 'call': an agent rings (the window
   *  shows its own call notice from calls.live; the Android app shows an incoming call notice, and the same kind with
   *  `call.until` already past ends that notice wherever the ring was answered, declined or missed).
   *  `toast` (C3): the runtime's decision for the in-window toast (the chat's notification level; the runtime always sends it).
   *  `route`: the in-app place a tap opens; `tag` + `closeAfterMs`: the notice's own tag, replaced not stacked, closed after that
   *  long (the due notice, runtime/notify/due.ts). */
  'notify': {
    kind: 'todo' | 'blocker' | 'important' | 'done' | 'reply' | 'info' | 'call'; title: string; body: string; conversationId?: string; taskId?: string; toast?: boolean;
    /** The lasting reference of `conversationId` (shared/model/chat-ref.ts): a reply from the notice names it (messages.send). */
    chatRef?: string;
    roomPublished?: string;
    silent?: boolean;
    /** A ring (B-081); Calls rebuilt (DESIGN 07.12.2026 §5.7): alert – how loud a phone `devices` cannot place may ring (the agent's wish capped by the night, ring.ts); devices – the devices it rings, each with its loudness (absent: every device); with – the other agents in the ring. */
    call?: PhoneRing; route?: string; tag?: string; closeAfterMs?: number;
    /** A one-tap ask's answers: the Android app shows them as buttons, a tap answers the to-do (tasks.finish). */
    buttons?: string[];
    /** Only for PC windows ('pc') or only for phones ('phone'; a phone's copy held while the person is at the PC, notify/service.ts); absent: all. */
    to?: 'pc' | 'phone';
    /** The settings, the chat's level and quiet hours let it interrupt (notify/service.ts): on false the phone apps show no notice; absent (a ring, a clear, an older PC): they decide without it. */
    push?: boolean;
    /** The chat (`conversationId`) or to-do (`taskId`) was read or handled elsewhere: the phone's app closes its notice (runtime/pwa/read-clear.ts).
     *  With `tag` the windows drop the toast under it too: a request to join that ended, its id as `taskId` (runtime/devices/join-notices.ts). */
    clear?: boolean;
    /** This device gets no copy (the phone that itself has the call). */
    notDevice?: string;
    /** Only this device gets it (the phone a person's own Moonwalk job worked on). */
    onlyDevice?: string;
  };
  /** MP7: agents' computer use on this PC (at most one per second) and the person's Stop/Resume (topic: system). */
  'computer.activity': ComputerActivityState;
  /** The Moonwalk jobs at work on this PC with their step, and how the person's own ended (at most four per second; topic: system). */
  'moonwalk.state': MoonwalkState;
  /** What Moonwalk writes and draws over this PC's screen now (shared/model/moon-marks.ts; topic: system, owner). */
  'moonwalk.marks': MoonMarks;
  /** 21.10. 17:09: the person's emergency stop of all agent work on this PC and its Resume (topic: system). */
  'work.state': WorkStopState;
  /** MP8: live view of an agent's browser – its state, and frames (at most 2 per second, only while watched; topic browser:<agentId>, owner). */
  'browser.view': BrowserViewState;
  'browser.frame': BrowserFrame;
  /** MP8: which agents have a browser open on this PC changed (topic: system, owner). */
  'browser.sessions': { open: string[] };
  /** B-055: the named pointers of one surface changed (shared/model/pointers.ts; at most one per surface every 100 ms; topic: system, owner). */
  'pointers.changed': PointerState;
}

export type EventName = keyof EventMap;

/** Which topic carries an event (with optional id suffix). */
export function topicOf(event: EventName, data: unknown): Topic {
  const value = data as { conversationId?: string; agentId?: string; id?: string };
  switch (event) {
    case 'message.created':
    case 'message.updated':
    case 'message.removed':
    case 'messages.oldRemoved':
    case 'notes.updated': // wave 3: a new version of the chat's shared notes (shared/model/notes.ts)
    case 'calls.state': // calls rebuilt (P2): a call's live state goes to its chat's readers (shared/model/call-live.ts)
      return `chat:${value.conversationId ?? ''}`;
    case 'conversation.upserted':
    case 'chats.loaded':
    case 'chats.loading':
    case 'conversation.removed':
    case 'calls.live': // B-081: rings and running calls reach every chat-capable device
    case 'calls.cleared':
    case 'calls.voiceControl': // calls rebuilt P4b: a live voice's stop reaches the device whose media leg holds the call (it checks the callId)
    case 'calls.startPhoneScreen':
    case 'calls.look': // call.look: only the device it names answers (shared/model/call-share.ts)
      return 'chats';
    case 'media.upserted':
      return value.conversationId ? `chat:${value.conversationId}` : 'chats';
    case 'task.upserted':
    case 'task.removed':
    case 'calendar.upserted': // B-041: calendar rows (calendar.list is 'todo')
    case 'calendar.removed':
      return 'tasks';
    case 'agent.upserted':
    case 'agent.request':
    case 'agent.removed':
    case 'agent.activity':
    case 'activity.changed':
    case 'space.upserted':
    case 'person.upserted': // F-52: people of the organisation (shared/model/people.ts)
    case 'person.removed': // F14: one who never joined left for good
      return 'org';
    case 'run.upserted':
    case 'split.upserted': // B-057: a split group of that agent (shared/model/splits.ts)
      return `runs:${(data as { agentId?: string }).agentId ?? ''}`;
    case 'browser.view':
    case 'browser.frame':
      return `browser:${value.agentId ?? ''}`;
    case 'run.item':
      return 'org'; // run items are also delivered on runs:<agentId> by the server (it knows the run)
    case 'account.upserted':
    case 'account.removed':
    case 'account.sign_in_failed':
    case 'account.installing':
    case 'usage.updated':
    case 'models.updated':
      return 'providers';
    case 'calendar.sources': // B-041: connected calendars (an owner id only) – the owner and a secure 'settings' device (rpc/scopes.ts)
    case 'apps.changed': // Connector state carries an id only; safe Settings devices may refresh their redacted list.
      return 'system';
    default:
      return 'system';
  }
}
