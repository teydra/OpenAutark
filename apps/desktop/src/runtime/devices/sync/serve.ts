// The answer to another device's 'feed.pull': the lines after its position that its user may have, each with what it
// points at ahead of it. A line that cannot be read here is named in the answer (skipped), so the asker asks again. An asker
// that sees the two devices' persons or roles differently (`who`) gets no line, only how it is here.
// Owns: one answer and the note of what the asker has. Never: who may have what (access.ts), pulling or links (pull.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import '../../../shared/api/methods-receipts.ts'; // the 'sync.seen' event (module augmentation)
import { removedBy } from '../../accounts/only-me.ts';
import { KvRepo } from '../../store/kv.ts';
import { endedByOther } from '../../company/heard.ts';
import { errorText } from '../basics.ts';
import { mayHave, outgoing, reached, shapeOut, type Self } from './access.ts';
import { goesAgain, removedChat, roomOfLine } from './chat-ref.ts';
import { SHORT, withoutSetup } from './agent-setup.ts';
import { withdrawnAt } from './employee.ts';
import { hashState } from './apply.ts';
import { chatLines, chatsNext, placeOf, START, type ChatsPlace } from './chats-first.ts';
import { hashOf, type Entry } from './feed.ts';
import { ASSIGNED, deviceKey, personKey } from './kinds/assigned.ts';
import type { Peer, State, Wire } from './kinds/kind.ts';
import { filesIn } from './kinds/rows.ts';
import { HAS_NS } from './notices.ts';
import { phoneChats } from './phone-chats.ts';
import { pruneSometimes } from './prune.ts';
import type { DeviceSync } from './pull.ts';
import { TABLE } from './tables.ts';

/** An answer's size at most (the channel takes frames up to 8 MiB). */
const PAGE_CHARS = 1_000_000;
/** What a phone or browser keeps (ui/pwa/units.ts). */
const PAGE_KINDS: ReadonlySet<string> = new Set(['people', 'conversations', 'agents', 'tasks', 'messages', 'reads']);

/** Whose the asking and the answering PC are and their roles, as one side sees it. Rows go between PCs only while both see the same. */
export type Who = [asker: string, answerer: string];
type Side = Pick<Peer, 'user'>;
export const whoOf = (asker: Side, answerer: Side): Who => [asker, answerer].map(({ user }) => `${user.ref}:${user.role}`) as Who;
export const sameWho = (said: unknown, here: Who): boolean => Array.isArray(said) && said[0] === here[0] && said[1] === here[1];

/** A request for lines, and its answer. `chats`: how far the asker's chats are; an answer with it brings only chats, and `next` stays; null: no chat is missing. `chatsFirst`: they go ahead of the other lines (chats-first.ts). */
export interface Ask { after?: number; epoch?: string; retry?: Array<[string, string]>; who?: Who; deviceUse?: boolean; relist?: boolean; chats?: ChatsPlace; chatsFirst?: boolean }
/** `skipped`: lines this device could not read for this answer – the asker asks for them again (`retry`). */
export interface Page { rows: Wire[]; next: number; more: boolean; epoch: string; who: Who; skipped?: Array<[string, string]>; chats?: ChatsPlace | null }
/**
 * `replay`: the peer went back (restored from a backup): lines up to here are sent to it even when it made them.
 * `unread`: lines the last answer to it could not read here (STATUS.md's Sync line names them).
 */
export interface Has { after: number; at: number; replay?: number; unread?: number }

