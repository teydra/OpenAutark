// A chat's lines for a device of the company that no link reaches (29.12.2026), as texts over the public relays (texts.ts):
//   row    a line made on this PC, as the sync sends it (sync/serve.ts), with its chat where that device has not got it yet. To
//          the PCs and phones without a link that may see it: what a person wrote, and to a phone also what an agent answered in a
//          chat this phone wrote into this way. The next link brings all of it again with the change list, where the same version
//          counts once, so a row may be lost or refused here without a loss, and what still waits is dropped once a link stands.
//   send   a phone's line: the call 'messages.send' it would have made over its link, served by the same method with the scope the
//          phone has at that moment. Its `clientId` becomes the line's id, so a line that comes again over the link is the same one.
//          The phone hears of it by the row of the line it wrote.
//   note   to a phone of this PC's own person: the notice of a line it was given this way ('notify', as over its link), so that a
//          closed screen says something came. Shown when it comes, kept for an hour.
//   no     that line cannot be written: why, for the phone's screen. 'unavailable': not this way, it waits for a link.
// Files, voice messages and saved secrets wait for a link.
// Owns: which lines go this way, and to whom. Never: the rules of a chat (sync/access.ts, the method's own), the order or the
// confirmation (texts.ts), or the change list's position of a device: a row that went this way still counts as not sent there.

import type { EventMap } from '../../../shared/api/events.ts';
import type { ClientScope } from '../../../shared/api/protocol.ts';
import type { Message } from '../../../shared/model/chat.ts';
import type { Plain } from '../../../shared/link/find/messages.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { RpcAttach } from '../../http/types.ts';
import { KvRepo } from '../../store/kv.ts';
import { mayHave, outgoing, reached, shapeOut } from '../sync/access.ts';
import { applyLines } from '../sync/apply.ts';
import type { Peer, Wire } from '../sync/kinds/kind.ts';
import { HAS_NS } from '../sync/notices.ts';
import { phoneChats } from '../sync/phone-chats.ts';
import type { DeviceSync } from '../sync/pull.ts';
import { sameWho, whoOf, wireOf, type Has } from '../sync/serve.ts';
import type { Msg, Read, Texts } from './texts.ts';

/** The change list has a line's entry by then. */
const NOTED_MS = 300;
/** More than this waits for the link: the oldest go first, as the change list brings them all. */
const MOST = 200;
/** An agent's answer goes to a phone that wrote into its chat this way so long ago at most. */
const ANSWERS_MS = 24 * 60 * 60_000;
/** Lines remembered as given to a device, so that a later change of one does not send it again. */
const GIVEN = 1000;
const SEND_KEYS = new Set(['conversationId', 'chatRef', 'roomPublished', 'body', 'mentions', 'priority', 'silent', 'replyTo', 'clientId', 'ultra', 'marks', 'via', 'speech']);
/** The notice of a line given to a phone: sent after the line, for a chat it got one of so long ago at most, and kept so long. */
const NOTE_AFTER_MS = 1000;
const NOTE_CHAT_MS = 10 * 60_000;
const NOTE_KEEP_MS = 60 * 60_000;
/** Never again another answer: the phone has to say so. Everything else may pass. */
const FINAL = new Set(['bad_request', 'not_found', 'conflict', 'forbidden']);

export interface TextChatsDeps {
  s: Pick<RuntimeServices, 'db' | 'bus' | 'clock' | 'log'>;
  texts: Texts;
  /** The company's sync, once it runs. */
  sync(): DeviceSync | undefined;
  rpc: RpcAttach;
  /** A phone's scope as its row gives it now (phones/scope.ts), and whether it only waits for one. */
  scope(id: string): ClientScope | undefined;
  held(id: string): boolean;
  /** The other devices of the company, and whether a link to one stands. */
  devices(): ReadonlyArray<{ id: string; key: string }>;
  online(id: string): boolean;
}

