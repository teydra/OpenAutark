// ChatService: conversations (one type for 1:1s, groups and agent-only rooms), members, the message log (per-chat
// monotonic seq), streaming agent lines, quiet status lines, read cursors (a person's with the device they read on: markRead's
// `device`, send's `readOn` – a devices row id, for context/read-receipts.ts; a person's line keeps its key, speech-meta.ts withDevice), search and drafts. Archive, delete and
// publishing live in chat/lifecycle.ts, mentions in mentions.ts, creating and member changes in create.ts and members-change.ts, edits in message-edits.ts, file clean-up hand-off in reclaim.ts.
// Rules: a rename records who named the chat; a lead change posts one 'lead_changed' line; a reply names a message of
// the same chat only; the person's reply to an agent's line addresses that agent when they @mention nobody. A chat
// carries no model choice; the default 1:1 never takes a title from its first line; a 1:1 stays two. A deleted chat
// puts its sub-chats back on top. A silent line leaves last_message_at/updated_at alone; an agent's quiet text that
// @mentions a person is a normal line. send()'s runtime-only `deliver: false` only stores and announces; a silent one stays silent.
// A send's clientId names the message: the same id again returns the stored line when chat and author match, any
// other match is a conflict. An agent's read cursor that moves also announces 'sync.seen' – the ticks of a phone read
// "the agent had the line in a model call" from sync.receipts, not from the summary.
// Owns: every write to conversations/members/messages/drafts and the chat events.
// Never: decides who is woken (DeliveryService, after commit), copies message text into other tables, or removes a file.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { deriveTitle, excerpt, findMentions } from '../../shared/text/chat-names.ts';
import { matchesQuery } from '../../shared/text/normalize.ts';
import { memberName } from './titles.ts';
import type { ChatService, RunInitiatorEvidence, RuntimeServices, WakeInitiatorEvidence } from '../contracts.ts';
import type {
  Conversation, ConversationSettings, ConversationSummary, Member, Message, StatusLine,
} from '../../shared/model/chat.ts';
import { reclaimerOf } from '../files/cleanup.ts';
import { ConversationRepo } from './conversation-repo.ts';
import { createConversation } from './create.ts';
import { ingressSnapshot } from '../store/run-initiator.ts';
import { queueDelivery } from './delivery-recovery.ts';
import { plainInitiatorMessage } from './delivery-initiator.ts';
import { childrenOf } from './children.ts';
import {
  archiveConversation, publish, reconcileStreaming, removeConversation, unarchiveConversation, watchHumanTodos, type ChatCore, type ChatDeps as CoreDeps,
} from './lifecycle.ts';
import { MessageRepo, messageIdFor } from './message-repo.ts';
import { deleteMessage, demoteMessage, editMessage, retitle } from './message-edits.ts';
import { pickLead } from './lead.ts';
import { reminderHolder } from './group-wake.ts';
import { changeMembers } from './members-change.ts';
import { mentionCandidates } from './mentions.ts';
import { agentBody, forColleaguesOnly, isGroupChat, postAgentMessage, quietUnlessPerson, type AnswerFinal } from './publish-message.ts';
import { completeWrittenPaths } from './written-paths.ts';
import { canReclaim, chatFileIds, messageFileIds, queueReclaim } from './reclaim.ts';
import { unmarked, withDevice, withSpeech } from './speech-meta.ts';
import { cleanSettings } from './clean-settings.ts';
import { withKeep } from './keep.ts';
import { ChatLive, handedChat } from './live.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { externalMemberLabel, isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { heardThroughPort } from '../../shared/model/call.ts';
import { isMeeting, isRestricted } from '../../shared/model/meeting.ts';
import { invited } from './own-pair.ts';
import '../contracts/people.ts';
import '../../shared/api/methods-receipts.ts'; // the 'sync.seen' event (module augmentation)
import { chatSection } from '../../shared/text/chat-sections.ts';

/** The lifecycle's deps plus settings (the human's profile name as an @mention alias, chat/mentions.ts). */
export type ChatDeps = CoreDeps & Partial<Pick<RuntimeServices, 'settings' | 'people' | 'usage' | 'wakes' | 'numbers'>>;

