// Owns: importance, the notification brake and the notifications themselves; it consumes a message's pending id.
// One delivery path for live messages, held recordings and startup replay. The pending id belongs to the message;
// its deletion and all wakes (including no wake) are one transaction. Notifications run outside it, never on replay.
// DeliveryRouter owns addresses, guards, tasks and steering. This service owns importance, the brake and notifications.
// People share a brake across chats, so do a plugin's lines; agents have one per chat, the owner has none. A braked message is demoted in storage too, so its badge matches its push.
// All human members except the author hear non-silent lines; quiet lines only reach explicit mentions. The owner's
// level applies in notify/service.ts, a colleague's here; agent-only and team rooms never notify. With two CEOs a line in the
// other one's own chat with an agent (own-pair.ts) is told to that one, as to a colleague, and never rings here.
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { isPersonId } from '../../shared/model/people.ts';
import '../contracts/people.ts';
import { previewText } from '../../shared/text/chat-names.ts';
import { chatSection } from '../../shared/text/chat-sections.ts';
import type { DeliveryService, WakeInitiatorEvidence } from '../contracts.ts';
import { messageLevel, type Member, type Message } from '../../shared/model/chat.ts';
import { deliveryMessage } from './delivery-recovery.ts';
import { DeliveryRouter, type DeliveryDeps } from './delivery-route.ts';
import { ImportantBrake, type ImportantBrakeOptions, type LoopGuardOptions } from './loop-guard.ts';
import { quietPickupLine } from './quiet-pickup.ts';
import { chatTitleFor } from './titles.ts';
import { answerIds } from '../devices/sync/answers.ts';
import { ownChats } from './own-pair.ts';
import { externalMemberLabel, isPluginAuthor, pluginLimitKey } from '../../shared/model/external-contacts.ts';
import { isTaskRoom } from '../tasks/thread.ts';
import { levelAllows } from '../notify/levels.ts';
import { callLine } from '../../shared/model/call.ts';
import { existsSync } from 'node:fs';
import type { RuntimeServices } from '../contracts.ts';
import { retakeOf } from '../voice/retake.ts';
import { wroteIn } from '../agents/held-turns.ts';


export { chatWakeKey, type DeliveryDeps } from './delivery-route.ts';

/** The important brake's scope for a person of the organisation and for a plugin: all their chats together (agents: per chat). */
const PERSON_BRAKE_SCOPE = 'people';

export class DeliveryServiceImpl implements DeliveryService {
  private readonly s: DeliveryDeps;
  /** Who a text message wakes and the loop guards (chat/delivery-route.ts). */
  private readonly router: DeliveryRouter;
  private readonly brake: ImportantBrake;
  private readonly dictation: DictationWait;

  constructor(deps: DictationWaitDeps, options: LoopGuardOptions & ImportantBrakeOptions & { dictationWaitMs?: number } = {}) {
    this.s = deps;
    this.router = new DeliveryRouter(deps, options);
    this.brake = new ImportantBrake(options);
    this.dictation = new DictationWait(deps, options.dictationWaitMs);
    deps.bus?.on('message.removed', ({ conversationId }) => this.router.retract(conversationId)); // a deleted question takes its nudge along
  }

  onMessage(message: Message, evidence?: WakeInitiatorEvidence, source?: 'queued' | 'replay'): void {
    if (!this.dictation.hold(message, updated => this.deliver(updated, source, undefined, true))) this.deliver(message, source, evidence);
  }

  recover(): number {
    let count = 0;
    for (const { message_id, scoped } of this.s.db.all<{ message_id: string; scoped: number }>('SELECT * FROM pending_deliveries ORDER BY rowid')) {
      try {
        const message = deliveryMessage(this.s, message_id, Boolean(scoped));
        if (message) { this.onMessage(message, undefined, 'replay'); count++; }
      } catch (error) {
        this.s.log?.warn('redelivery failed', { messageId: message_id, error: String(error) });
      }
    }
    return count;
  }

  private deliver(message: Message, source?: 'queued' | 'replay', evidence?: WakeInitiatorEvidence, held = source === 'replay'): void {
    if (message.kind === 'status') {
      // Real task progress breaks agent ping-pong.
      if (message.meta.status?.type.startsWith('task_')) this.router.progress(message.conversationId);
      return;
    }
    if (message.state === 'streaming') return;
    if (message.kind === 'answer' && message.authorKind === 'human') this.router.progress(message.conversationId); // B-076: a person's click is their line – it ends agent ping-pong
    if (message.silent && message.kind !== 'text') return;
    let notify: (() => void) | undefined;
    let written = false;
    const route = () => {
      if (message.kind === 'text') {
        const claim = this.s.db.run('DELETE FROM pending_deliveries WHERE message_id=?', [message.id]);
        if (source && !claim.changes) return; // consumed or removed; explicit call delivery needs no pending id
      }
      if (source !== 'replay' && quietPickupLine(message)) this.quietArrived(message);
      const members = this.s.chats.members(message.conversationId);
      if (message.kind === 'text' && message.authorKind === 'agent') this.router.withdrawNudge(message, members); // quiet lines too: one of us spoke here
      if (message.silent && !message.mentions.some(id => id !== message.authorId && (id === HUMAN_ID || members.some(m => m.memberId === id && m.kind !== 'external')))) return;
      const important = this.important(message);
      if (source !== 'replay') notify = () => this.notifyHumans(message, members, important);
      this.router.route(message, members, important, evidence, held);
      written = message.authorKind === 'human' && !message.silent;
    };
    try { this.s.db.tx(route); } finally { notify?.(); }
    if (written) wroteIn(this.s, message.conversationId); // 3.1.37: a turn held in this chat goes on
  }

