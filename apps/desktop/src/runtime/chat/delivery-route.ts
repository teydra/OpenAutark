// Routing of a committed text message for chat/delivery.ts: which agents it wakes, steers or reaches in their running
// turn, the loop guards and the hand-over of a paused chat to its lead. The author is never woken by its own line, and an
// agent that left a call not by what is said there (calls/live/deaf-agents.ts).
//  0. an AGENT's line wakes only the agents it @names (in a room of two the other member), into a running turn too;
//     everyone else reads it at their next own turn. Rules 1–5 are for people's lines:
//  1. an @mention wakes exactly the mentioned agents;
//  2. an important line reaches EVERY agent of the chat – a running turn at its next step, else a wake;
//  3. a normal line without @mention in a chat with two or more agents wakes the top agents (group-wake.ts) with a
//     note that it is for the one whose matter it is (no addressed mark); a person's such line nudges the lead once
//     after 5 minutes unless an agent wrote there first (nudgeLater);
//  4. in a chat with one agent that agent is woken; 5. a quiet line wakes only who it @mentions.
// Running agents of a group hear a person's un-quiet line at their next step (hearAll); 'mentions' agents only their
// mentions. Agents talking without a person, task progress or work between lines end in the loop guard
// (loop-guard.ts); an @mention of a colleague or a line from a turn that did work (journalWorked) always wakes and ends
// the pause. A plugin's line (a program, not a person) wakes whom it addresses like any outside line, but is never
// urgent to an agent, and plugin-guard.ts ends an endless exchange with it. A wake handed over from another PC is
// delivered like a local line (deliverHandedOver). In a task's room
// every wake carries a task (the woken agent's own there, else the room's), and a person's line without @mention is the
// task owner's (else the room's lead); a line of the one a task waits on wakes its owner with that task.
// Owns: those routing steps and the guards' counters. Never: notifies the person, decides importance, asks a model, or
// writes messages other than the guard's status lines.

import type { WakeInitiatorEvidence, RuntimeServices } from '../contracts.ts';
import { messageLevel, type Member, type Message } from '../../shared/model/chat.ts';
import { waitIn } from '../tasks/transitions.ts';
import { isTaskRoom, taskInRoom, taskRoomState } from '../tasks/thread.ts';
import { markAddressed } from './addressed.ts'; // privacy fix 15.11.2026: which person's lines reached whom
import { isDirect } from './direct.ts';
import { LoopGuard, type LoopGuardOptions } from './loop-guard.ts';
import { PLUGIN_ACCOUNT, pluginAccount } from './plugin-account.ts';
import { PLUGIN_LIMITS, PluginGuard } from './plugin-guard.ts';
import { externalMemberLabel, isPluginAuthor, pluginLimitKey, pluginOwner } from '../../shared/model/external-contacts.ts';
import { isPersonMention } from './mentions.ts';
import { GROUP_NOTE, NUDGE_MS, nudgeKey, nudgeNote, reminderHolder, topAgents } from './group-wake.ts';
import { replyModeOf, replyModeSplit } from './reply-modes.ts';
import type { RunItem, WakeReason } from '../../shared/model/runs.ts';
import type { ActionCategory } from '../tools/types.ts';
import { effectful } from '../agents/turn-types.ts';
import { isPauseLine, pauseTeam } from './line-pause.ts';
import { goOn } from '../agents/team-rest.ts';
import { deafAgents } from '../calls/live/deaf-agents.ts';
import { callHub } from '../calls/live/hub-of.ts';


export type DeliveryDeps = Pick<RuntimeServices, 'chats' | 'wakes' | 'clock' | 'db'>
  & Partial<Pick<RuntimeServices, 'org' | 'dispatcher' | 'notifications' | 'log' | 'tasks' | 'runs' | 'tools' | 'bus' | 'people' | 'numbers'>>; // people (F-52): colleagues' names; numbers: whose own chat (own-pair.ts); runs/tools (B-080): chat/delivery-route.ts