type SendInput = Parameters<ChatService['send']>[0];

export class ChatServiceImpl implements ChatService {
  private readonly s: ChatDeps;
  private readonly convs: ConversationRepo;
  private readonly msgs: MessageRepo;
  private readonly live: ChatLive;
  private readonly unwatch: () => void;

  /** `liveGapMs`: at most one announcement of a step or chat of the running runs per that many ms (chat/live.ts; tests pass 0). */
  constructor(deps: ChatDeps, options: { liveGapMs?: number } = {}) {
    this.s = deps;
    this.convs = new ConversationRepo(deps.db);
    this.msgs = new MessageRepo(deps.db);
    this.live = new ChatLive(deps.bus, options.liveGapMs, (activity) => handedChat(deps.db, activity));
    this.unwatch = watchHumanTodos(this.core());
  }

  // ------------------------------------------------------------- conversations

  list(options: { includeHidden?: boolean; search?: string; forMember?: string; threads?: boolean } = {}): ConversationSummary[] {
    let rows = buildSummaries(this.convs.list({ forMember: options.forMember, includeArchived: options.includeHidden, threads: options.threads }), this.repos());
    if (!options.includeHidden) rows = rows.filter(row => !isHidden(row));
    if (options.search?.trim()) {
      const query = options.search;
      rows = rows.filter(row => matchesQuery([row.title, ...row.members.flatMap(m => [this.nameOf(m.memberId), memberName(this.s, m.memberId)])].join(' '), query)); // as the title shows them: the owner by name, not only 'You'
    }
    return rows;
  }

  get(id: string): Conversation | undefined {
    return this.convs.get(id);
  }

  summary(id: string): ConversationSummary {
    return buildSummaries([this.require(id)], this.repos())[0];
  }

  members(id: string): Member[] {
    return this.convs.members(id);
  }

  lead(conversationId: string): string | undefined {
    const members = this.convs.members(conversationId);
    return members.find(m => m.kind === 'agent' && m.role === 'lead')?.memberId
      ?? pickLead({ agentIds: members.filter(m => m.kind === 'agent').map(m => m.memberId), createdBy: this.get(conversationId)?.createdBy ?? '', org: this.s.org });
  }

  create(input: Parameters<ChatService['create']>[0]): Conversation {
    const conversation = createConversation({ db: this.s.db, convs: this.convs, org: this.s.org, numbers: this.s.numbers, now: this.s.clock.now() }, input);
    this.emitConversation(conversation.id);
    return conversation;
  }

  update(id: string, patch: { title?: string; pinned?: boolean; settings?: Partial<ConversationSettings> }, by: string): Conversation {
    const conversation = this.require(id);
    const now = this.s.clock.now();
    const renamed = patch.title !== undefined && patch.title.trim() && patch.title.trim() !== conversation.title;
    if (patch.pinned !== undefined) conversation.pinned = patch.pinned;
    const image = conversation.settings.image;
    const next = patch.settings;
    // Who a meeting is for is set when it is made; a restricted one never opens up.
    if (next && 'meeting' in next && next.meeting !== conversation.settings.meeting) throw new WorkforceError('conflict', 'Who can join a meeting cannot be changed. Create a new meeting.', { details: { conversationId: id } });
    if (next && isRestricted(conversation.settings) && (next.guests === 'direct' || next.everyone || next.room)) throw new WorkforceError('conflict', 'Only invited people come into this meeting: a guest waits until someone lets them in.', { details: { conversationId: id, reason: 'restricted' } });
    if (patch.settings) conversation.settings = cleanSettings(withKeep(conversation.settings, patch.settings, now));
    if (renamed) { conversation.title = patch.title!.trim(); conversation.titleNamed = true; conversation.settings = { ...conversation.settings, namedBy: by }; }
    conversation.updatedAt = now;
    this.convs.update(conversation);
    if (image && image !== conversation.settings.image) queueReclaim(this.s.files, [image]); // MM6: a replaced chat picture
    if (renamed) this.status(id, { type: 'renamed', text: `Renamed to ${conversation.title}`, details: { by } }, { authorId: by });
    else this.emitConversation(id);
    return conversation;
  }