/** 'feed.pull': the lines after the asker's position that its user may have. */
export async function servePage(sync: DeviceSync, params: unknown, id: string): Promise<Page> {
  const peer = sync.peer(id);
  if (!peer) throw new WorkforceError('forbidden', 'This device takes no sync from that device.');
  const ask = (params ?? {}) as Ask;
  const chatsFirst = peer.device.kind === 'pc' && ask.chatsFirst === true;
  if (peer.device.kind === 'pc' && !chatsFirst) await sync.ready; // a phone or browser takes PAGE_KINDS only, noted before the first look returns (pull.ts); so are the chats
  const self = sync.self();
  if (!self) throw new WorkforceError('unavailable', 'This device has no number yet.');
  const phone = phoneChats(sync.s, peer); // two CEOs: a phone gets its own person's chats only
  // Replay once to phones with the chat reference, including unchanged pre-upgrade lines.
  // An older PC cannot exchange the number lists before a replay of renamed rows. Keep its old list id too.
  const relist = peer.device.kind === 'pc' && ask.relist === true;
  const moves = sync.feed.moves;
  const epoch = epochFor(sync, self, peer) + (phone ? `.${phone.mark}` : '') + (relist ? sync.feed.movedMark() : peer.device.kind === 'pc' ? '' : '.refs');
  /** A PC that sees one of us as someone else's, or in another role, gets no row: it hears how it is here and asks again (pull.ts). */
  const differs = (): Page | undefined => {
    if (peer.device.kind !== 'pc') return undefined;
    if (relist && moves !== sync.feed.moves) throw new WorkforceError('unavailable', 'Numbers moved while reading the list.'); // never mix two sets of ids
    const now = sync.peer(id);
    const me = sync.self();
    if (now && me && sameWho(ask.who, whoOf(now, me))) { sync.agreed(id); return undefined; }
    return { rows: [], next: 0, more: false, epoch, who: whoOf(now ?? peer, me ?? self) };
  };
  const unlike = differs();
  if (unlike) return unlike;
  const latest = sync.feed.latest();
  const after = ask.epoch === epoch && Number.isSafeInteger(ask.after) && ask.after! >= 0 && ask.after! <= latest ? ask.after! : 0;
  const said = placeOf(ask, after, epoch, latest);
  const trusted = self.user.role === 'ceo' || peer.user.n === self.user.n; // a member's lines are weighed there by what stands there then (employee.ts: an agent archived since): they keep their order
  const place = chatsFirst && trusted ? chatsNext(sync, said, after, epoch) : undefined;
  const ordinary = () => servePage(sync, { ...ask, chatsFirst: false }, id);
  if (chatsFirst && !place) return ordinary();
  const replay = noteHas(sync, peer, after);
  const rows: Wire[] = [];
  const out: Wire[] = [];
  const added = new Set<string>();
  const skipped: Array<[string, string]> = [];
  let chars = 0;
  const add = async (kind: string, key: string, line = sync.feed.get(kind, key)): Promise<void> => {
    if (!line || added.has(`${kind}/${key}`) || (peer.device.kind !== 'pc' && !PAGE_KINDS.has(kind))) return;
    // An older same-user PC would relay this unknown unit as company data. After upgrading it asks once by key (position.ts).
    if (kind === 'settings' && key === 'profile.deviceUse' && ask.deviceUse !== true) return;
    if (kind === 'area' && !mayHave(sync.s, { k: kind, id: key, s: null }, self, peer)) return;
    added.add(`${kind}/${key}`);
    let wire: Wire | undefined;
    try {
      wire = await wireOf(sync, line, peer.device.kind === 'pc' && peer.user.n === self.user.n);
    } catch (error) { // the position moves past it: the asker keeps it and asks for it again – unless that can change nothing
      if (sync.unreadable(kind, key, error)) return;
      sync.s.log.warn('sync: not read, asked for again', { kind, key, peer: id, error: errorText(error) });
      skipped.push([kind, key]);
      return;
    }
    if (!wire) return;
    // Even non-members can receive a removal. Only the same person's PCs get the reference.
    if (!wire.s && peer.device.kind === 'pc' && peer.user.n === self.user.n) Object.assign(wire, removedChat(line));
    for (const due of outgoing(sync.s, wire, self, peer)) {
      const one = phone ? phone.give(due) : due;
      if (!one || !mayHave(sync.s, one, self, peer)) continue;
      if (one.k === 'devices' && one.s && !sync.numbers.user(Number(one.s.user))) continue; // whose it is nobody here knows: no other device could place it
      if (peer.device.kind === 'pc' && one.k === 'devices' && one.s?.removedAt !== undefined && endedByOther(sync.s.db, sync.numbers, String(one.s.key), self.device.key)) continue; // told signed only (company/heard.ts)
      for (const [parent, parentKey] of needs(one)) await add(parent, parentKey, parent === 'users' ? userLine(sync, parentKey, self.id) : undefined);
      if (one.k === ASSIGNED) for (const [parent, parentKey] of theirDevices(sync, one)) await add(parent, parentKey);
      const shaped = shapeOut(sync.s, one, self, peer);
      chars += JSON.stringify(shaped).length;
      rows.push(shaped);
      out.push(one);
    }
  };
  if (place) {
    let far: ChatsPlace = { epoch, since: place.upTo, next: null };
    let looked = 0;
    for (const [line, then] of chatLines(sync.s.db, sync.feed, place.since, place.upTo, place.next, sync.pageSize)) {
      if (line && !(place.since > 0 && line.by === id && line.seq > replay)) await add(line.kind, line.id, line);
      if (++looked < sync.pageSize && chars <= PAGE_CHARS) continue;
      far = { ...place, next: then };
      break;
    }
    const unlikeNow = differs(); // decided while the rows were read
    if (unlikeNow) return unlikeNow;
    if (!far.next && place.next === START && !rows.length && !skipped.length) return { ...await ordinary(), chats: null }; // no chat changed: no answer of its own for that
    if (out.length) reached(sync.s, out, self, peer);
    return { rows, next: after, more: true, epoch, who: whoOf(peer, self), chats: far, ...(skipped.length ? { skipped } : {}) };
  }
  for (const pair of Array.isArray(ask.retry) ? ask.retry.slice(0, sync.pageSize) : []) if (Array.isArray(pair)) await add(String(pair[0]), String(pair[1]));
  // A phone or browser goes past the lines it takes nothing of in one step: where a company syncs many files they are nearly
  // the whole list, and page by page its first load was hundreds of empty answers.
  const lines = sync.feed.after(after, sync.pageSize, peer.device.kind === 'pc' ? undefined : PAGE_KINDS);
  const end = sync.feed.latest(); // read with the lines: what is noted while they are sent comes with the next answer
  let next = after;
  let cut = lines.length === sync.pageSize;
  for (const line of lines) {
    next = line.seq;
    if (line.kind === 'messages' && !line.gone && said && line.seq <= said.since) continue; // it came with its chat
    if (after > 0 && line.by === id && line.seq > replay && !goesAgain(sync.s.db, line)) continue; // it wrote that itself
    await add(line.kind, line.id, line);
    if (chars > PAGE_CHARS) { cut = true; break; }
  }
  // A phone knows it is done when its last ask gets the SAME position back. If another folder entry arrives
  // between every ask, do not move that finish line. Keep the actual acknowledgement for receipts and pruning.
  const folders = peer.device.kind !== 'pc' && after > 0 && !lines.length && after < end && sync.feed.onlyFolders(after, end);
  if (!cut && !folders) next = end;
  const meanwhile = differs(); // decided while the rows were read
  if (meanwhile) return meanwhile;
  if (out.length) reached(sync.s, out, self, peer);
  if (skipped.length) { // noteHas() wrote this answer's position without a count: none is the default
    const kv = new KvRepo(sync.s.db);
    const now = kv.get<Has>(HAS_NS, String(peer.device.n));
    if (now) kv.set(HAS_NS, String(peer.device.n), { ...now, unread: skipped.length } satisfies Has, sync.s.clock.now());
  }
  return { rows, next, more: (folders ? end : next) < sync.feed.latest(), epoch, who: whoOf(peer, self), ...(skipped.length ? { skipped: skipped.slice(0, sync.pageSize) } : {}) };
}