/** Coalesce key of the normal message wake of a chat. */
export const chatWakeKey = (conversationId: string) => `chat:${conversationId}`;

/** How a routed message reaches agents: urgently (important) or not. */
interface Urgency { urgent?: boolean }

export class DeliveryRouter {
  private readonly s: DeliveryDeps;
  private readonly guard: LoopGuard;
  private readonly plugins = new PluginGuard();

  constructor(deps: DeliveryDeps, options: LoopGuardOptions = {}) {
    this.s = deps;
    this.guard = new LoopGuard(options);
  }

  /** Real task progress breaks agent ping-pong. */
  progress(conversationId: string): void {
    this.guard.reset(conversationId);
    this.plugins.progress(conversationId);
  }

  /**
   * Counts an agent-like line in the loop guard; false (after the guard's status line) when agents' wakes are paused in
   * that chat. B-080: a line that @mentions a colleague (`addressed`) or carries work (journalWorked) counts for the
   * rate and ends a back-and-forth pause (loop-guard.ts).
   */
  agentLine(message: Message, addressed = false): boolean {
    // Audit 7-1.3 (20.12.2026): in a live call agents answer the people speaking – the call is the work between the lines,
    // so its lines never count as a back-and-forth (the rate cap still holds).
    const live = addressed || this.inCall(message.conversationId) || this.worked(message);
    const verdict = this.guard.agentMessage(message.conversationId, message.authorId, message.createdAt, live);
    if (verdict === 'ok') return true;
    this.pauseLine(message, verdict);
    return false;
  }

  /**
   * Counts a plugin's line that would wake an agent (plugin-guard.ts); false when its lines wake nobody here for now. While the
   * plugin's account rests (plugin-account.ts) none does in any chat, and none counts here.
   */
  private pluginLine(message: Message): boolean {
    const account = pluginAccount(this.s);
    const plugin = pluginLimitKey(message.authorId);
    const full = account.full(plugin, this.s.clock.now());
    if (full) {
      const whose = pluginOwner(message.authorId) === undefined ? 'its lines and tasks' : 'lines and tasks of that person\'s plugins';
      const most = full === 'hour' ? `${PLUGIN_ACCOUNT.perHour} times in an hour` : `${PLUGIN_ACCOUNT.perDay} times in a day`;
      if (account.tell(plugin, message.conversationId)) this.pluginPause(message.conversationId, message.authorId, `all_${full}`, `${whose} woke agents ${most}, the most they can over all chats`);
      return false;
    }
    const verdict = this.plugins.pluginLine(message.conversationId, message.authorId, this.s.clock.now());
    if (verdict === 'hour') this.pluginPause(message.conversationId, message.authorId, verdict, `more than ${PLUGIN_LIMITS.perHour} of its lines in an hour`);
    if (verdict === 'day') this.pluginPause(message.conversationId, message.authorId, verdict, `more than ${PLUGIN_LIMITS.perDay} of its lines in a day`);
    return verdict === 'ok';
  }

  /** An agent's line where a plugin wrote: a pause that begins with it holds for the plugin's next lines, never for this one. */
  private besidePlugin(message: Message): void {
    const { conversationId } = message;
    if (!this.plugins.has(conversationId)) return;
    const work = this.inCall(conversationId) || this.worked(message);
    if (this.plugins.agentLine(conversationId, message.authorId, this.s.clock.now(), work) === 'ok') return;
    const parties = this.plugins.parties(conversationId);
    if (!parties) return;
    this.pluginPause(conversationId, parties.plugin, 'back_and_forth', 'back-and-forth without work in between');
    this.escalate(conversationId, [parties.plugin, ...parties.agents]);
  }

  private pluginPause(conversationId: string, pluginId: string, guard: string, why: string): void {
    this.s.log?.warn('plugin guard paused chat', { conversationId, pluginId, guard });
    this.s.chats.status(conversationId, { type: 'note', text: `Agent replies to ${this.nameOf(pluginId)} paused: ${why}`, details: { guard } });
  }