  setMembers(id: string, change: { add?: string[]; remove?: string[]; lead?: string }, by: string, options: { quiet?: boolean } = {}): Member[] {
    const conversation = this.require(id);
    const before = this.convs.members(id);
    const leadBefore = before.find(m => m.role === 'lead')?.memberId;
    const changed = changeMembers({ db: this.s.db, convs: this.convs, org: this.s.org, numbers: this.s.numbers, nameOf: (memberId) => this.nameOf(memberId) }, conversation, change, by, this.s.clock.now());
    if (this.s.wakes) reminderHolder({ chats: this, wakes: this.s.wakes }, id, before); // the pending nudge follows the lead, and leaves with no one
    const lines = options.quiet ? [] : changed; // a task's thread: its event line says it (tasks/thread.ts)
    const lead = this.convs.members(id).find(m => m.role === 'lead')?.memberId;
    if (!options.quiet && change.lead && lead === change.lead && lead !== leadBefore) lines.push({ type: 'lead_changed', text: `${this.nameOf(lead)} leads this chat now`, details: { memberId: lead, by } });
    for (const line of lines) this.status(id, line, { authorId: by });
    if (!lines.length) this.emitConversation(id);
    return this.convs.members(id);
  }

  archive(id: string): void {
    archiveConversation(this.core(), this.require(id));
  }

  unarchive(id: string): void { unarchiveConversation(this.core(), this.require(id)); }

  /** MM6: the chat's files are queued while its rows exist; the clean-up batch runs after this call. */
  remove(id: string): void {
    const conversation = this.require(id);
    for (const childId of childrenOf(this.s, id)) { // B-078: no sub-chat is left under a chat that is gone
      if (this.convs.get(childId)) this.update(childId, { settings: { parentId: undefined } }, SYSTEM_ID);
    }
    if (canReclaim(this.s.files)) queueReclaim(this.s.files, chatFileIds(this.s.db, conversation, this.convs.draft(id)?.attachments));
    removeConversation(this.core(), conversation.id);
  }

  // ------------------------------------------------------------- messages

