// The typed RPC contract: every method a client may call on the runtime.
// Owns: the Methods interface with the core methods (system, org, chats, tasks, knowledge, files –
// the S1 handler modules) and MethodName/ParamsOf/ResultOf. Every other area adds its methods by
// module augmentation in its own part: methods-<area>.ts next to this file (one per handler module,
// e.g. providers, security, devices, app, media, bridges, browser) or a shared/model file.
// Consumers import Methods and the helper types from here only; each layer's typecheck includes all
// of src/shared, so every part is seen. A new method goes into its area's part (or a new
// methods-<area>.ts its handler imports), not here – this file stays small.
// Handlers live in src/runtime/rpc/handlers/*, the typed client in src/ui/lib/rpc.ts.
// Naming: `<domain>.<verb>`, params are one object, results are plain data. Never: behaviour.

import type { Agent, AgentTemplate, Space } from '../model/org.ts';
import type { Attachment, Conversation, ConversationSettings, ConversationSummary, Member, Message, SendMessageInput } from '../model/chat.ts';
import type { UpcomingMeeting } from '../model/meeting.ts';
import type { CreateTaskInput, Task, TaskFilter, TaskView } from '../model/tasks.ts';
import type { KnowledgeItem, ModeInfo, ModeSaveInput, ModeSaveResult, SkillInfo } from '../model/knowledge.ts';
import type { AgentActivity, Run, RunItem } from '../model/runs.ts';
import type { FileRef, ResourceState, Settings, SettingsPatch, SystemInfo } from '../model/system.ts';
import type { OpenWork } from './events.ts';
import type { Topic } from './protocol.ts';
import type { RestoreStatus } from '../model/restore.ts';

// The parts split out of this file by area (23.10.); the result types consumers import from here
// are re-exported below.
import './methods-providers.ts';
import './methods-security.ts';
import './methods-security-mode.ts';
import './methods-texts.ts';
import './methods-cloud.ts';
import './methods-devices.ts';
import './methods-app.ts';
import './methods-voice-best.ts';
import './methods-media.ts';
import './methods-browser.ts';
import './methods-github.ts';

type Page<T> = { items: T[]; next?: string };

/** The last main-lane dispatch, redacted on the sending PC. */
export interface ContextPart { model: string; modelName?: string; engine: string; runId: string; at: number; boundary: 'http' | 'engine'; text: string; cut?: boolean }