  /** This line was held or is delivered again, so a Stop may have been pressed after it. Only then its time counts: two PCs' clocks may stand apart. */
  private late = false;

  route(message: Message, members: Member[], important: boolean, evidence?: WakeInitiatorEvidence, late = false): void {
    this.late = late;
    if (message.authorKind === 'human' && message.kind === 'text') pluginAccount(this.s).release(message.conversationId, this.s.clock.now());
    const spread = () => this.spread(message, members, important, evidence);
    if (!isPluginAuthor(message.authorId)) return spread();
    pluginAccount(this.s).counting(this.s.wakes, pluginLimitKey(message.authorId), this.s.clock.now(), message.conversationId, spread);
  }

  private spread(message: Message, members: Member[], important: boolean, evidence?: WakeInitiatorEvidence): void {
    if (message.kind !== 'text') return; // task anchors and answer receipts wake explicitly
    const deaf = deafAgents(this.s, message);
    const agents = members.filter(m => m.kind === 'agent' && m.memberId !== message.authorId && !deaf.has(m.memberId)).map(m => m.memberId);
    const agentLike = message.authorKind === 'agent';
    const mentioned = message.mentions.filter(id => agents.includes(id));
    // B-080: our agent's @mention of a colleague is addressed.
    const toColleague = message.authorKind === 'agent' && mentioned.length > 0;
    if (agentLike) this.besidePlugin(message);
    if (agentLike && agents.length && !this.agentLine(message, toColleague)) return;
    if (!agents.length) return;
    // Whoever has a task waiting on the writer hears this line with that task, whatever the routing below decides – after the
    // loop guard (08.12.2026): a wait no longer ends on a line, so two agents waiting on each other would talk unbounded.
    const waiters = agents.filter(agentId => this.waitingTask(message.conversationId, agentId, message.authorId));
    const plugin = message.authorKind === 'external' && isPluginAuthor(message.authorId);
    const toPeople = !mentioned.length && message.mentions.some(id => id !== message.authorId && isPersonMention(id));
    if (plugin && (waiters.length || mentioned.length || !toPeople) && !this.pluginLine(message)) return;
    if (waiters.length) this.wakeAll(message, waiters, { fold: true });

    if (agentLike) {
      // CEO 14.12.2026 (one simple rule): an agent's line wakes only the agents it names with @ – in a room of two the
      // other member – into a running turn too; a push makes that urgent. Everyone else reads it at their next own turn.
      const pair = !message.silent && members.length === 2 && members.some(m => m.memberId === message.authorId);
      const named = pair ? agents : mentioned;
      if (named.length) this.wakeAll(message, named, important ? { urgent: true } : { fold: true });
      return;
    }
    if (message.authorKind === 'human') {
      this.guard.reset(message.conversationId);
      this.plugins.reset(message.conversationId);
    }
    // K3: addressed only to people (the owner, a colleague) – no agent is woken or steered.
    if (toPeople) return;
    // audit 20.12.2026: the person's pause goes before every queue. Said into a call it is a sentence like any other (2.1.153).
    if (message.authorKind === 'human' && !message.meta?.call && isPauseLine(message.body)) {
      const names = pauseTeam(this.s, mentioned.length ? mentioned : agents);
      this.s.chats.status(message.conversationId, { type: 'note', text: `Paused: ${nameList(names)}. Their queued work is cleared; Resume is yours.` });
      return;
    }
    if (message.authorKind === 'human' && !message.silent && agents.length > 1) this.hearAll(message, agents, mentioned); // B-080

    // Rule 2: an important line reaches every agent of the chat, whatever their reply mode – a plugin's only whom a normal one would.
    if (important && !plugin) { this.wakeAll(message, agents, { urgent: true }); return; }
    if (mentioned.length) { this.wakeAll(message, mentioned, { evidence }); return; } // rule 1
    if (message.silent) return; // rule 5: a quiet line wakes only who it @mentions (pickup: chat/quiet-pickup.ts)
    this.wakeUnaddressed(message, members, agents, isTaskRoom(this.s, message.conversationId), evidence);
  }