  send(input: SendInput, evidence?: RunInitiatorEvidence): Message {
    const conversation = this.require(input.conversationId);
    const now = this.s.clock.now();
    const id = messageIdFor(conversation.id, input.clientId, now);
    const existing = input.clientId ? this.msgs.sent(conversation.id, input.clientId) : undefined;
    if (existing) { // the same line given again – here or, after the sync, on another PC: the same result, no new events
      if (existing.conversationId === conversation.id && existing.authorId === input.authorId) return existing;
      throw new WorkforceError('conflict', 'This message id names another message.', { details: { conversationId: conversation.id } });
    }
    const authorKind = input.authorKind ?? (input.authorId === HUMAN_ID ? 'human' : input.authorId === SYSTEM_ID ? 'system' : 'agent');
    const members = this.convs.members(conversation.id);
    if (authorKind === 'agent' && !members.some(m => m.memberId === input.authorId)) {
      throw new WorkforceError('forbidden', 'Only members can post in this chat.', { details: { conversationId: conversation.id } });
    }
    const candidates = mentionCandidates(members, input.authorId, (id) => this.nameOf(id), this.s.settings);
    const memberIds = new Set(members.map(m => m.memberId));
    const named = [...new Set([...(input.mentions ?? []).filter(id => memberIds.has(id)), ...findMentions(input.body, candidates)])];
    const quoted = input.replyTo ? this.msgs.get(input.replyTo) : undefined;
    const replyTo = quoted?.conversationId === conversation.id ? quoted : undefined; // never another chat's message
    const mentions = this.addressed(named, { authorKind, kind: input.kind ?? 'text', silent: input.silent }, replyTo, members);
    const message: Message = {
      id,
      conversationId: conversation.id,
      seq: 0,
      authorId: input.authorId,
      authorKind,
      kind: input.kind ?? 'text',
      body: authorKind === 'agent' && (input.kind ?? 'text') !== 'status' ? agentBody(completeWrittenPaths(this.s.db, input.runId, input.body)) : input.body, // 11.12.2026 (task 23.1.106): a file the run wrote is a chip (written-paths.ts); 03.12.2026: an agent's line hides a sign-in link's credential (publish-message.ts agentBody); a person's, a contact's and a system line stay as written
      attachments: input.attachments ?? [],
      mentions,
      priority: input.priority ?? 'normal',
      state: 'final',
      // an agent's quiet text that names a person is a normal line, as its quiet run answer (publish-message.ts)
      // gap b2 G3: a line that names only colleagues is theirs – quiet for the person (forColleaguesOnly)
      // 22.12.2026: a quiet line delivered to nobody stays quiet whatever names it holds (tasks/human.ts postAsk, the repair at start)
      silent: authorKind === 'agent' && (input.kind ?? 'text') === 'text' && !(input.silent && input.deliver === false) ? quietUnlessPerson(input.silent || forColleaguesOnly(mentions, input.priority, { group: isGroupChat(members), repliesToPerson: replyTo?.authorKind === 'human' }), mentions) : input.silent ?? input.kind === 'status',
      // SM8: a dictated/spoken human message carries the recognizer's uncertainty (validated, capped).
      meta: withDevice(this.s.db, authorKind === 'human' ? withSpeech(input.meta ?? {}, input.speech, input.body, input.marks, input.attachments) : input.meta ?? {}, authorKind === 'human' ? input.readOn : undefined), // B-082: + meta.marks; a voice message: + meta.dictation; 2.1.173: + meta.device
      createdAt: now,
    };
    if (replyTo) message.replyTo = replyTo.id;
    if (input.taskId) message.taskId = input.taskId;
    if (input.runId) message.runId = input.runId;
    const snapshot = this.s.db.tx(() => {
      // Human posting into a room without them joins it (owner override, never hidden from the owner);
      // F-52: a person of the organisation never joins a chat by posting (people/rpc-chats.ts messages.send checks membership).
      if (authorKind === 'human' && !memberIds.has(input.authorId) && isPersonId(input.authorId)) {
        throw new WorkforceError('forbidden', 'Only members can post in this chat.', { details: { conversationId: conversation.id } });
      }
      const restricted = isRestricted(conversation.settings);
      if (restricted && authorKind === 'human' && !invited(this.s, conversation.settings, members, isPersonId(input.authorId) ? input.authorId : HUMAN_ID)) {
        throw new WorkforceError('forbidden', 'Only invited people can post in this meeting.', { details: { conversationId: conversation.id } });
      }
      // B-078 D7: a 1:1 stays two – the owner's line in two agents' 1:1 is posted without joining it.
      // The Audio Port is another program's microphone: what it heard is no visit, so a room of agents stays theirs.
      if (authorKind === 'human' && !memberIds.has(input.authorId) && !conversation.settings.direct && !restricted && !heardThroughPort(message.meta)) {
        this.convs.upsertMember({ conversationId: conversation.id, memberId: input.authorId, kind: 'human', role: 'member', readSeq: conversation.lastSeq, joinedAt: now });
      }
      message.seq = this.convs.nextSeq(conversation.id, now, { quiet: message.silent }); // a silent line moves no row in the list
      const inserted = this.msgs.insert(message);
      if (inserted && input.deliver !== false && message.kind === 'text') queueDelivery(this.s.db, message.id);
      // A human who writes has read the chat; an agent has only "seen" its own line when it
      // was caught up before (its cursor is otherwise advanced by the turn integration).
      if (authorKind === 'human') this.convs.advanceRead(conversation.id, input.authorId, message.seq, input.readOn);
      else this.convs.advanceReadIfCaughtUp(conversation.id, input.authorId, message.seq);
      if (!conversation.titleNamed && !conversation.title && !conversation.settings.direct && authorKind === 'human' && message.kind === 'text' && !message.meta.call && input.deliver !== false && !this.hadHumanText(conversation.id, message.seq)) {
        const title = deriveTitle(message.body);
        if (title) { conversation.title = title; conversation.updatedAt = now; this.convs.update(conversation); }
      }
      // Only a fresh authenticated insert can supply the snapshot. Take it before any event or delivery callback.
      if (inserted && evidence && plainInitiatorMessage(message, evidence.memberId) && !input.speech && !input.meta && !conversation.settings.system
        && members.some(m => m.kind === 'human' && m.memberId === message.authorId && m.leftAt === undefined)) {
        return ingressSnapshot(this.s.db, message);
      }
    });
    publish(this.core(), message, 'message.created', { deliver: input.deliver !== false, evidence: snapshot });
    if (authorKind === 'human' && message.meta.via !== 'schedule') this.s.usage?.touch(); // 25.11.2026: a line of the person is "in use" for the hourly count (runtime/usage)
    return message;
  }