export interface Methods {
  // ----------------------------------------------------------------- system
  'system.info': { params: void; result: SystemInfo };
  'system.resources': { params: void; result: ResourceState };
  /** A phone on its link also hears what the PC has of it (rpc/server.ts): the ids of its calls in work and how many events were sent to it. */
  'events.subscribe': { params: { topics: Topic[] }; result: { ok: true; open?: number[]; sent?: number } };
  'events.unsubscribe': { params: { topics: Topic[] }; result: { ok: true } };
  /** The Android To-do Bubble only needs the owner's preferred speech language. */
  'todos.speechLanguage': { params: void; result: { language: string | null } };
  'settings.get': { params: void; result: Settings };
  'settings.update': { params: SettingsPatch; result: Settings };
  /** 16.11.2026: Settings › Security's change log – who changed the security mode, a switch or a topic text, when, old → new (newest first). */
  'settings.securityLog': { params: void; result: import('../model/security-log.ts').SecurityChange[] };
  /** The person just opened the app (a page's first paint, or back to the front): a quiet moment for one offer (runtime/offers/offers.ts). */
  'ui.opened': { params: void; result: { ok: true } };
  'ui.state': { params: void | { boundDrafts?: boolean }; result: { drafts: Record<string, string>; draftRefs?: Record<string, string>; secretDrafts?: Record<string, string[]>; draftFiles?: Record<string, Attachment[]>; lastConversationId?: string } };
  'ui.saveDraft': { params: { conversationId: string; chatRef?: string; text: string; attachments?: Attachment[]; secrets?: string[] }; result: { ok: true } };
  /** Added for the desktop updater (package B): may the app restart now without losing work? */
  'system.restartReadiness': { params: void; result: { ready: boolean; reasons: string[]; personBusy: boolean } };
  /** Main only: what keeps this company awake (runtime/compose/rest-readiness.ts); `awake`: "Keep this PC awake" is on. */
  'system.restReadiness': { params: { still?: boolean } | void; result: { busy: readonly string[]; next: number | null; mark: string; awake: boolean } };
  /**
   * Added for the desktop updater (package B): pause new wakes, checkpoint runs, flush WAL before
   * quitAndInstall. `cancel: true` resumes when the restart did not happen after all. B-080: `to` – the version the
   * update brings; the next start says whether it landed (system/install-record.ts). 16.11.2026: main's own link only (every
   * other caller gets 'forbidden' and the pointer to system.install); a pause no restart follows ends by itself after
   * 2 minutes, and a shutdown closes it first (compose/restart-pause.ts).
   */
  'system.prepareRestart': { params: { cancel?: boolean; to?: string } | void; result: { ok: true } };
  /**
   * B-080: installs the Autark build `installer` (the Setup .exe of `npm run package`, an AppImage on Linux) on this PC the
   * way an update installs: every running turn ends cleanly, the installer runs, the new version starts and says at its
   * start whether it landed. 'unavailable' headless and on macOS. Owner scope (also `npm run wf -- call system.install`).
   */
  'system.install': { params: { installer: string }; result: { ok: true; from: string; to?: string } };
  'system.update': { params: { device?: string }; result: import('../model/devices.ts').UpdateAnswer }; // 19.11.2026: this PC's Update button, or (device) a linked own PC's – what its updater said (E4). Owner scope.
  /** Added by R4 contracts: consistent copy of the database + blobs into `dir` (default chosen by the runtime). Owner scope. */
  'system.backup': { params: { dir?: string } | void; result: { path: string; bytes: number } };
  /** Opens a backup as a new company beside this one, which stays as it is (portability/new-company.ts); its id. Owner scope. */
  'system.restore': { params: { path: string }; result: { ok: true; id: string } };
  'system.restoreStatus': { params: void; result: RestoreStatus }; // MM7: the backup it was opened from, canRestart. Owner scope.
  'system.restartRuntime': { params: void; result: { ok: true } }; // MM7: the host restarts the runtime; 'unavailable' headless. Owner scope.

  // ----------------------------------------------------------------- org
  'spaces.list': { params: { includeArchived?: boolean } | void; result: Space[] };
  'spaces.save': { params: Partial<Space> & { name: string }; result: Space };
  'spaces.archive': { params: { id: string }; result: { ok: true } };
  'agents.list': { params: { includeArchived?: boolean } | void; result: Agent[] };
  'agents.get': { params: { id: string }; result: Agent };
  /** The agent's instructions: its SYSTEM.md as it is now ('' without one) – the agent page reads them here, no list carries them. */
  'agents.instructions': { params: { id: string }; result: { text: string } };
  /** Latest request; the profile only needs its model. */
  'agents.context': { params: { id: string; summary?: boolean }; result: { parts: ContextPart[] } };
  'agents.templates': { params: void; result: AgentTemplate[] };
  'agents.create': { params: { name?: string; template?: string; role?: string; managerId?: string; spaceId?: string; instructions?: string; mode?: string; home?: string }; result: Agent };
  'agents.update': { params: { id: string; patch: Partial<Pick<Agent, 'name' | 'role' | 'avatar' | 'mode' | 'skills' | 'modelPolicy' | 'team' | 'deviceId' | 'voice'>> & { /** The whole new SYSTEM.md. */ instructions?: string; /** null: in no space. */ spaceId?: string | null; /** null: no manager (the top of the org). */ managerId?: string | null; /** Pause ('paused') or Resume ('idle') – the runtime's own statuses are refused. */ status?: 'paused' | 'idle' }; /** Wave 3: the instructions an editor started from – changed meanwhile (SYSTEM.md, another edit) = 'conflict'. */ base?: { instructions: string } }; result: Agent };
  /** 3.4.24: asks the agent for a new portrait – one task for it (the skill page team/portrait), made now, a fresh one at every call. */
  'agents.newPortrait': { params: { id: string }; result: { taskId: string } };
  'agents.archive': { params: { id: string }; result: { ok: true } };
  /** O6: brings an archived agent back (under its old manager while active, else the person). */
  'agents.restore': { params: { id: string }; result: Agent };
  /** 3.4.24: the voices this company's calls can speak (shared/model/voice-catalog.ts), each with the names of the agents that have it now. */
  'agents.voices': { params: void; result: Array<{ id: string; label: string; tone: 'low' | 'high'; provider: 'openai' | 'google'; takenBy: string[] }> };
  'agents.activity': { params: void; result: AgentActivity[] };
  /** 24.12.2026: this connection follows the running work – the whole list (`active`, `open`) and its number, then activity.changed
   *  with the next ones; {on: false} while nobody sees the page. `keep` renews it: only the last number comes back while it still runs. */
  'agents.follow': { params: { on: boolean; keep?: boolean }; result: { n: number; active?: AgentActivity[]; open?: OpenWork[] } };
  'agents.runs': { params: { id: string; limit?: number }; result: Run[] };
  'runs.items': { params: { runId: string }; result: RunItem[] };
  'runs.cancel': { params: { runId: string; agentId?: string; chatId?: string }; result: { ok: true } };