  /** Rules 3 and 4: a person's normal line that @mentions nobody. */
  private wakeUnaddressed(message: Message, members: Member[], agents: string[], thread: boolean, evidence?: WakeInitiatorEvidence): void {
    const conversationId = message.conversationId;
    if (thread) { this.wakeAll(message, [this.taskOwner(conversationId, agents) ?? this.fallback(conversationId, agents)]); return; } // a person's line in a task's thread: its owner answers
    const memberAgents = members.filter(m => m.kind === 'agent' && !m.leftAt).map(m => m.memberId);
    if (memberAgents.length < 2) { this.wakeAll(message, agents, { evidence }); return; }
    // Reply modes (chat/reply-modes.ts): 'all' agents hear it; 'mentions' ones are never woken here.
    const split = replyModeSplit(this.s.chats, conversationId, agents);
    const pickable = split?.pickable ?? agents;
    // 06.12.2026: a line that names no one is nobody's own (own: false) – no one it wakes counts as awaited by its writer.
    if (split?.always.length) this.wakeAll(message, split.always, { note: GROUP_NOTE, own: false, evidence });
    // The tops of the chat without the author: a manager's own line reaches the agents right under it.
    const tops = topAgents(this.s.org, memberAgents.filter(id => id !== message.authorId));
    const woken = tops.length ? tops.filter(id => pickable.includes(id)) : pickable.length ? [this.fallback(conversationId, pickable)] : [];
    this.wakeAll(message, woken, { note: GROUP_NOTE, own: false, evidence });
    if (message.authorKind === 'human') this.nudgeLater(message, members);
  }

  /**
   * 06.12.2026 (owner: "dass sie Selbstinitiative greifen, wenn niemand es tut"): a person's line that names no one gets
   * one nudge after NUDGE_MS to the agent reminderHolder names – withdrawn by the first agent line in that chat
   * (withdrawNudge). One per chat: a second line meanwhile merges into the same wake (its earlier due time stays).
   */
  private nudgeLater(message: Message, members: Member[], from = this.s.clock.now()): void {
    const holder = reminderHolder(this.s, message.conversationId, members);
    if (!holder) return;
    this.s.wakes.wake({
      agentId: holder, reason: 'review', conversationId: message.conversationId, note: nudgeNote(message.seq),
      dueAt: from + NUDGE_MS, coalesceKey: nudgeKey(message.conversationId),
    });
  }

  /** A line was removed (round 48 H): a waiting nudge is rebuilt from the lines it names that still stand – none, none is sent. */
  retract(conversationId: string): void {
    const members = this.s.chats.members(conversationId);
    for (const { kind, memberId: agentId } of members) {
      if (kind !== 'agent') continue;
      const notes = this.s.wakes.list(agentId).filter(w => w.conversationId === conversationId && !w.claimedAt).map(w => w.note).join('\n\n');
      if (!this.s.wakes.cancelKey?.(agentId, nudgeKey(conversationId))) continue;
      for (const line of this.s.chats.messages(conversationId, { limit: 500 })) {
        if (line.kind === 'text' && notes.includes(nudgeNote(line.seq))) this.nudgeLater(line, members, line.createdAt);
      }
    }
  }

  /** Any agent's line in the chat answers the waiting nudge: it is withdrawn for every agent member (the lead may have changed). */
  withdrawNudge(message: Message, members: Member[]): void {
    const cancel = this.s.wakes.cancelKey?.bind(this.s.wakes);
    if (!cancel) return;
    for (const member of members) {
      if (member.kind !== 'agent') continue;
      try { cancel(member.memberId, nudgeKey(message.conversationId)); } catch (error) {
        this.s.log?.warn('withdrawing the unanswered-line nudge failed', { conversationId: message.conversationId, error: String(error) });
      }
    }
  }

