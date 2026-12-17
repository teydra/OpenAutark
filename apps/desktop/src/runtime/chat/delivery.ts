// Owns: importance, the notification brake and the notifications themselves; it consumes a message's pending id.
// One delivery path for live messages, held recordings and startup replay. The pending id belongs to the message;
// its deletion and all wakes (including no wake) are one transaction. Notifications run outside it, never on replay.
// DeliveryRouter owns addresses, guards, tasks and steering. This service owns importance, the brake and notifications.
// A trusted bridge may interrupt; other external senders never do. People share a brake across chats, agents have
// one per chat, the owner has none. A braked message is demoted in storage too, so its badge matches its push.
// All human members except the author hear non-silent lines; quiet lines only reach explicit mentions. The owner's
// level applies in notify/service.ts, a colleague's here; agent-only and team rooms never notify.
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { isPersonId } from '../../shared/model/people.ts';
import '../contracts/people.ts';
import { previewText } from '../../shared/text/chat-names.ts';
import { chatSection } from '../../shared/text/chat-sections.ts';
import type { DeliveryService, WakeInitiatorEvidence } from '../contracts.ts';
import { messageLevel, type Member, type Message } from '../../shared/model/chat.ts';
import { announceMentions, mentionedExternalAgents, revokeOnChatRemoval, revokeOnRemoval } from '../bridges/external-agents.ts';
import { deliveryMessage } from './delivery-recovery.ts';
import { DeliveryRouter, type DeliveryDeps, type RouteOptions } from './delivery-route.ts';
import { ImportantBrake, type ImportantBrakeOptions } from './loop-guard.ts';
import { quietPickupLine } from './quiet-pickup.ts';
import { chatTitleFor } from './titles.ts';
import { isTaskRoom } from '../tasks/thread.ts';
import { levelAllows } from '../notify/levels.ts';
import { DictationWait, type DictationWaitDeps } from './delivery-dictation.ts';
import { callLine } from '../../shared/model/call.ts';

export { chatWakeKey, type DeliveryDeps } from './delivery-route.ts';

/** The important brake's scope for a person of the organisation: all their chats together (agents: per chat). */
const PERSON_BRAKE_SCOPE = 'people';

export class DeliveryServiceImpl implements DeliveryService {
  private readonly s: DeliveryDeps;
  /** Who a text message wakes and the loop guards (chat/delivery-route.ts). */
  private readonly router: DeliveryRouter;
  private readonly brake: ImportantBrake;
  private readonly dictation: DictationWait;

  constructor(deps: DictationWaitDeps, options: RouteOptions & ImportantBrakeOptions & { dictationWaitMs?: number } = {}) {
    this.s = deps;
    this.router = new DeliveryRouter(deps, options);
    this.brake = new ImportantBrake(options);
    this.dictation = new DictationWait(deps, options.dictationWaitMs);
    revokeOnChatRemoval(deps); // C8: whether or not an external agent is connected
    deps.bus?.on('message.removed', ({ conversationId }) => this.router.retract(conversationId)); // a deleted question takes its nudge along
  }