  // ----------------------------------------------------------------- chats
  'chats.list': { params: { includeHidden?: boolean; search?: string; rooms?: boolean; chatRef?: string } | void; result: ConversationSummary[] }; // rooms: also the newest tasks' rooms agents share (ConversationSummary.shared)
  'chats.get': { params: { id: string }; result: ConversationSummary };
  'chats.create': { params: { title?: string; agentIds: string[]; spaceId?: string; firstMessage?: string; people?: string[]; room?: true; access?: 'company' | 'restricted'; roomEntry?: 'open' | 'ask'; roomMatching?: boolean; outsideLink?: string; when?: { start: number; end: number } }; result: Conversation }; // people (F-52): person ids; room: a meeting, outsideLink: its own Meet, Teams or Zoom link; when: a meeting's time
  'meetings.reschedule': { params: { id: string; chatRef?: string; when: { start: number; end: number } | null }; result: { ok: true } }; // a member's own meeting; null clears its time
  'meetings.upcoming': { params: { limit?: number; until?: number } | undefined; result: { meetings: UpcomingMeeting[] } }; // meetings with a time that has not ended, soonest first, only what the caller may see
  'chats.update': { params: { id: string; chatRef?: string; title?: string; pinned?: boolean; settings?: Partial<ConversationSettings>; when?: { start: number; end: number } | null }; result: Conversation }; // when: a meeting's time, null takes it off
  'chats.members': { params: { id: string; add?: string[]; remove?: string[]; lead?: string }; result: Member[] };
  'chats.archive': { params: { id: string }; result: { ok: true } };
  'chats.delete': { params: { id: string }; result: { ok: true } };
  /** Up to `seq` – or, from a phone that reads its local store (its seqs are its own), up to the line `messageId` (phone-local 02.12.2026). */
  'chats.markRead': { params: { id: string; chatRef?: string; seq?: number; messageId?: string }; result: { ok: true } };
  'chats.search': { params: { text: string; conversationId?: string; limit?: number; sidebar?: boolean }; result: Array<{ message: Message; conversationTitle: string; snippet: string }> };
  'chats.direct': { params: { memberId: string }; result: ConversationSummary }; // B-050 K1: the caller's default 1:1 with memberId (agent, person or the owner), created on first open
  'chats.export': { params: { conversationIds: string[]; dir?: string }; result: { dir: string; chats: number; messages: number; files: number } }; // B-050 K8 (b): chat folders and their files
  /** The newest page, or the one before `beforeSeq` – or, from a phone that reads its local store, before the line `before` (its id). */
  'messages.list': { params: { conversationId: string; chatRef?: string; beforeSeq?: number; before?: string; limit?: number }; result: Message[] };
  'messages.send': { params: SendMessageInput; result: Message };
  'messages.edit': { params: { id: string; body: string }; result: Message };
  'messages.delete': { params: { id: string }; result: { ok: true } };
  'messages.stop': { params: { conversationId: string; agentId?: string }; result: { ok: true; offline?: string[] } }; // offline: PCs that are off and stop once they are back
  'messages.retry': { params: { messageId: string }; result: { ok: true } };
  'blocks.answer': { params: { messageId: string; blockIndex: number; answer: unknown; clientId?: string }; result: { ok: true; taskId?: string; task?: TaskView } };
  'blocks.state': { params: { messageId: string; blockIndex: number; state?: unknown }; result: { state: unknown } };
  /** Added by package B: raw HTML of an ```app fence, served by main at wf-sandbox://app/<messageId>/<blockIndex>. */
  'blocks.appHtml': { params: { messageId: string; blockIndex: number }; result: { html: string } };
  /**
   * Added by package C2: an event from a sandboxed ```app (wf.send → name/data; wf.prompt → name
   * 'prompt', data {text}). Delivered to the authoring agent as `[ui-event …] (from mini-app)`;
   * never counts as consent or an approval. The host rate-limits before calling.
   */
  'blocks.event': { params: { messageId: string; blockIndex: number; name: string; data?: unknown }; result: { ok: true } };
  /**
   * Added by R3 group D: the PWA frame path of an ```app fence
   * (`/sandbox/app?m=…&i=…&e=<expiresAt>&t=<HMAC>`), valid for 10 minutes and until the runtime
   * restarts. `expiresAt` is runtime time. The desktop uses wf-sandbox:// instead.
   */
  'blocks.sandboxUrl': { params: { messageId: string; blockIndex: number }; result: { url: string; expiresAt: number } };
  /** identity-sync P8: the sandbox document of an ```app fence and its policy, for a phone that frames it from its own origin. */
  'blocks.sandboxDoc': { params: { messageId: string; blockIndex: number }; result: { html: string; policy: string } };