  status(conversationId: string, line: StatusLine, options: { authorId?: string; taskId?: string; runId?: string; fromRun?: string } = {}): Message {
    const authorId = options.authorId && options.authorId !== HUMAN_ID ? options.authorId : SYSTEM_ID;
    const members = this.convs.members(conversationId);
    const authorKind = members.some(m => m.memberId === authorId && m.kind === 'agent') ? 'agent' : 'system';
    return this.send({
      conversationId, body: line.text, kind: 'status', silent: true, taskId: options.taskId, runId: options.runId,
      authorId: authorKind === 'agent' ? authorId : SYSTEM_ID, authorKind, meta: { status: line, ...(options.fromRun ? { fromRun: options.fromRun } : {}) },
    });
  }

  /**
   * `files` (EngineTurnResult.files) are stored and attached before the message is announced; `silent`
   * and `priority` set its level, `state` a run that failed or was stopped (chat/publish-message.ts).
   */
  postAgentMessage(conversationId: string, agentId: string, runId: string, final: AnswerFinal): Message {
    this.require(conversationId);
    return postAgentMessage(this.core(), conversationId, agentId, runId, final, this.mentionsOf(conversationId, agentId, final.body));
  }

  mentionsOf(conversationId: string, authorId: string, body: string): string[] {
    const candidates = mentionCandidates(this.convs.members(conversationId), authorId, (id) => this.nameOf(id), this.s.settings);
    return findMentions(body, candidates);
  }

  /** Whom a line addresses: those it names, else the agent the person's text replies to – a receipt (kind 'answer') never,
   * a quiet reply neither (K4: silent wakes only explicit @mentions; chat/quiet-pickup.ts hands it to that agent later). */
  private addressed(named: string[], line: Pick<Message, 'authorKind' | 'kind'> & { silent?: boolean }, replyTo: Message | undefined, members: Array<{ memberId: string; kind: string }>): string[] {
    if (named.length || line.authorKind !== 'human' || line.silent || line.kind !== 'text' || replyTo?.authorKind !== 'agent') return named;
    return members.some(m => m.memberId === replyTo.authorId && m.kind === 'agent') ? [replyTo.authorId] : named;
  }

  renamed(message: Message, was: string): void { retitle(this.core(), message, was); }
  addressedBy(message: Message, body: string): string[] {
    const quoted = message.replyTo ? this.msgs.get(message.replyTo) : undefined;
    const replyTo = quoted?.conversationId === message.conversationId ? quoted : undefined;
    return this.addressed(this.mentionsOf(message.conversationId, message.authorId, body), message, replyTo, this.convs.members(message.conversationId));
  }

  /** C6: the person edits only their own text messages, an agent only its own (chat/message-edits.ts). */
  edit(messageId: string, body: string, by: string): Message {
    const message = this.requireMessage(messageId);
    const words = message.authorKind === 'agent' && message.kind !== 'status' ? agentBody(completeWrittenPaths(this.s.db, message.runId, body)) : body; // an agent's edited line gets the same chip and mask as a new one (written-paths.ts, publish-message.ts agentBody)
    const next = unmarked(message, words); // B-082: new words, no old marks
    if (words !== message.body) next.mentions = this.addressedBy(message, words); // new words may address someone else: the receipt goes by whom they name now (no wake)
    return editMessage(this.core(), next, words, by);
  }