/**
 * This list's id for `peer`: a member's device starts over when its chats changed (old lines of a chat it joined), any
 * device when it became another person's or its person's role changed – what was held back for the one is due to the other.
 * A company's PC asks a member's from the start once more with the app that lets them take a to-do back ('.back'; '.areas'
 * before it): what they deleted or made private until then goes from there too. A CEO's phone starts over whenever one of
 * the other CEO's own chats is left out for it or comes back: servePage puts their mark (phone-chats.ts) behind this id.
 */
function epochFor(sync: DeviceSync, self: Self, peer: Peer): string {
  if (peer.user.n === self.user.n) return sync.feed.epoch();
  if (peer.user.role === 'ceo') return sync.feed.epoch() + (self.user.role === 'member' ? '.back' : '.other');
  const chats = sync.s.db.all<{ id: string }>('SELECT conversation_id AS id FROM members WHERE member_id = ? AND left_at IS NULL ORDER BY 1', [peer.user.ref]);
  return `${sync.feed.epoch()}.${hashOf(chats.map((chat) => chat.id)).slice(0, 12)}`;
}

/** Keeps what `peer` has of this list (the delivery ticks and STATUS.md read it); returns how far lines are replayed to it. */
function noteHas(sync: DeviceSync, peer: Peer, after: number): number {
  const kv = new KvRepo(sync.s.db);
  const before = kv.get<Has>(HAS_NS, String(peer.device.n));
  const replay = before && after < before.after ? sync.feed.latest() : before?.replay ?? 0;
  kv.set(HAS_NS, String(peer.device.n), { after, at: sync.s.clock.now(), ...(replay > after ? { replay } : {}) } satisfies Has, sync.s.clock.now());
  if (after > (before?.after ?? 0)) { sync.s.bus.emit('sync.seen', {}); pruneSometimes(sync.s.db, sync.numbers, sync.s.clock.now(), sync.s.log); }
  return replay;
}