interface Failure { code: string; message: string; details?: unknown }

const plain = <T>(value: T): Plain => JSON.parse(JSON.stringify(value)) as Plain;
/** Dictated words; a recording, or words said in a live call, need the link. */
const wordsOnly = (speech: unknown): boolean => speech === undefined || (!!speech && typeof speech === 'object' && !['recording', 'live', 'stay', 'call'].some((name) => name in speech));
const rowId = (message: string): string => `row|${message}`;

/** One call as over the phone's link: attached for this call only, so its scope is the one of this moment. */
export function oneCall(rpc: RpcAttach, scope: ClientScope, method: string, params: unknown): Promise<{ result?: unknown; error?: Failure }> {
  return new Promise((resolve) => {
    let hear: ((data: unknown) => void) | undefined, over = false, detach: (() => void) | undefined;
    const end = (answer: { result?: unknown; error?: Failure }): void => {
      if (over) return;
      over = true;
      queueMicrotask(() => detach?.()); // the server is still in its own step
      resolve(answer);
    };
    detach = rpc.attach({
      send: (frame) => { const answer = frame as { id?: unknown; result?: unknown; error?: Failure }; if (answer.id === 1) end(answer); },
      close: () => end({ error: { code: 'unavailable', message: 'This device was let go.' } }),
      onMessage: (listener) => { hear = listener; },
      onClose: () => undefined,
    }, scope);
    hear?.({ id: 1, method, params });
  });
}

export class TextChats {
  private readonly deps: TextChatsDeps;
  /** `<phone key>|<chat>`: when this phone wrote into it this way. */
  private readonly wrote = new Map<string, number>();
  private readonly given = new Set<string>();
  /** `<phone key>|<chat>`: when a line of it was last given to this phone. */
  private readonly gave = new Map<string, number>();
  private readonly offs: Array<() => void> = [];
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private line: Promise<void> = Promise.resolve();

  constructor(deps: TextChatsDeps) {
    this.deps = deps;
    deps.texts.reads('send', (from, msg) => this.sent(from, msg));
    deps.texts.reads('row', (from, msg) => this.row(from, msg));
    const { bus } = deps.s;
    this.offs.push(
      bus.on('message.created', (message) => this.said(message)),
      bus.on('message.updated', (message) => this.said(message)),
      bus.on('message.removed', ({ id }) => this.drop((_msg, at) => at === rowId(id))),
      bus.on('numbers.changed', () => this.look()),
      bus.on('notify', (notice) => this.notice(notice)),
    );
  }

  stop(): void { for (const off of this.offs) off(); for (const timer of this.timers) clearTimeout(timer); this.timers.clear(); }

  /** A link to this device stands: the change list brings the rows. */
  linked(id: string): void {
    const key = this.deps.devices().find((one) => one.id === id)?.key;
    if (key) this.deps.texts.forget(key, (msg) => msg.kind === 'row');
  }

  // ---------------------------------------------------------------- to a device