  /** 7-1.4: a call's transcript line goes on as the same utterance – its words grow in place, no edit mark, no notice (calls/live/utterance.ts). */
  amendCallLine(messageId: string, body: string): Message {
    const message = this.requireMessage(messageId);
    if (!message.meta?.call || message.kind !== 'text') throw new WorkforceError('bad_request', 'Only a call\u2019s transcript line grows in place.', { details: { messageId } });
    if (body === message.body) return message;
    message.body = body;
    this.msgs.update(message);
    this.s.bus.emit('message.updated', message);
    this.core().emitConversation(message.conversationId);
    return message;
  }

  /** Owner 20.12.2026: who spoke a call's transcript line, as the live voice heard it (calls/live/speakers.ts) – no edit mark, no notice. */
  setCallSpeaker(messageId: string, speaker: string, said?: { from: number; to: number }): Message {
    const message = this.requireMessage(messageId);
    const call = message.meta?.call;
    if (!call || message.kind !== 'text') throw new WorkforceError('bad_request', 'Only a call\u2019s transcript line has a speaker.', { details: { messageId } });
    if (call.speaker === speaker && (!said || (call.said?.from === said.from && call.said.to === said.to))) return message;
    message.meta = { ...message.meta, call: { ...call, speaker, ...(said ? { said } : {}) } };
    this.msgs.update(message);
    this.s.bus.emit('message.updated', message);
    this.core().emitConversation(message.conversationId);
    return message;
  }

  demote(messageId: string): void {
    const message = this.msgs.get(messageId);
    if (message) demoteMessage(this.core(), message);
  }

  removeMessage(messageId: string, by: string): void {
    const message = this.requireMessage(messageId);
    deleteMessage(this.core(), message, by);
    queueReclaim(this.s.files, messageFileIds(message)); // MM6
  }

  message(id: string): Message | undefined {
    return this.msgs.get(id);
  }

  messages(conversationId: string, options: { afterSeq?: number; beforeSeq?: number; limit?: number } = {}): Message[] {
    return this.msgs.page(conversationId, options);
  }

  markRead(conversationId: string, memberId: string, seq: number, device?: string): void {
    const moved = this.convs.advanceRead(conversationId, memberId, seq, device);
    // F-52: a person's unread too; an agent's cursor is the third tick of the person's lines (ui/chat/receipts.ts) – the window learns it moved
    if (!moved) return;
    this.emitConversation(conversationId);
    // A phone does not get the agent's cursor in a summary (its chats are its own store's): it reads "had it in a model call" per line from sync.receipts, so the ticks read again here (ui/chat/line-receipts.ts).
    if (memberId !== HUMAN_ID && !isPersonId(memberId)) this.s.bus.emit('sync.seen', {});
  }

  search(text: string, options: { conversationId?: string; memberId?: string; limit?: number; excludeConversations?: readonly string[]; ranked?: boolean } = {}): Array<{ message: Message; snippet: string }> {
    // Agent tool and RPC searches supply a member. People and owner searches keep their existing query.
    const ranked = options.ranked === true || ('memberId' in options && this.s.settings?.get().chat?.rankedSearch === true);
    return this.msgs.search(text, options, ranked).map(message => ({ message, snippet: excerpt(message.body, 200, text) }));
  }

  draft(conversationId: string): { text: string; attachments: unknown[] } | undefined {
    return this.convs.draft(conversationId);
  }

  /** No clean-up from here (MM6, see the header): the draft is a use while it holds a file, nothing more. */
  saveDraft(conversationId: string, text: string, attachments: unknown[] = [], secrets: string[] = []): void {
    this.require(conversationId);
    this.convs.saveDraft(conversationId, text, attachments, this.s.clock.now(), secrets);
  }

