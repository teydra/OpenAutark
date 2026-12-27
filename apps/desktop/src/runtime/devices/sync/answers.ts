// The writing PC tells the other CEO's phones (person.notice) and gives that CEO's linked PCs a live hint.
// Only a matching, locally stored answer in an already known chat can ring. Either can arrive first.
// Owns: these fleeting hints. Never: sends text, relays a hint, advances a read mark or rings on history alone.

import type { EventMap } from '../../../shared/api/events.ts';
import { callLine } from '../../../shared/model/call.ts';
import { messageLevel, type Message } from '../../../shared/model/chat.ts';
import { parseStamp } from '../../../shared/stamp.ts';
import { previewText } from '../../../shared/text/chat-names.ts';
import { chatSection } from '../../../shared/text/chat-sections.ts';
import { ownChats } from '../../chat/own-pair.ts';
import { chatTitleFor } from '../../chat/titles.ts';
import { levelAllows } from '../../notify/levels.ts';
import { isTaskRoom } from '../../tasks/thread.ts';
import { finite, plain } from '../basics.ts';
import type { DeviceSync } from './pull.ts';

type Notice = EventMap['person.notice'];
// Only delivery's live decision, not a task, replay or any other person.notice. No new field on the bus.
export const answerIds = new WeakMap<Notice, string>();

export interface AnswerHint { id: string; conversationId: string; l: number }
interface Pending extends AnswerHint { from: string; owner: string; sender: string; until: number }

const valid = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 256 && !id.includes('\0');
const LIMIT = 512;

/** The way from an id to the one it has after its user and PC took other numbers: every id of a source `u.d` that moved, also one that is no row here; its counter stays. */
function mover(ids: ReadonlyArray<readonly [from: string, to: string]>): (id: string) => string {
  const sourceOf = (id: string): string => id.slice(0, id.lastIndexOf('.'));
  const by = new Map(ids.map(([from, to]): [string, string] => [sourceOf(from), sourceOf(to)]));
  return (id) => {
    const at = parseStamp(id);
    const source = at && by.get(`${at.user}.${at.device}`);
    return source ? `${source}.${at.counter}` : id;
  };
}

export class AnswerNotices {
  private readonly core: DeviceSync;
  private readonly ceoPc: (id: string) => boolean;
  private pending = new Map<string, Pending>();
  private seen = new Set<string>();

  constructor(core: DeviceSync, ceoPc: (id: string) => boolean) {
    this.core = core;
    this.ceoPc = ceoPc;
  }

  private other(id: string): string | undefined {
    if (!this.ceoPc(id)) return undefined;
    const user = this.core.peer(id)?.user;
    return user?.kind === 'human' && user.role === 'ceo' && user.status === 'active' ? user.ref : undefined;
  }

  attach(peers: Set<string>, send: (id: string, answer: AnswerHint) => void): () => void {
    const { s, feed } = this.core;
    const off = s.bus.on('person.notice', notice => {
      const id = answerIds.get(notice);
      const { conversationId, personId } = notice;
      if (!id || !conversationId) return;
      const own = ownChats(s);
      if (!own?.several || own.me === personId || !own.isCeo(personId) || own.inChat(conversationId) !== personId) return;
      const line = feed.get('messages', id);
      if (!line || line.gone || line.by !== this.core.self()?.id) return;
      for (const peer of peers) if (this.other(peer) === personId) send(peer, { id, conversationId, l: line.l });
    });
    const check = (m: Message) => { if (this.pending.has(m.id)) this.check(m.id); };
    const created = s.bus.on('message.created', check);
    const updated = s.bus.on('message.updated', check);
    return () => { off(); created(); updated(); this.pending.clear(); this.seen.clear(); };
  }

  receive(value: unknown, from: string): void {
    if (!plain(value)) return;
    const { id, conversationId, l } = value;
    if (!valid(id) || !valid(conversationId) || !finite(l) || !Number.isSafeInteger(l) || l < 1 || this.seen.has(id) || this.pending.has(id)) return;
    const { s } = this.core;
    const sender = this.other(from);
    const own = ownChats(s);
    if (!sender || !own?.several || own.me === sender || own.inChat(conversationId) !== own.me) return;
    // Remember admission, not display: a duplicate after expiry or disconnect is not a new answer.
    if (this.seen.size >= LIMIT) this.seen.delete(this.seen.values().next().value!);
    this.seen.add(id);
    if (this.pending.size >= LIMIT) this.pending.delete(this.pending.keys().next().value!);
    this.pending.set(id, { from, id, conversationId, l, sender, owner: own.me, until: s.clock.now() + 60_000 });
    this.check(id);
  }

  private check(id: string): void {
    const hint = this.pending.get(id);
    if (!hint) return;
    const { s, feed } = this.core;
    const { conversationId, from, sender, owner, until } = hint;
    if (s.clock.now() >= until || this.other(from) !== sender) { this.pending.delete(id); return; }
    const line = feed.get('messages', id);
    if (!line || line.l < hint.l) return;
    this.pending.delete(id);
    if (line.gone || line.l !== hint.l || line.by !== from) return;
    const m = s.chats.message(id);
    if (!m || m.conversationId !== conversationId || m.kind !== 'text' || m.state !== 'final' || m.authorKind !== 'agent' || callLine(m)) return;
    const chat = s.chats.get(conversationId);
    const own = ownChats(s);
    const members = s.chats.members(conversationId);
    if (!chat || !own?.several || own.me !== owner || own.of(chat, members) !== owner || isTaskRoom(s, conversationId)) return;
    const agent = s.org.get(m.authorId);
    if (!agent || agent.archivedAt !== undefined || !members.some(a => a.kind === 'agent' && a.memberId === m.authorId && a.leftAt === undefined)) return;
    const person = members.find(a => a.kind === 'human' && a.leftAt === undefined);
    if (!person || chatSection({ settings: chat.settings, members }) === 'team') return;
    const named = m.mentions.includes(person.memberId);
    if (m.silent && !named) return;
    const level = chat.settings.notifications;
    const kind = messageLevel(m) === 'important' || (named && level === 'mentions') ? 'important' : 'reply';
    if (!levelAllows(level, kind)) return;
    s.notifications.notify({
      kind, conversationId, taskId: m.taskId,
      title: chatTitleFor(s, conversationId, person.memberId) || agent.name,
      body: previewText(m.body, m.attachments, 160),
    }, { pcOnly: true });
  }

  offline(peer: string): void {
    for (const [id, hint] of this.pending) if (hint.from === peer) this.pending.delete(id);
  }

  renamed(ids: ReadonlyArray<readonly [string, string]>): void {
    if (!ids.length) return;
    const move = mover(ids);
    this.seen = new Set([...this.seen].map(move));
    this.pending = new Map([...this.pending.values()].map(hint => [move(hint.id), { ...hint, id: move(hint.id), conversationId: move(hint.conversationId) }]));
  }
}