  // ----------------------------------------------------------------- tasks
  'tasks.list': { params: TaskFilter | void; result: TaskView[] };
  'tasks.get': { params: { id: string }; result: TaskView };
  /** `to`: an agent id, 'human', a colleague's per_… id, 'team' (stored at once, Autark places it right after) or 'me' (default). No conversationId = a chat-free task. */
  'tasks.create': { params: Omit<CreateTaskInput, 'origin' | 'spaceId' | 'files' | 'assigneeKind' | 'assigneeId'> & { to?: string }; result: TaskView };
  /** `status` 'open': resume a paused task or reopen a finished one (a to-do of a closed quest only with its quest); `at`/`minutes` its time and `parentId` its quest (null clears). */
  'tasks.update': { params: { id: string; rev?: number; patch: Partial<Pick<Task, 'title' | 'notes' | 'priority' | 'doneWhen' | 'dependsOn' | 'sort' | 'private' | 'kind'>> & { at?: number | null; minutes?: number | null; parentId?: string | null; status?: 'open' } }; result: TaskView };
  /** Gives the task to `to` (as tasks.create); the receiver hears at once, the giver hears how it ends. */
  'tasks.give': { params: { id: string; to: string; note?: string }; result: TaskView };
  /** Ends a task: done (default; a to-do with a widget is answered) or dropped. */
  'tasks.finish': { params: { id: string; status?: 'done' | 'dropped'; answer?: unknown; note?: string; clientId?: string }; result: TaskView };
  'tasks.delete': { params: { id: string }; result: { ok: true } };
  /** Puts back the files the task overwrote through files.write (kept 7 days); one line per file. */
  'tasks.undoFiles': { params: { id: string }; result: { ok: boolean; text: string } };
  /** Human to-dos: open tasks assigned to the human, across all chats. */
  'todos.list': { params: { limit?: number } | void; result: TaskView[] };
  /** F03: snooze a to-do (by id or its chat block) for `minutes` or until a time (epoch ms). */
  'todos.snooze': { params: { id?: string; messageId?: string; blockIndex?: number; minutes?: number; until?: number }; result: TaskView };
  'todos.stopRepeating': { params: { id: string }; result: TaskView };
  /** "Can't do this…": the person declines a to-do (dropped with the reason; its author is woken). Not for host approvals. */
  'todos.decline': { params: { id: string; reason?: string; clientId?: string }; result: TaskView };
  /** F06: removes a to-do the person added (agents' to-dos are declined instead). */
  'todos.remove': { params: { id: string }; result: { ok: true } };
  /** `all`: the paused and ended ones too – the default for the person; an agent's own `wf` gets the running ones unless it asks (owner 21.11.2026). */