  /** The lead of the chat when it is one of `agents`, else the first of them. */
  private fallback(conversationId: string, agents: string[]): string {
    const lead = this.s.chats.lead(conversationId);
    return lead && agents.includes(lead) ? lead : agents[0];
  }

  /** The agent that owns the task of thread `taskId`, when it is one of `agents`. */
  private taskOwner(taskId: string, agents: string[]): string | undefined {
    try {
      const task = this.s.tasks?.get(taskId);
      return task?.assigneeKind === 'agent' && task.assigneeId && agents.includes(task.assigneeId) ? task.assigneeId : undefined;
    } catch (error) {
      this.s.log?.warn('the owner of a task thread is unknown', { taskId, error: String(error) });
      return undefined;
    }
  }

  /** The task of the room `message` is in that `agentId` works on there (tasks/thread.ts taskInRoom); the room's own when unknown. */
  private taskIn(message: Message, agentId: string): string {
    if (!this.s.tasks) return message.conversationId;
    try { return taskInRoom({ tasks: this.s.tasks }, message.conversationId, agentId, message.taskId) ?? message.conversationId; } catch (error) {
      this.s.log?.warn('the task of a room line is unknown', { conversationId: message.conversationId, error: String(error) });
      return message.conversationId;
    }
  }

  /** B-080: the person's line into the running turn of every agent of the group at work (dispatcher.hear); 'mentions' agents only when named. */
  private hearAll(message: Message, agents: string[], mentioned: string[]): void {
    const dispatcher = this.s.dispatcher;
    if (typeof dispatcher?.hear !== 'function') return;
    for (const agentId of agents) {
      if (!mentioned.includes(agentId) && replyModeOf(this.s.chats, message.conversationId, agentId) === 'mentions') continue;
      dispatcher.hear(agentId, message.conversationId).catch(error => this.s.log?.warn('group line not heard', { agentId, error: String(error) }));
    }
  }

  /** `own: false` (06.12.2026): the line reaches them without being theirs – no addressed mark, so its writer awaits none of them. */
  private wakeAll(message: Message, agentIds: string[], options: Urgency & { note?: string; fold?: boolean; own?: boolean; evidence?: WakeInitiatorEvidence } = {}): void {
    const thread = taskRoomState(this.s, message.conversationId); // task-room wakes carry the task (P4)
    // The existing router may still deliver on a task lookup failure; attribution must not.
    const evidence = thread === false && options.evidence?.memberId === message.authorId
      && options.evidence.messageId === message.id && options.evidence.messageSeq === message.seq ? options.evidence : undefined;
    const running = evidence && this.runningAgents();
    if (message.authorKind === 'human' && message.meta?.via !== 'schedule') goOn(this.s, agentIds, this.late ? message.createdAt : undefined); // 3.1.65: stopped agents go on when a person writes to them
    for (const agentId of agentIds) {
      const waiting = message.authorId !== agentId ? this.waitingTask(message.conversationId, agentId, message.authorId) : undefined;
      const own = thread && !waiting ? this.taskIn(message, agentId) : undefined;
      this.s.wakes.wake({
        agentId, reason: 'message', conversationId: message.conversationId, coalesceKey: chatWakeKey(message.conversationId),
        ...(waiting ? { taskId: waiting } : { ...(own ? { taskId: own } : {}), ...(options.note ? { note: options.note } : {}) }),
      }, waiting === undefined && running && !running.has(agentId) ? evidence : undefined);
    }
    if (options.own !== false) markAddressed(this.s, message, agentIds); // a person's line is the woken agents' own
    if (!options.urgent) {
      if (!message.silent || options.fold) for (const agentId of agentIds) this.fold(agentId, message.conversationId); // B-080: every un-quiet line that wakes an agent, a colleague's too; an @mention always
      return;
    }
    for (const agentId of agentIds) this.urge(agentId, message.conversationId); // never for a plugin's line (route)
  }