  /** A line that may go: made here, whole, and by a person, or by an agent in a chat a phone wrote into. */
  private said(message: Message): void {
    if (message.state !== 'final' || message.attachments.length || message.meta.secrets?.length) return;
    if (message.authorKind !== 'human' && message.authorKind !== 'agent') return;
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      for (const { id, key } of this.deps.devices()) {
        if (this.deps.online(id) || (message.authorKind === 'agent' && !this.answers(key, message.conversationId))) continue;
        this.next(() => this.give(id, key, message.id, message.conversationId));
      }
    }, NOTED_MS);
    timer.unref?.();
    this.timers.add(timer);
  }

  private answers(key: string, chat: string): boolean {
    const at = this.wrote.get(`${key}|${chat}`);
    return at !== undefined && this.deps.s.clock.now() - at < ANSWERS_MS;
  }

  /** One after another, so the lines keep their order. */
  private next(step: () => Promise<void>): Promise<void> {
    this.line = this.line.then(step).catch((error: unknown) => {
      this.deps.s.log.warn('a line did not go over the relays, the next link brings it', { error: error instanceof Error ? error.message : String(error) });
    });
    return this.line;
  }

  /** `again`: this device asks for a line it may already have had. */
  private async give(id: string, key: string, message: string, chat: string, again = false): Promise<void> {
    const { texts } = this.deps, sync = this.deps.sync(), mark = `${key}|${message}`, waits = texts.waiting(key).includes(rowId(message));
    if (!sync || (!waits && !again && this.given.has(mark))) return;
    const self = sync.self(), peer = sync.peer(id);
    if (!self || !peer || (peer.device.kind !== 'pc' && !this.deps.scope(id))) return;
    const line = sync.feed.get('messages', message);
    if (!line || line.gone || (line.by !== self.id && !again)) return; // each PC sends what was made on it
    const after = new KvRepo(sync.s.db).get<Has>(HAS_NS, String(peer.device.n))?.after ?? 0;
    const about = sync.feed.get('conversations', chat);
    const out: Wire[] = [];
    const phone = peer.device.kind === 'pc' ? undefined : phoneChats(sync.s, peer);
    for (const one of [about && about.seq > after ? about : undefined, line]) {
      const wire = one && await wireOf(sync, one, peer.user.n === self.user.n);
      if (!wire?.s) continue;
      for (const due of outgoing(sync.s, wire, self, peer)) {
        const goes = phone ? phone.give(due) : due;
        if (goes?.s && mayHave(sync.s, goes, self, peer)) out.push(goes);
      }
    }
    if (!out.some((one) => one.k === 'messages' && one.id === message)) return; // not theirs to see
    const msg: Msg = { ...plain({ who: whoOf(peer, self), rows: out.map((one) => shapeOut(sync.s, one, self, peer)) }), kind: 'row' };
    if (this.deps.online(id)) return; // a link came up meanwhile
    if (waits) texts.forget(key, (_msg, at) => at === rowId(message)); // it was changed before it went out
    if (!texts.send(key, rowId(message), msg)) return;
    reached(sync.s, out, self, peer);
    this.given.add(mark);
    if (peer.device.kind !== 'pc') this.gave.set(`${key}|${chat}`, this.deps.s.clock.now());
    if (this.given.size > GIVEN) this.given.delete(this.given.values().next().value!);
    const rows = texts.waiting(key).filter((at) => at.startsWith('row|'));
    const most = new Set(rows.slice(0, Math.max(0, rows.length - MOST)));
    if (most.size) texts.forget(key, (_msg, at) => most.has(at));
  }

  /** The notice of a line that went this way: by the rules of a phone's link (rpc/server.ts), and gone with its chat being read. */
  private notice(data: EventMap['notify']): void {
    const chat = data.conversationId;
    if (!chat || data.kind === 'call' || data.to === 'pc') return;
    if (data.clear) return this.drop((msg) => msg.kind === 'note' && (msg.data as { conversationId?: string } | undefined)?.conversationId === chat);
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      const sync = this.deps.sync(), self = sync?.self(), now = this.deps.s.clock.now();
      for (const { id, key } of this.deps.devices()) {
        const at = this.gave.get(`${key}|${chat}`);
        if (at === undefined || now - at > NOTE_CHAT_MS || this.deps.online(id) || data.notDevice === id || (data.onlyDevice && data.onlyDevice !== id)) continue;
        if (!self || sync?.peer(id)?.user.n !== self.user.n || !this.deps.scope(id)) continue;
        this.deps.texts.send(key, `note|${chat}|${now}`, { kind: 'note', data: plain(data) }, { until: Math.floor((now + NOTE_KEEP_MS) / 1000) });
      }
    }, NOTE_AFTER_MS);
    timer.unref?.();
    this.timers.add(timer);
  }

  private drop(which: (msg: Msg, id: string) => boolean): void { for (const { key } of this.deps.devices()) if (this.deps.texts.waiting(key).length) this.deps.texts.forget(key, which); }

  /** Whose a device is changed, or it was removed: what was meant for the person before does not go there. */
  private look(): void {
    const sync = this.deps.sync(), self = sync?.self();
    if (!sync || !self) return;
    for (const { id, key } of this.deps.devices()) {
      if (!this.deps.texts.waiting(key).length) continue;
      const peer = sync.peer(id);
      this.deps.texts.forget(key, (msg) => msg.kind === 'row' && !(peer && sameWho(msg.who, whoOf(peer, self))));
    }
  }

  // ---------------------------------------------------------------- from a device

  private idOf(key: string): string | undefined { return this.deps.devices().find((one) => one.key === key)?.id; }

  /** A row of another PC, by the rules of the change list: only lines and their chats, only while both see each other the same. */
  private async row(from: string, msg: Msg): Promise<Read> {
    const sync = this.deps.sync(), id = this.idOf(from);
    if (!sync) return 'later';
    const self = sync.self(), peer: Peer | undefined = id === undefined ? undefined : sync.peer(id);
    if (!self || !peer || peer.device.kind !== 'pc' || !sameWho(msg.who, whoOf(self, peer))) return 'refused';
    const rows = (Array.isArray(msg.rows) ? msg.rows : []) as unknown as Wire[];
    if (!rows.length || rows.length > 4 || rows.some((one) => !one || typeof one !== 'object' || (one.k !== 'messages' && one.k !== 'conversations') || !one.s || one.by === self.id)) return 'refused';
    const failed = await applyLines(sync, rows, peer, false);
    return failed.length ? 'refused' : 'kept'; // the next link brings it, those behind it need not wait
  }

  /** A phone's line, written as if it had come over the phone's link. */
  private async sent(from: string, msg: Msg): Promise<Read> {
    const id = this.idOf(from);
    if (id === undefined) return 'refused';
    const scope = this.deps.scope(id);
    if (!scope) return this.deps.held(id) ? 'later' : 'refused';
    const params = msg.params as Record<string, unknown> | undefined, clientId = params?.clientId;
    if (!params || typeof params !== 'object' || typeof clientId !== 'string' || !clientId || typeof params.conversationId !== 'string' || params.chatRef === undefined || !wordsOnly(params.speech) || Object.keys(params).some((name) => !SEND_KEYS.has(name))) return 'refused';
    // The chat's number may be another by now, and this phone hears of it over a link only: its chatRef is what it meant.
    const chat = typeof params.chatRef === 'string' ? this.deps.s.db.get<{ id: string }>('SELECT id FROM conversations WHERE chat_ref = ?', [params.chatRef])?.id : undefined;
    const { result, error } = chat === undefined ? { error: { code: 'unavailable', message: 'This chat is not on this PC.' } as Failure }
      : await oneCall(this.deps.rpc, scope, 'messages.send', { ...params, conversationId: chat });
    if (chat !== undefined && error && !FINAL.has(error.code)) return 'later';
    if (error) {
      const no = { id: clientId, code: error.code, message: error.message.slice(0, 500), ...(error.details === undefined ? {} : { details: error.details }) };
      if (!this.deps.texts.send(from, `no|${clientId}`, { ...plain(no), kind: 'no' })) this.deps.texts.send(from, `no|${clientId}`, { kind: 'no', id: clientId, code: no.code, message: no.message });
      return 'kept';
    }
    const message = result as Message;
    this.wrote.set(`${from}|${message.conversationId}`, this.deps.s.clock.now());
    const timer = setTimeout(() => { this.timers.delete(timer); void this.next(() => this.give(id, from, message.id, message.conversationId, true)); }, NOTED_MS);
    this.timers.add(timer);
    return 'kept';
  }
}