/** A line's state as it is here now; undefined: it stays here. */
export async function wireOf(sync: DeviceSync, line: Entry, ownPc = true): Promise<Wire | undefined> {
  const kind = sync.kinds.get(line.kind);
  if (!kind) return undefined;
  const chat = !line.gone && (line.kind === 'reads' || line.kind === 'chat_notes')
    ? sync.s.db.get<{ chatRef: string; chatCreatedAt: number }>('SELECT chat_ref AS chatRef, created_at AS chatCreatedAt FROM conversations WHERE id = ?', [line.id]) : undefined;
  const room = ownPc ? roomOfLine(sync.s.db, line) : undefined;
  const state = line.gone && !kind.removal ? null : (await kind.read(line.id)) ?? null;
  if (!state && !line.gone && !(kind.retract && kind.has(line.id))) return undefined;
  if (line.kind === 'agents' && state && line.h.startsWith(SHORT)) {
    if (sync.self()?.user.role !== 'member') return undefined;
    return { k: line.kind, id: line.id, l: line.l, at: line.at, by: line.by, s: withoutSetup(state) };
  }
  // A withdrawal heard as a member can never speak for the company, not even before the gift settles.
  if (line.kind === 'accounts' && line.gone && sync.self()?.user.role === 'ceo' && withdrawnAt(sync.s.db, line) !== undefined) return undefined;
  const who = line.gone && line.kind === 'accounts' ? removedBy(line.h) : undefined;
  return { k: line.kind, id: line.id, l: line.l, at: line.at, by: line.by, s: state, ...chat, ...room, ...(who ? { who } : {}) };
}

/** A person's line, for their device's: one who came with the lists alone has none until the next look, and gets it here – at 0, as there (pull.ts). */
function userLine(sync: DeviceSync, key: string, self: string): Entry | undefined {
  const kind = sync.kinds.get('users');
  const state = sync.feed.get('users', key) ? undefined : kind?.read(key) as State | undefined;
  if (kind && state) sync.feed.put('users', key, { l: 0, at: 0, by: self, h: hashState(kind, state) });
  return sync.feed.get('users', key);
}

/**
 * Whose a person's devices are goes in one answer, ahead of the line that makes them a CEO: from the moment another PC holds
 * them for a CEO who has a device it takes no more for them by this one's word (company/rules.ts mayMove), and what was
 * given with that step or before it would be refused there for good. The way back too: who is no CEO any more goes ahead of
 * what they gave back.
 */
function theirDevices(sync: DeviceSync, wire: Wire): Array<[string, string]> {
  const ref = wire.s?.role === 'ceo' ? sync.numbers.users().find((user) => personKey(user.ref) === wire.id)?.ref : wire.s?.user;
  const owner = typeof ref === 'string' ? sync.numbers.userOf(ref) : undefined;
  const gave = wire.s?.from; // who is no CEO any more: their role goes with what they gave back
  const lines: Array<[string, string]> = typeof gave === 'string' && sync.numbers.userOf(gave)?.role === 'member' ? [[ASSIGNED, personKey(gave)]] : [];
  if (owner?.role === 'ceo') for (const device of sync.numbers.devices()) if (device.user === owner.n) lines.push(['devices', String(device.n)], [ASSIGNED, deviceKey(device)]);
  return lines;
}

/** What a line points at, sent ahead of it: a device's person; a row's chat, parent task, manager, space and the stored files it names. */
function needs(wire: Wire): Array<[string, string]> {
  const row = wire.s;
  if (row && wire.k === 'devices') return [['users', String(row.user)]];
  if (!row || !TABLE.has(wire.k)) return [];
  const out: Array<[string, string]> = [];
  const add = (kind: string, key: unknown) => { if (typeof key === 'string' && key) out.push([kind, key]); };
  if (wire.k === 'messages' || wire.k === 'tasks' || wire.k === 'chat_notes') add('conversations', row.conversation_id);
  if (wire.k === 'tasks') add('tasks', row.parent_id);
  if (wire.k === 'calendar_events') add('tasks', row.task_id);
  if (wire.k === 'agents') add('agents', row.manager_id);
  if (wire.k === 'agents' || wire.k === 'conversations') add('spaces', row.space_id);
  if (wire.k !== 'files') for (const file of filesIn(row)) add('files', file);
  return out;
}