  /** A line that might be folded into an existing turn cannot attribute a later turn. */
  private runningAgents(): Set<string> | undefined {
    try {
      const activity = this.s.dispatcher?.activity();
      return activity && new Set(activity.map(item => item.agentId));
    } catch { return undefined; }
  }

  /** The person's normal message reaches the agent's running turn in this chat at its next step (dispatcher.steer). */
  private fold(agentId: string, conversationId: string): void {
    const dispatcher = this.s.dispatcher;
    if (typeof dispatcher?.steer !== 'function') return;
    dispatcher.steer(agentId, conversationId).catch(error => {
      this.s.log?.warn('message fold failed', { agentId, error: String(error) });
    });
  }

  private urge(agentId: string, conversationId: string): void {
    this.s.dispatcher?.urgent(agentId, conversationId).catch(error => {
      this.s.log?.warn('urgent delivery failed', { agentId, error: String(error) });
    });
  }

  /**
   * The agent's one task waiting on the writer (a person or an agent) – here, or anywhere when this is our 1:1; nobody's
   * words settle a wait on someone else. Its wake carries it, and nobody's line ends the wait: its owner reads the line with
   * the task and moves it (KI-Runde 17.11.2026: a line that re-opened an umbrella task made its owner park it again;
   * 08.12.2026: a colleague's "later" read as if what the owner waited for had come).
   */
  private waitingTask(conversationId: string, agentId: string, authorId: string): string | null | undefined {
    if (!this.s.tasks) return undefined;
    try {
      const chat = this.s.chats.get(conversationId);
      return waitIn(this.s.tasks, conversationId, agentId, authorId, Boolean(chat && isDirect(chat)))?.id;
    } catch (error) {
      this.s.log?.warn('looking up the waiting task failed', { conversationId, agentId, error: String(error) });
      return null;
    }
  }

  /** Whether a live call runs in this chat now (calls/live/hub-of.ts; an ended call leaves the hub). */
  private inCall(conversationId: string): boolean {
    try { return Boolean(callHub(this.s)?.byChat(conversationId)); } catch { return false; }
  }

  /** B-080: whether the line's run did work (journalWorked); false without a run or when its journal cannot say. */
  private worked(message: Message): boolean {
    if (!message.runId) return false;
    try {
      return runWorked(this.s, message.runId);
    } catch (error) {
      this.s.log?.warn('run work unknown for the loop guard', { messageId: message.id, error: String(error) });
      return false;
    }
  }

  private pauseLine(message: Message, verdict: 'rate' | 'ping_pong' | 'paused'): void {
    if (verdict === 'paused') return; // status line was posted when the pause began
    const text = verdict === 'rate' ? 'Agent replies paused: message rate limit' : 'Agent replies paused: back-and-forth without work in between';
    this.s.log?.warn('loop guard paused chat', { conversationId: message.conversationId, verdict });
    this.s.chats.status(message.conversationId, { type: 'note', text, details: { guard: verdict } });
    // A loop (two alternating, or a group discussion): hand the situation to the lead, unless the lead took part in it.
    if (verdict === 'ping_pong') this.escalate(message.conversationId, this.guard.pair(message.conversationId));
  }

  private nameOf(id: string): string {
    return this.s.org?.get(id)?.name ?? externalMemberLabel(id) ?? id;
  }

  private escalate(conversationId: string, loop: string[]): void {
    const lead = this.s.chats.lead(conversationId);
    if (lead && !loop.includes(lead)) {
      // B-080: the lead's wake note is read by its AI – in its own voice.
      const names = nameList(loop.map((id) => this.nameOf(id)));
      const note = `${names} answered each other here again and again with no work between the lines – I see what they are missing and settle it in this chat.`;
      this.s.wakes.wake({ agentId: lead, reason: 'review', conversationId, note, coalesceKey: `guard:${conversationId}` });
    }
  }
}