  /** Whether the message counts as important: never a quiet one (K4); an agent's, a person's or a plugin's past the brake not. */
  private important(message: Message): boolean {
    if (messageLevel(message) !== 'important') return false;
    const person = message.authorKind === 'human' && isPersonId(message.authorId); // F-52: not the owner
    const plugin = isPluginAuthor(message.authorId);
    if ((message.authorKind !== 'agent' && !person && !plugin) || message.kind !== 'text') return true;
    const author = plugin ? `plugin:${pluginLimitKey(message.authorId)}` : message.authorId; // a new title is no new plugin
    const verdict = this.brake.important(person || plugin ? PERSON_BRAKE_SCOPE : message.conversationId, author, message.createdAt);
    if (verdict === 'braking') this.braked(message);
    if (verdict !== 'ok') this.demote(message); // stored as normal: the red badge agrees with the push it does not get
    return verdict === 'ok';
  }

  /** K4 round 3: a person's quiet line – the chat's agents with no turn running pick it up a little later (dispatcher.quietArrived). */
  private quietArrived(message: Message): void {
    try {
      const agents = this.s.chats.members(message.conversationId).filter(m => m.kind === 'agent' && !m.leftAt).map(m => m.memberId);
      if (agents.length) this.s.dispatcher?.quietArrived?.(agents);
    } catch (error) {
      this.s.log?.warn('quiet pickup on arrival failed', { messageId: message.id, error: String(error) });
    }
  }

  private demote(message: Message): void {
    try { this.s.chats.demote?.(message.id); } catch (error) {
      this.s.log?.warn('demoting a braked important message failed', { messageId: message.id, error: String(error) });
    }
  }

  /** The first important message over the brake: one quiet line says that they count as normal now. */
  private braked(message: Message): void {
    const name = isPersonId(message.authorId) ? this.s.people?.nameOf(message.authorId) ?? 'a colleague' : this.s.org?.get(message.authorId)?.name ?? externalMemberLabel(message.authorId) ?? message.authorId;
    this.s.log?.warn('important brake', { conversationId: message.conversationId, authorId: message.authorId });
    try {
      this.s.chats.status(message.conversationId, {
        type: 'note', text: `Important messages from ${name} count as normal for now: more than ${this.brake.max} in ${Math.round(this.brake.windowMs / 60_000)} minutes`,
        details: { guard: 'important', authorId: message.authorId },
      });
    } catch (error) {
      this.s.log?.warn('important brake line failed', { messageId: message.id, error: String(error) });
    }
  }

  /** Every human member (not the author) of the chat is told, by one rule; a quiet line only the one it @mentions. */
  private notifyHumans(message: Message, members: Member[], isImportant: boolean): void {
    if (message.authorId === SYSTEM_ID || callLine(message)) return; // 3.1.91: a call's line is heard in the call, never pushed
    try {
      const chat = this.s.chats.get(message.conversationId);
      if (chat && chatSection({ settings: chat.settings, members }) === 'team') return; // muted under Team activity
      const author = isPersonId(message.authorId) ? this.s.people?.nameOf(message.authorId) ?? 'Colleague' : this.s.org?.get(message.authorId)?.name ?? externalMemberLabel(message.authorId) ?? message.authorId; // F-52
      const plugin = isPluginAuthor(message.authorId);
      const own = chat && ownChats(this.s);
      const theirs = chat && own?.others(chat, members) ? own.of(chat, members) : undefined; // the other CEO, whom `human` means in this chat
      for (const member of members) {
        const id = member.memberId;
        if (member.leftAt || id === message.authorId || (id !== HUMAN_ID && !isPersonId(id))) continue;
        const named = message.mentions.includes(id);
        if (message.silent && !named) continue;
        // an agent or a plugin rings with push only – its @mention rings only where the chat is set to "Mentions and tasks"
        const important = isImportant || (named && ((message.authorKind !== 'agent' && !plugin) || chat?.settings.notifications === 'mentions'));
        const kind = important ? 'important' : 'reply';
        if ((id !== HUMAN_ID || theirs) && !levelAllows(chat?.settings.notifications, kind)) continue; // the owner's level is applied by the notification service
        // K2: the chat as this member sees it – in a room of two it starts with the author's name ("Tom · Video schneiden"), so it is the title.
        // A plugin is no member: a room of two is named after the agent, so the plugin's own name stands before it.
        const room = chatTitleFor(this.s, message.conversationId, id);
        const notice = {
          kind,
          title: members.length > 2 || plugin || isTaskRoom(this.s, message.conversationId) ? (room ? `${author} · ${room}` : author) : (room || author),
          body: previewText(message.body, message.attachments, 160),
          conversationId: message.conversationId,
          taskId: message.taskId,
        } as const;
        if (id === HUMAN_ID && !theirs) this.s.notifications?.notify(notice);
        else if (this.s.bus) {
          const event = { personId: theirs ?? id, ...notice };
          if (theirs && message.authorKind === 'agent' && message.kind === 'text' && message.state === 'final'
            && members.some(m => m.kind === 'agent' && m.memberId === message.authorId && m.leftAt === undefined)) {
            answerIds.set(event, message.id);
          }
          this.s.bus.emit('person.notice', event);
        }
      }
    } catch (error) {
      this.s.log?.warn('message notification failed', { messageId: message.id, error: String(error) });
    }
  }
}