  /** Start-up: streaming messages left by a crash, then the blob clean-up's orphan reconcile (MM6). */
  reconcileStreaming(): number {
    const stopped = reconcileStreaming(this.core());
    reclaimerOf(this.s.files)?.reconcileOrphans();
    return stopped;
  }

  dispose(): void {
    this.unwatch();
    this.live.dispose();
  }

  // ------------------------------------------------------------- internals

  private repos() {
    return { conversations: this.convs, messages: this.msgs };
  }

  private core(): ChatCore {
    return {
      s: this.s, convs: this.convs, msgs: this.msgs, emitConversation: (id) => this.emitConversation(id), deliver: (message, evidence) => this.deliver(message, evidence),
      status: (id, line) => { this.status(id, line); }, nameOf: (id) => this.nameOf(id),
    };
  }

  private require(id: string): Conversation {
    const conversation = this.convs.get(id);
    if (!conversation) throw new WorkforceError('not_found', 'Chat not found.', { details: { conversationId: id } });
    return conversation;
  }

  private requireMessage(id: string): Message {
    const message = this.msgs.get(id);
    if (!message) throw new WorkforceError('not_found', 'Message not found.', { details: { messageId: id } });
    return message;
  }

  private nameOf(memberId: string): string {
    if (memberId === HUMAN_ID) return 'You';
    if (isPluginAuthor(memberId)) return externalMemberLabel(memberId)!;
    if (memberId.startsWith('ext:')) return memberId.split(':').pop() || memberId; // C8: 'Added Research-Bot', '@Research-Bot'
    if (isPersonId(memberId)) return this.s.people?.nameOf(memberId) ?? 'Former colleague'; // F-52: people of the organisation
    return this.s.org?.get(memberId)?.name ?? memberId;
  }

  private hadHumanText(conversationId: string, beforeSeq: number): boolean {
    return Boolean(this.s.db.get(
      `SELECT 1 FROM messages WHERE conversation_id = ? AND seq < ? AND author_kind = 'human' AND kind = 'text' LIMIT 1`,
      [conversationId, beforeSeq],
    ));
  }

  private deliver(message: Message, evidence?: WakeInitiatorEvidence): void {
    try {
      this.s.delivery?.onMessage(message, evidence, 'queued');
    } catch (error) {
      this.s.log?.error('delivery failed', { messageId: message.id, error: String(error) });
    }
  }

  private emitConversation(id: string): void {
    const conversation = this.convs.get(id);
    if (conversation) this.s.bus.emit('conversation.upserted', buildSummaries([conversation], this.repos())[0]);
  }
}

export function buildSummaries(conversations: Conversation[], repos: { conversations: ConversationRepo; messages: MessageRepo }): ConversationSummary[] {
  const ids = conversations.map(c => c.id);
  const members = repos.conversations.membersOf(ids);
  const openTasks = repos.conversations.openTasks(ids);
  const drafts = repos.conversations.drafts(ids);
  const rooms = repos.conversations.taskRooms(ids);
  return conversations.map(conversation => {
    const list = members.get(conversation.id) ?? [];
    const human = list.find(m => m.memberId === HUMAN_ID);
    const counts = human !== undefined && (isMeeting(conversation.settings) || chatSection({ settings: conversation.settings, members: list }) === 'main');
    const last = repos.messages.last(conversation.id);
    const unread = counts ? repos.messages.unreadCounts(conversation.id, HUMAN_ID, human.readSeq) : undefined;
    const summary: ConversationSummary = {
      ...conversation,
      members: list,
      unread: unread?.unread ?? 0,
      openTasks: openTasks.get(conversation.id) ?? 0,
    };
    if (unread?.important) summary.importantUnread = unread.important;
    if (last) summary.last = last; // whole: the client reads its preview from the chat's list, where it puts this row
    if (rooms.has(conversation.id)) summary.task = true;
    const draft = drafts.get(conversation.id);
    if (draft) summary.draft = draft;
    return summary;
  });
}

/** Folded out of the default chats.list: team rooms and system chats (only 'main' stays). */
export function isHidden(summary: ConversationSummary): boolean {
  return chatSection(summary) !== 'main';
}