  // ----------------------------------------------------------------- knowledge, skills, modes
  /** `kinds` (CTX5): several kinds at once. B-044: `before` = saved before ("Older than"); the first page names the kinds stored at all (`kinds`). */
  'knowledge.list': { params: { scope?: string; scopeId?: string; kind?: string; kinds?: string[]; pinned?: boolean; cursor?: string; limit?: number; before?: number }; result: Page<KnowledgeItem> };
  'skills.list': { params: { every?: boolean } | void; result: SkillInfo[] }; // every: one row per copy, not per name (Settings › Skills & memory)
  /** One copy's text by its SkillInfo.id – Settings › Skills where no file tab opens SKILL.md (the phone); read-only. */
  'skills.open': { params: { id: string }; result: { info: SkillInfo; body: string } };
  /** `modes` (CTX4): modes whose skill index lists the skill ([] = every mode); absent keeps the current ones. */
  'skills.save': { params: { name: string; description: string; body: string; ownerAgentId?: string; modes?: string[] }; result: SkillInfo };
  'skills.delete': { params: { name: string }; result: { ok: true } };
  'modes.list': { params: void; result: ModeInfo[] };
  /** CTX8, owner only: save a mode of your own (left-out fields keep the mode's or `from`'s values) / delete it (`restored`: the built-in is back). */
  'modes.save': { params: ModeSaveInput; result: ModeSaveResult };
  'modes.delete': { params: { key: string }; result: { ok: true; restored: boolean } };

  // ----------------------------------------------------------------- files
  'files.upload': { params: { name: string; mime?: string; dataBase64: string }; result: FileRef };
  /**
   * Added by package C2: chunked upload for recordings/large files (chunks ≤ 4 MB, base64).
   * Chunks of one `uploadId` (prefix 'up') arrive in `index` order; the call with `final: true`
   * stores the joined bytes and returns the FileRef. Intermediate calls return `{ received }`.
   * `size`: the whole file's bytes, so that a PC without the room for it says so at the first chunk, which may be empty (SessionInfo.anySizeUpload).
   */
  'files.uploadChunk': { params: { uploadId: string; index: number; dataBase64: string; final?: boolean; name: string; mime?: string; size?: number; conversationId?: string; chatRef?: string }; result: { received: number; file?: FileRef } }; // conversationId: a person's upload into their chat (F-52)
  'files.uploadPath': { params: { path: string; device?: string; conversationId?: string; chatRef?: string }; result: FileRef }; // the owner and the phone ('manage'); B-076 `device`: a linked PC's file
  'files.get': { params: { id: string }; result: FileRef };
  'files.read': { params: { id: string; maxBytes?: number }; result: { dataBase64: string; mime: string } };
  /** identity-sync P8: a stored file's bytes at `offset` (at most 1 MiB, base64) with the whole size – a phone reads big files in pieces. */
  'files.piece': { params: { id: string; offset?: number }; result: { data: string; size: number; mime: string } };
  'files.open': { params: { id: string; reveal?: boolean }; result: { ok: true } }; // owner scope
  'files.print': { params: { id: string }; result: FileRef }; // 09.12.2026 (22.4.6): a stored HTML page (≤ 2 MB) as its A4 PDF (the one print path, host.printPdf), stored under its name; owner scope on a secure transport
  /** Added by package C2: open a deliverable by its workspace path (`file` block: Open / Show in folder). Owner scope. */
  'files.openPath': { params: { path: string; reveal?: boolean; anywhere?: boolean }; result: { ok: true } }; // anywhere: outside the workspace and data folder too (the file tab)
}

export type MethodName = keyof Methods;
export type ParamsOf<M extends MethodName> = Methods[M]['params'];
export type ResultOf<M extends MethodName> = Methods[M]['result'];

export type { SessionInfo } from './methods-devices.ts';