/** How long a recording waits for its transcript before it is delivered as it is. */
export const DICTATION_WAIT_MS = 60_000;

export type DictationWaitDeps = DeliveryDeps & Partial<Pick<RuntimeServices, 'stt' | 'files'>>;

const isRecording = (mime: unknown) => typeof mime === 'string' && /^(audio|video)\//i.test(mime.split(';')[0].trim());

export class DictationWait {
  private readonly s: DictationWaitDeps;
  private readonly waitMs: number;
  private readonly held = new Map<string, { message: Message; release: (message: Message) => void; timer: ReturnType<typeof setTimeout>; retake?: true }>();
  private listening = false;

  constructor(deps: DictationWaitDeps, waitMs = DICTATION_WAIT_MS) {
    this.s = deps;
    this.waitMs = waitMs;
  }

  /** True when the message is held now (its delivery comes later, once). */
  hold(message: Message, release: (message: Message) => void): boolean {
    if (this.held.has(message.id)) return true;
    if (this.awaitsRetake(message, release)) return true;
    if (!this.awaitsTranscript(message) || !this.listen()) return false;
    this.held.set(message.id, { message, release, timer: this.timer(message.id, this.waitMs) });
    return true;
  }

  private timer(id: string, ms: number): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => this.done(id), ms);
    (timer as { unref?: () => void }).unref?.();
    return timer;
  }

  /**
   * A voice message with its fast transcript that is heard again for an agent without ears (voice/retake.ts) waits for
   * the tagged text, as long as a recording waits for its transcript (DICTATION_WAIT_MS); true when it is held now.
   */
  private awaitsRetake(message: Message, release: (message: Message) => void): boolean {
    const retake = retakeOf(this.s);
    if (!retake || !this.listen()) return false;
    const entry = { message, release, timer: this.timer(message.id, this.waitMs), retake: true as const };
    this.held.set(message.id, entry);
    if (retake.hold(message, (updated) => this.done(message.id, updated))) return true;
    this.drop(message.id);
    return false;
  }

  /** Messages held right now (tests). */
  size(): number { return this.held.size; }

  private awaitsTranscript(message: Message): boolean {
    if (message.authorKind !== 'human' || message.kind !== 'text' || message.state !== 'final' || message.silent || message.body.trim()) return false;
    if (message.meta?.dictation) return false;
    const file = (message.attachments ?? []).find((attachment) => isRecording(attachment.mime));
    if (!file || !this.s.files) return false;
    try {
      if (existsSync(this.s.files.path(file.fileId))) return this.s.stt?.state() === 'ready'; // written here: transcribed here
      return this.s.files.get(file.fileId) !== undefined; // B-080 F6: written on another PC – its row update brings the text
    } catch { return false; }
  }

  /** One listener for the whole service, added on first use. */
  private listen(): boolean {
    if (this.listening) return true;
    if (!this.s.bus) return false;
    this.s.bus.on('message.updated', (message) => {
      const entry = this.held.get(message.id);
      if (!entry || entry.retake || !(message.body.trim() || message.meta?.dictation)) return; // a retake's own end releases it
      this.drop(message.id);
      if (!this.awaitsRetake(message, entry.release)) this.release(entry.release, message); // its transcript came: heard again first, or now
    });
    this.s.bus.on('message.removed', ({ id }) => this.drop(id)); // deleted while it waited: nobody is woken for it
    this.listening = true;
    return true;
  }

  /** Lets go of a held message without delivering it; returns what was held. */
  private drop(id: string) {
    const entry = this.held.get(id);
    if (!entry) return undefined;
    this.held.delete(id);
    clearTimeout(entry.timer);
    return entry;
  }

  private done(id: string, updated?: Message): void {
    const entry = this.drop(id);
    if (entry) this.release(entry.release, updated ?? entry.message);
  }

  private release(release: (message: Message) => void, message: Message): void {
    try { release(message); } catch (error) {
      this.s.log?.warn('held dictation not delivered', { messageId: message.id, error: String(error) });
    }
  }
}