  onMessage(message: Message, evidence?: WakeInitiatorEvidence, source?: 'queued' | 'replay'): void {
    if (!this.dictation.hold(message, updated => this.deliver(updated, source))) this.deliver(message, source, evidence);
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

  private deliver(message: Message, source?: 'queued' | 'replay', evidence?: WakeInitiatorEvidence): void {
    if (message.kind === 'status') {
      // Real task progress breaks agent ping-pong.
      if (message.meta.status?.type.startsWith('task_')) this.router.progress(message.conversationId);
      revokeOnRemoval(this.s, message); // C8: a removed external agent's token
      return;
    }
    if (message.state === 'streaming') return;
    if (message.kind === 'answer' && message.authorKind === 'human') this.router.progress(message.conversationId); // B-076: a person's click is their line – it ends agent ping-pong
    if (message.silent && message.kind !== 'text') return;
    let notify: (() => void) | undefined;
    const route = () => {
      if (message.kind === 'text') {
        const claim = this.s.db.run('DELETE FROM pending_deliveries WHERE message_id=?', [message.id]);
        if (source && !claim.changes) return; // consumed or removed; explicit call delivery needs no pending id
      }
      if (source !== 'replay' && quietPickupLine(message)) this.quietArrived(message);
      const members = this.s.chats.members(message.conversationId);
      const external = mentionedExternalAgents(message, members);
      if (message.kind === 'text' && message.authorKind === 'agent') this.router.withdrawNudge(message, members); // quiet lines too: one of us spoke here
      if (message.silent && !external.length && !message.mentions.some(id => id !== message.authorId && (id === HUMAN_ID || members.some(m => m.memberId === id && m.kind !== 'external')))) return;
      const important = this.important(message);
      if (source !== 'replay') notify = () => { this.notifyHumans(message, members, important); announceMentions(this.s, message, external); };
      this.router.route(message, members, important, external, evidence);
    };
    try { this.s.db.tx(route); } finally { notify?.(); }
  }

  /** Whether the message counts as important: never a quiet one (K4) or an untrusted external author's; an agent's, a person's or a trusted connector's past the brake not. */
  private important(message: Message): boolean {
    if (messageLevel(message) !== 'important') return false;
    const external = message.authorKind === 'external';
    if (external && !trustedExternal(message)) return false;
    const person = message.authorKind === 'human' && isPersonId(message.authorId); // F-52: not the owner
    if ((message.authorKind !== 'agent' && !person && !external) || message.kind !== 'text') return true;
    const verdict = this.brake.important(person ? PERSON_BRAKE_SCOPE : message.conversationId, message.authorId, message.createdAt);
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

  /** The first important message over the brake: one quiet line says that they count as normal now. */
  private demote(message: Message): void {
    try { this.s.chats.demote?.(message.id); } catch (error) {
      this.s.log?.warn('demoting a braked important message failed', { messageId: message.id, error: String(error) });
    }
  }

  private braked(message: Message): void {
    const name = isPersonId(message.authorId) ? this.s.people?.nameOf(message.authorId) ?? 'a colleague' : this.s.org?.get(message.authorId)?.name ?? message.authorId;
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
      const external = message.authorKind === 'external';
      // External ids end with their display label ('ext:tg:<id>:<name> (Telegram)').
      const author = external ? message.authorId.split(':').pop() ?? message.authorId
        : isPersonId(message.authorId) ? this.s.people?.nameOf(message.authorId) ?? 'Colleague' : this.s.org?.get(message.authorId)?.name ?? message.authorId; // F-52
      for (const member of members) {
        const id = member.memberId;
        if (member.leftAt || id === message.authorId || (id !== HUMAN_ID && !isPersonId(id))) continue;
        const named = !external && message.mentions.includes(id);
        if (message.silent && !named) continue;
        // an agent rings with push only – its @mention rings only where the chat is set to "Mentions and tasks"
        const important = isImportant || (named && (message.authorKind !== 'agent' || chat?.settings.notifications === 'mentions'));
        const kind = important ? 'important' : 'reply';
        if (id !== HUMAN_ID && !levelAllows(chat?.settings.notifications, kind)) continue; // the owner's level is applied by the notification service
        // K2: the chat as this member sees it – in a room of two it starts with the author's name ("Tom · Video schneiden"), so it is the title.
        const room = chatTitleFor(this.s, message.conversationId, id);
        const notice = {
          kind,
          title: members.length > 2 || isTaskRoom(this.s, message.conversationId) ? (room ? `${author} · ${room}` : author) : (room || author),
          body: previewText(message.body, message.attachments, 160),
          conversationId: message.conversationId,
          taskId: message.taskId,
        } as const;
        if (id === HUMAN_ID) this.s.notifications?.notify(notice);
        else this.s.bus?.emit('person.notice', { personId: id, ...notice });
      }
    } catch (error) {
      this.s.log?.warn('message notification failed', { messageId: message.id, error: String(error) });
    }
  }
}

/** B-050 K8 (e): a connector's message that bridges/external-rpc.ts marked trusted (only a trusted token's important one). */
function trustedExternal(message: Message): boolean {
  return message.authorKind === 'external' && (message.meta.bridge as { trusted?: unknown } | undefined)?.trusted === true;
}