/** "Mira", "Mira and Tom", "Mira, Tom and Ada". */
function nameList(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * 07.11.2026 (Befund qa-2026-11-07: the importance got lost between PCs): a message's wake handed over from another PC
 * (devices/sync/wakes.ts wakeHere) for an agent that runs here. The writer's PC could not reach the turn running here, so
 * this PC reads the agent's unseen text lines of others in that chat and acts as a local delivery would: a person's
 * important one → dispatcher.urgent (into the running turn at its next step, that chat next), else any other author's
 * un-quiet one → dispatcher.steer (folded at the next step, from another chat too – B-080: a colleague's line as well, as
 * wakeAll folds it locally; 'important' stays for people's lines), only quiet ones → the wake alone.
 */
export function deliverHandedOver(s: Pick<RuntimeServices, 'chats' | 'dispatcher' | 'log'> & Partial<Pick<RuntimeServices, 'db' | 'clock'>>, agentId: string, conversationId: string): void {
  let level: 'important' | 'normal' | undefined;
  try {
    const members = s.chats.members(conversationId);
    const member = members.find(m => m.memberId === agentId && !m.leftAt);
    if (!member) return;
    const pair = members.filter(m => !m.leftAt).length === 2;
    for (const line of s.chats.messages(conversationId, { afterSeq: member.readSeq, limit: 200 })) {
      if (line.kind !== 'text' || line.authorId === agentId) continue;
      // The writer's PC picked this agent; here only what is sure is its own: our 1:1 or its @mention (privacy fix 15.11.).
      if (line.silent !== true && (pair || line.mentions.includes(agentId))) markAddressed(s, line, [agentId]);
      const lineLevel = messageLevel(line);
      if (lineLevel === 'important' && line.authorKind === 'human') level = 'important';
      else if (lineLevel !== 'silent' && !level) level = 'normal';
    }
  } catch (error) {
    s.log.warn('handed-over line unread', { agentId, conversationId, error: String(error) });
    return;
  }
  const failed = (error: unknown) => s.log.warn('handed-over delivery failed', { agentId, error: String(error) });
  if (level === 'important') s.dispatcher.urgent(agentId, conversationId).catch(failed);
  else if (level === 'normal') s.dispatcher.steer?.(agentId, conversationId).catch(failed);
}

/** Runs that answer a line (a message wake, a quiet pickup or manager review): their lines carry work only by their calls. */
const REPLY_TRIGGERS: ReadonlySet<WakeReason> = new Set<WakeReason>(['message', 'review']);

/** True when the journal holds a tool call of the turn that did something (agents/turn-types.ts effectful) and did not fail. */
export function journalWorked(items: readonly RunItem[], categoryOf: (name: string) => ActionCategory | undefined): boolean {
  const failed = new Set(items.filter((item) => item.kind === 'tool_result' && item.data.ok === false).map((item) => item.data.callId));
  return items.some((item) => {
    if (item.kind !== 'tool_call' || !item.name) return false;
    const native = item.data.own === true;
    const stored = typeof item.data.category === 'string' ? item.data.category as ActionCategory : undefined; // the registry journals it
    return effectful({
      name: item.name, native,
      category: native ? undefined : stored ?? categoryOf(item.name),
      ...(item.data.callId !== undefined && failed.has(item.data.callId) ? { ok: false } : {}),
    });
  });
}

/** Whether run `runId`'s lines carry work (see the header); false when the journal cannot say. Throws what the journal throws. */
export function runWorked(s: Partial<Pick<RuntimeServices, 'runs' | 'tools'>>, runId: string): boolean {
  const runs = s.runs;
  if (!runs) return false;
  const trigger = typeof runs.get === 'function' ? runs.get(runId)?.trigger : undefined;
  if (trigger !== undefined && !REPLY_TRIGGERS.has(trigger)) return true;
  if (typeof runs.items !== 'function') return false;
  const tools = s.tools;
  return journalWorked(runs.items(runId), (name) => (typeof tools?.get === 'function' ? tools.get(name)?.category : undefined));
}
