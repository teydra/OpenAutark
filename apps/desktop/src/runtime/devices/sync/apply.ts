// Writing what another device sent (pull.ts asks, this writes): a line that is newer than the one here – logical time `l`,
// then `at`, then `by` – is written through its kind and noted in this device's list with that version, so it travels on
// and comes back nowhere. An older copy never overwrites newer state. What a kind says stands (kind.ts `stands`: a deleted
// chat, a plan removed here) wins over any version, and its line then goes above the one it beat; a plan's removal does so
// a number of times only (accounts/removed-rows.ts).
// Owns: the newer-wins rule, the writing and what follows from it here. Never: asks another device or decides who may
// have what (access.ts).

import type { RuntimeServices } from '../../contracts.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { isStamp } from '../../../shared/stamp.ts';
import { removalMark, removedBy, withWord } from '../../accounts/only-me.ts';
import { holdsAgain } from '../../accounts/removed-rows.ts';
import { DevicesRepo } from '../repo.ts';
import { addTheirOwn, heldAs } from '../../company/rules.ts';
import { holdChats } from './chat-hold.ts';
import type { DeviceEntry } from '../../numbers/types.ts';
import { companyPcs, DeviceNumberBusy, madeByOther, taken, userOf, type Self, type Taken } from './access.ts';
import { complete, filledAgent, missingAt, SHORT } from './agent-setup.ts';
import { bringsBack, keepOne } from './keep-one.ts';
import { hangAgain, letGo, waits } from './hangs.ts';
import { areaKey } from './kinds/area.ts';
import { ASSIGNED, deviceOf, noteLeftOut, personKey } from './kinds/assigned.ts';
import { companyCounts, followed, markOrigin, moveStatus, takeSetup, withdrawnAt } from './employee.ts';
import { hashOf, OLD, type Entry, type Version } from './feed.ts';
import { selfId } from './home.ts';
import { KvRepo } from '../../store/kv.ts';
import { joinedAt } from './own-room.ts';
import { withPlan } from './plan-owner.ts';
import { seatAt } from './seat.ts';
import { meet } from './buried.ts';
import { laterOne, noteAgain, noteRoom, otherChat, removedChatMark, settledChat } from './chat-ref.ts';
import { Refused, Unreadable, type Ctx, type Kind, type Peer, type State, type Wire, type Written } from './kinds/kind.ts';
import { deliveryMessage, queueDelivery } from '../../chat/delivery-recovery.ts';
import type { DeviceSync } from './pull.ts';
import { waitsForWay } from './lane.ts';
import { errorText } from '../basics.ts';

/** What two states of a thing are compared by. */
export const hashState = (kind: Kind, state: State): string => hashOf(kind.compared ? kind.compared(state) : state);
/** The newer change wins (logical time first); two from before any sync: the device that was in the company first. */
function newer(wire: Wire, line: Entry, from: Peer, self: Self): boolean {
  if (wire.l === 0 && line.l === 0) return from.device.addedAt < self.device.addedAt || (from.device.addedAt === self.device.addedAt && from.device.n < self.device.n);
  if (wire.l !== line.l) return wire.l > line.l;
  return wire.at !== line.at ? wire.at > line.at : wire.by > line.by;
}

/** What an answer says of its lines (chats-first.ts). `inOrder`: a chat's come in their order. `past`: that PC weighs what a line says of its number's earlier things (buried.ts). */
export interface Answered { inOrder?: boolean; past?: boolean }

/** Writes the lines of an answer that are newer than what is here; returns those that did not work. The chat list hears of them once, at the end (chat-hold.ts). */
export async function applyLines(sync: DeviceSync, incoming: readonly unknown[], from: Peer, first: boolean, answered: Answered = {}): Promise<Array<[string, string]>> {
  const told = holdChats(sync.s);
  try { return await writeLines(sync, incoming, from, first, answered); } finally { told(); }
}

async function writeLines(sync: DeviceSync, incoming: readonly unknown[], from: Peer, first: boolean, { inOrder, past }: Answered): Promise<Array<[string, string]>> {
  const self = sync.self();
  if (!self) throw new WorkforceError('unavailable', 'This device has no number yet.');
  const { s } = sync;
  // Kind order (what a line names first), within a kind in the order made (a chat line's place here); who is a CEO before
  // whose a device is. A removed to-do comes last: what hangs on it is let go here (hangs.ts), which is a change of that row
  // and would beat the one that came with it.
  const made = (wire: Wire) => (inOrder && wire.k === 'messages' ? 0 : wire.k === ASSIGNED ? (wire.id.startsWith(personKey('')) ? 0 : 1) : typeof wire.s?.created_at === 'number' ? wire.s.created_at : wire.k === 'tasks' && !wire.s ? Number.MAX_SAFE_INTEGER : 0);
  const wires = incoming.filter((raw): raw is Wire => valid(sync, raw))
    .sort((a, b) => (sync.order.get(a.k)! - sync.order.get(b.k)!) || made(a) - made(b));
  // An id I made that another device still holds (a restored or reinstalled device): my counter never hands it out again.
  for (const wire of wires) if (isStamp(wire.id)) sync.numbers.atLeast(wire.id);
  const differentChat = otherChat(s.db);
  const failed: Array<[string, string]> = [];
  const applied: Array<{ took: Taken; existed: boolean; ctx: Ctx }> = [];
  const news: Array<() => void> = []; // told once all is written, in this order
  const partial: Array<{ took: Taken; ctx: Ctx; wire: Wire }> = [];
  let again = false; // what stands here goes out again
  const before = addTheirOwn(sync.numbers);
  const own = new Set(before); // as before this answer, each while they are a CEO here by the lines written so far: what a gift with the role brought goes back with the role
  const strangers = new Set<string>(); // people of this answer not taken here (users before devices, by the kind order): their devices are not asked for again
  const people = new Map(wires.filter((wire) => wire.k === 'users' && wire.s).map((wire) => [Number(wire.id), wire.s!.ref])); // whom this answer means by a number
  for (const wire of wires) {
    const key = `${wire.k}/${wire.id}`;
    try {
      if (wire.k === 'devices' && wire.s && otherPerson(sync, people, wire.s as unknown as DeviceEntry)) {
        sync.greeted.delete(from.id); // the lists once more before it is asked for again: their one rule numbers both alike, whichever line is newer
        throw new Error('that number is another person here: asked for again until both PCs number them alike');
      }
      const back = bringsBack(sync, wire, from.user);
      const took = wire.k === 'devices' && strangers.has(String(wire.s?.user)) ? undefined : taken(s, wire, self, from, () => sync.feed.get(wire.k, wire.id)?.by, back ? new Set() : own);
      if (!took && wire.k === 'users' && !sync.numbers.user(Number(wire.id))) strangers.add(wire.id);
      if (!took && wire.k === ASSIGNED && from.user.role === 'ceo' && deviceOf(sync.numbers, wire.id)) {
        const line = sync.feed.get(wire.k, wire.id);
        if (!line || newer(wire, line, from, self)) noteLeftOut(s.db, wire.id, wire.l, s.clock.now());
      }
      if (!took || sync.refused.has(`${key}@${wire.l}.${wire.at}`)) continue;
      const met = from.user.role === 'ceo' ? meet({ db: s.db, feed: sync.feed, now: s.clock.now(), self: self.id }, took.wire, self.user.role === 'ceo' && from.user.n === self.user.n && from.device.kind === 'pc', past) : undefined;
      if (met === 'again') again = true;
      const counted = typeof met === 'object' && met.take ? { ...met, take: met.take } : undefined;
      if (!counted && differentChat(took.wire)) continue;
      if (typeof met === 'string') continue;
      took.note = met?.note;
      if (took.back === 'rests') { // a plan each of two CEOs keeps their own word on (plan-owner.ts)
        sync.feed.past(took.wire.id, wire.l);
        continue;
      }
      if (wire.k === 'area' && isStamp(took.wire.id)) sync.numbers.atLeast(took.wire.id);
      let line = sync.feed.get(took.wire.k, took.wire.id);
      if (took.wire.s && line?.h === OLD && !sync.kinds.get(took.wire.k)!.has(took.wire.id)) continue; // removed here as old (feed.ts keptOld): it does not come back
      const stands = counted ? undefined : line && (laterOne(s.db, took.wire, line) ? 'came' : sync.kinds.get(wire.k)!.stands?.(took.wire.id, took.wire.s, line.gone, self.user.ref));
      if (line && stands === 'here' && line.gone && self.user.role === 'ceo') { // the other one goes on saying it: the removal goes out above it
        if (!newer(wire, line, from, self)) continue;
        if (wire.k !== 'accounts' || holdsAgain(s.db, took.wire.id, s.clock.now())) {
          // A plan's in this person's name, as it is their Remove that stands: another CEO may have removed it since, and a removal of theirs takes it from no PC of this person's (plan-owner.ts).
          const mark = wire.k === 'accounts' ? { h: removalMark(self.user.ref) } : {};
          sync.feed.put(took.wire.k, took.wire.id, { ...line, ...mark, l: Math.max(sync.feed.clock(), wire.l + 1), at: s.clock.now(), by: self.id });
          again = true;
          continue;
        }
      }
      if (line && took.back === 'stays') { // a member took it back: that goes to the company's other PC, above its change
        if (!newer(wire, line, from, self)) continue;
        sync.feed.put(took.wire.k, took.wire.id, { ...line, l: Math.max(sync.feed.clock(), wire.l + 1) });
        again = true;
        continue;
      }
      if (took.back === 'mine') { // a plan its owner keeps to themselves (plan-owner.ts), or a role that ended (company/role-words.ts): it goes out again, above what came
        if (line && !newer(wire, line, from, self)) continue;
        sync.feed.put(took.wire.k, took.wire.id, { ...line, gone: false, l: Math.max(sync.feed.clock(), wire.l + 1), at: s.clock.now(), by: self.id });
        again = true;
        continue;
      }
      const ctx: Ctx = { s, first: first && !took.person, ...(from.user.n === self.user.n ? { marks: true } : {}), from, at: wire.at, by: wire.by, ...(line ? { local: { at: line.at } } : {}), overtaken: () => {
        const now = sync.feed.get(took.wire.k, took.wire.id);
        return now !== undefined && !newer(took.wire, now, from, self);
      } };
      // A member's PC now back with a CEO can take the row of the very version it heard without the row.
      // Compare with the company's original version, not a local bump. Keep the version when the row returns.
      const withdrawn = line && wire.k === 'accounts' && wire.s && self.user.role === 'ceo' && from.user.role === 'ceo'
        ? withdrawnAt(s.db, line) : undefined;
      const settled = line && !counted && !stands && wire.k === 'conversations'
        ? settledChat(took.wire, line, { from: from.user.role === 'ceo', self: self.user.role === 'ceo' }, () => sync.kinds.get(wire.k)!.read(took.wire.id) as State | undefined)
        : undefined;
      if (line && settled === 'ours') { // the other PC read past this row before it could hold a reference: it goes out once more, under the version it has
        noteAgain(s.db, sync.feed, line, s.clock.now());
        again = true;
      }
      if (counted) {
        if (counted.take.l !== took.wire.l || counted.take.by !== took.wire.by) again = true;
        took.wire = { ...took.wire, ...counted.take };
        if (counted.drop) { // the deleted thing goes first, with all that hangs on it
          const gone: Taken = { ...took, wire: counted.drop, moves: [], note: undefined };
          await write(sync, gone, ctx, true, line);
          applied.push({ took: gone, existed: true, ctx });
          news.push(() => announce(sync, gone, true, ctx, self.id));
          line = sync.feed.get(took.wire.k, took.wire.id);
        }
      } else if (settled && settled !== 'ours') {
        took.wire = { ...took.wire, s: settled }; // identity only, no clock bump over an unseen edit or deletion
      } else if (line && wire.k === 'agents' && wire.s && line.h.startsWith(SHORT) && companyPcs(self, from)) {
        const here = sync.kinds.get(wire.k)!.read(wire.id) as State | undefined;
        if (!here) continue;
        const full = filledAgent(s.db, line, took.wire, here, from.id, (id) => {
          const peer = sync.peer(id);
          return !!peer && companyPcs(self, peer);
        }, (base) => newer(wire, base, from, self),
          () => ({ l: Math.max(sync.feed.clock(), wire.l + 1), at: s.clock.now(), by: self.id }));
        if (!full) continue;
        took.wire = full;
      } else if (line && withdrawn !== undefined) {
        const equal = wire.l === withdrawn && wire.at === line.at && wire.by === line.by;
        if (!equal && !newer(wire, { ...line, l: withdrawn }, from, self)) continue;
      } else if (line && !newer(wire, line, from, self)) {
        // A member took their to-do back, or shares it again after that: it counts, whatever was changed here meanwhile. The
        // version it got here for that did not go to their PC, so the next change made there counts by its time. The same for
        // the later choice of whose alone a plan is, and on a member's PC for the company's word on a plan of the company's.
        const counts = took.back === 'choice' || (took.back === 'company' && companyCounts(s.db, wire, line)) || (took.back === 'gone' ? !line.gone : took.back === 'theirs' && wire.at > line.at && (line.gone || wire.by === line.by));
        if (!counts && (stands !== 'came' || from.user.role !== 'ceo')) {
          // Two PCs gave out one number. The entry that lost on version is a different device, not an old copy.
          // Ask again: the holder here may move on the very next line. If not, compare lists on the next pull.
          if (wire.k === 'devices' && !line.gone && typeof wire.s?.key === 'string' && wire.s.key && !sync.numbers.deviceByKey(wire.s.key) && sync.numbers.device(Number(wire.id))) {
            throw new DeviceNumberBusy();
          }
          if (joined(sync, took.wire, ctx, line)) {
            applied.push({ took, existed: true, ctx });
            news.push(() => announce(sync, took, true, ctx, self.id));
            continue;
          }
          if (!line.gone) news.push(() => cameAgain(sync, took, from));
          if (!line.gone) failed.push(...withPlan(sync.feed, wire, wires, true));
          continue;
        }
        const here = took.back === 'choice' && took.wire.s ? sync.kinds.get(wire.k)!.read(took.wire.id) as State | undefined : undefined;
        if (here) took.wire = { ...took.wire, s: withWord(here, took.wire.s!), l: line.l + 1, at: s.clock.now(), by: self.id }; // the plan as it was changed here, with that choice
        else if (counts) took.wire = { ...took.wire, l: line.l + 1 }; // still that person's change, so the company's other PCs know it as one
        else if (!took.scoped) took.wire = { ...took.wire, l: line.l + 1, at: s.clock.now(), by: self.id }; // above the line it beats, so it wins on an older app too
      }
      // A plan this person changed on another PC of theirs, which may not have heard of a version this one let rest: it goes on above that one, or it is lost where that was made.
      if (wire.k === 'accounts' && took.wire.s && self.user.n === from.user.n && took.wire.l <= sync.feed.passed(took.wire.id)) {
        took.wire = { ...took.wire, l: sync.feed.clock(), at: s.clock.now(), by: self.id };
        again = true; // told also where the content is the same
      }
      if (took.back === 'gone') letGo(sync, took.wire.id, ctx);
      const existed = sync.kinds.get(took.wire.k)!.has(took.wire.id);
      const outcome = await write(sync, took, ctx, existed, line, self.user.role === 'member' ? wire.l : undefined);
      failed.push(...withPlan(sync.feed, took.wire, wires, existed));
      if (took.back === 'company') followed(s.db, wire, from.id, s.clock.now());
      sync.stuck.clear('refused', wire.k, wire.id);
      if (wire.k === ASSIGNED) for (const ref of before) if (personKey(ref) === took.wire.id) own[sync.numbers.userOf(ref)?.role === 'ceo' ? 'add' : 'delete'](ref);
      if (took.person || companyPcs(self, from)) { // the company's other PC passes on what a member changed: that member's word, like from their own PC
        const last = took.person ? from.user : userOf(s, wire.by);
        waits(s, took.wire, (task) => !last || (last.role !== 'ceo' && madeByOther(s, task, last)));
      }
      if (outcome === 'same') {
        if (line && !line.gone) news.push(() => cameAgain(sync, took, from));
        continue;
      }
      applied.push({ took, existed, ctx });
      news.push(() => announce(sync, took, existed, ctx, self.id));
      if (back) keepOne(sync); // before anything else is read or sent
      if (outcome === 'partial') partial.push({ took, ctx, wire });
    } catch (error) {
      if (error instanceof DeviceNumberBusy) {
        sync.greeted.delete(from.id);
        failed.push([wire.k, wire.id]);
        continue;
      }
      if (waitsForWay(s, error, wire, from.id)) continue; // its file comes later (lane.ts): nothing failed
      if (error instanceof Refused) {
        sync.refused.add(`${key}@${wire.l}.${wire.at}`);
        sync.stuck.mark('refused', wire.k, wire.id);
      } else {
        const source = wire.k === 'area' && self.user.role === 'ceo' ? areaKey(wire.id, self, from) : undefined;
        failed.push(source ?? [wire.k, wire.id]);
      }
      s.log.warn('synced thing not applied', { kind: wire.k, key: wire.id, peer: from.id, error: errorText(error) });
    }
  }
  // Written without a reference that came later in the same answer: once more.
  for (const { took, ctx, wire } of partial) {
    const kind = sync.kinds.get(took.wire.k)!;
    const line = sync.feed.get(took.wire.k, took.wire.id)!;
    try { if ((await write(sync, { ...took, note: undefined }, ctx, true, undefined)) === 'partial') failed.push([wire.k, wire.id]); else sync.feed.put(kind.name, took.wire.id, line); } catch (error) { s.log.warn('synced thing not completed', { kind: took.wire.k, key: took.wire.id, error: errorText(error) }); }
  }
  for (const tell of news) tell();
  if (self.user.role === 'ceo') for (const { took, ctx } of applied) if (took.wire.k === 'tasks' && took.wire.s) {
    try { hangAgain(sync, took.wire.id, ctx); } catch (error) { s.log.warn('what hung on a shared to-do not hung again', { key: took.wire.id, error: errorText(error) }); }
  }
  for (const { took } of applied) for (const move of took.moves) if (took.wire.k === 'tasks' && took.wire.id === move.id) moveStatus(s, move, took.person!);
  if (first && from.user.role === 'ceo' && applied.some(({ took }) => took.wire.k === 'agents')) retireSeed(s, from.id);
  if (applied.length || again) sync.poke();
  return failed;
}

/** Whether a device not held here yet is of a person whose number is another one's here (two PCs gave it at the same time). */
function otherPerson(sync: DeviceSync, people: ReadonlyMap<number, unknown>, device: DeviceEntry): boolean {
  const [here, there] = [sync.numbers.user(device.user), people.get(device.user)];
  return here !== undefined && there !== undefined && here.ref !== there && !(device.key && heldAs(sync.numbers, device));
}

function valid(sync: DeviceSync, raw: unknown): raw is Wire {
  const wire = raw as Wire;
  return Boolean(wire) && typeof wire.k === 'string' && sync.kinds.has(wire.k) && typeof wire.id === 'string' && wire.id.length > 0 && wire.id.length <= 1100
    && Number.isFinite(wire.l) && Number.isFinite(wire.at) && typeof wire.by === 'string' && (wire.s === null || (typeof wire.s === 'object' && !Array.isArray(wire.s)));
}

/**
 * An older state joins what is here (kind.ts `joins`); true when that moved something. The others hear of it from this device, under
 * the version it had: a newer one would say that this device knew all it holds by now when that was decided.
 */
function joined(sync: DeviceSync, { k, id, s: state }: Wire, ctx: Ctx, line: Entry): boolean {
  const kind = sync.kinds.get(k)!;
  if (!kind.joins || !state || line.gone || kind.skips?.(id, ctx, state) || !kind.has(id)) return false;
  return sync.s.db.tx(() => {
    kind.write(id, state, { ...ctx, older: true }, true);
    if (sync.feed.get(k, id)?.seq === line.seq) return false;
    const self = selfId(sync.s.db); // a line goes to every device but the one it names (serve.ts), and may not beat that one's own
    sync.feed.put(k, id, { l: line.l, at: line.by === self ? line.at : line.at - 1, by: self, h: hashState(kind, kind.read(id) as State) });
    return true;
  });
}

/** Writes one line and notes it with the version it came with; 'same': what is here says the same already. */
async function write(sync: DeviceSync, { wire, scoped, person, origin, note }: Taken, ctx: Ctx, existed: boolean, line: Entry | undefined, memberVersion?: number): Promise<'applied' | 'partial' | 'same'> {
  const kind = sync.kinds.get(wire.k)!;
  const { k, id, l, at, by, s: state } = wire;
  if (kind.skips?.(id, ctx, state)) return 'same';
  const gone = (value: State | null | undefined) => !value || Boolean(kind.removal?.(value));
  // Who removed a plan stays known, also under a later removal that names nobody (an older app's word of the same one).
  const mark = k !== 'accounts' ? '' : removalMark(wire.who ?? (line?.gone ? removedBy(line.h) : undefined))
    || (memberVersion === undefined ? '' : `member:${memberVersion}`);
  // A member's other PC (o) can be on an earlier app: its SQLite defaults look like a complete setup.
  const short = k === 'agents' && state && (wire.o || (scoped && !complete(state)));
  const hash = (value: State) => short ? missingAt(wire, value) : hashState(kind, value);
  const put = (version: Version) => {
    sync.feed.put(k, id, version);
    note?.(version);
    if (origin) markOrigin(sync.s.db, state ? { t: k, id } : { t: k, id, gone: true }, origin, sync.s.clock.now());
  };
  const keep = (value: State | null | undefined) => put({ l, at, by, gone: gone(value), h: value ? hash(value) : mark || removedChatMark(wire, sync.feed) });
  /** A copy here that can never be read is none to compare with: what arrives replaces it. */
  const readable = async () => {
    try { return await kind.read(id); } catch (error) { if (error instanceof Unreadable) return undefined; throw error; }
  };
  // The same content under another version (both held it before): only the version moves. Under the same one nothing does: a line that moves goes out again.
  const held = line !== undefined && line.l === l && line.at === at && line.by === by;
  if (line && !line.gone && state && !gone(state) && !(k === 'agents' && line.h.startsWith(SHORT))) {
    const here = await readable();
    if (here && hashState(kind, here) === hashState(kind, state) && !kind.firstLook?.checking(id)) {
      kind.firstLook?.beforePull(id, here.sha);
      if (kind.firstLook && ctx.overtaken?.()) return 'same';
      if (!held || line.h !== hashState(kind, here)) keep(here);
      return 'same';
    }
  }
  if (line?.gone && state === null) { if (!held) keep(null); return 'same'; }
  const after = (written: Written, here: State | undefined): 'applied' | 'partial' => {
    // 'kept': what the kind kept here differs from what came, and goes back as this device's change. What only joins stays under its own version.
    const kept = written === 'kept' && !(here && state && hashState(kind, here) === hashState(kind, state));
    if (kept && kind.joins && here && line && !line.gone) {
      sync.feed.settle(k, id, hashState(kind, here));
      sync.feed.past(id, l);
    } else if (kept) put({ l: Math.max(sync.feed.clock(), l + 1), at: sync.s.clock.now(), by: selfId(sync.s.db), h: here ? hash(here) : '' });
    else keep(typeof written === 'object' ? written.left : here ?? state);
    return written === true ? 'partial' : 'applied';
  };
  if (kind.async) {
    if (state === null) {
      const dropped = existed || kind.dropUnseen ? await kind.drop(id, ctx) : undefined;
      if (dropped === 'overtaken') return 'same';
      if (dropped === 'kept') return after('kept', await kind.read(id));
      keep(null);
      return 'applied';
    }
    const written = await kind.write(id, state, ctx, existed);
    if (written === 'overtaken') return 'same';
    return after(written, await readable());
  }
  return sync.s.db.tx(() => {
    if (state === null) {
      // What went here as an old message has no row, but its files are still noted.
      if ((existed || line?.h === OLD) && kind.drop(id, ctx) === 'kept') return after('kept', kind.read(id) as State | undefined);
      keep(null);
      return 'applied' as const;
    }
    const written = kind.write(id, state, ctx, existed) as Written;
    if (k === 'conversations' && ctx.marks) noteRoom(sync.s.db, wire);
    if (k === 'messages' && !existed && (person || scoped)) queueDelivery(sync.s.db, id, scoped ? sync.s.clock.now() : undefined);
    return after(written, kind.read(id) as State | undefined);
  });
}

/** The service event of an applied line, and what follows from it here. */
function announce(sync: DeviceSync, took: Taken, existed: boolean, ctx: Ctx, self: string): void {
  const { s } = sync;
  const wire = took.wire;
  if (wire.s === null) return;
  try {
    if (took.scoped) takeSetup(s, { t: wire.k, id: wire.id, row: wire.s }, self); // the agent the company moved here: its SYSTEM.md
    sync.kinds.get(wire.k)!.emit(wire.id, ctx, existed);
    // From a member: like a local send. On their PC: only the newest unanswered company line.
    if ((took.person || took.scoped) && wire.k === 'messages' && !existed) {
      const message = deliveryMessage(s, wire.id, took.scoped);
      if (message) s.delivery.onMessage(message, undefined, 'queued');
    }
  } catch (error) {
    s.log.warn('synced thing not announced', { kind: wire.k, key: wire.id, error: errorText(error) });
  }
}

/** A line known here came from one more device: nothing is written, but what it says can count by the word of that one (kind.ts `again`). */
function cameAgain(sync: DeviceSync, { wire }: Taken, from: Peer): void {
  try {
    if (wire.s) sync.kinds.get(wire.k)!.again?.(wire.id, wire.s, from);
  } catch (error) {
    sync.s.log.warn('synced thing not announced', { kind: wire.k, key: wire.id, error: errorText(error) });
  }
}

/** kv: the joining (its time) this PC's own first-run Manager was looked for after. */
const SEED = 'sync.seed_retired';

/**
 * This device joined the company of `from`: its own untouched first-run Manager goes, so the company keeps one chief of
 * staff. On a member's PC only when that is their seat; a company of their own keeps its Manager. The PC that founded the
 * company joined nobody: `from` joined it, and its Manager is the company's, written with or not. The seed was made before
 * the join, and this device's own row says when that was: the row of `from` came with the company's list and is dated when
 * the company added that PC, often long before this one had anything. Only a link from before there were lists says itself
 * who joined whom, and when. The seed was made here, and the change list names who made it: the company's Manager can be
 * older, run on this PC and carry no mark of the company, when the PC was in the company before and was set up anew.
 * Once per join: later the company's Manager can look like the seed – changed here, and its chats not here yet when another
 * of the company's PCs is asked for the first time.
 */
function retireSeed(s: RuntimeServices, from: string): void {
  const link = new DevicesRepo(s.db).get(from);
  const member = link?.joinedAs === 'employee';
  if (member && !seatAt(s.db, s.clock.now())) return;
  const row = s.db.get<{ at: number | null; founder: number }>(
    `SELECT CASE WHEN me.added_by IS NOT NULL THEN COALESCE(me.paired_at, me.added_at) END AS at, me.added_by IS NULL AND it.added_by IS NOT NULL AS founder
       FROM devices me LEFT JOIN devices it ON it.id = ? WHERE me.self = 1`, [from]);
  if (link?.joinedAs === undefined && row?.founder) return;
  const joined = (member ? joinedAt(s.db) : row?.at) ?? link?.pairedAt ?? s.clock.now();
  const kv = new KvRepo(s.db);
  if (kv.get<number>(SEED, 'joined') === joined) return;
  const seed = s.db.get<{ id: string }>(
    `SELECT a.id FROM agents a WHERE a.device_id IS NULL AND a.archived_at IS NULL AND a.template = 'manager' AND a.created_at < ?
       AND NOT EXISTS (SELECT 1 FROM feed f JOIN devices me ON me.self = 1 WHERE f.kind = 'agents' AND f.id = a.id AND f.by NOT IN ('', me.id))
       AND NOT EXISTS (SELECT 1 FROM kv WHERE ns = 'sync.origin' AND key = 'agents/' || a.id)
       AND NOT EXISTS (SELECT 1 FROM members x JOIN messages m ON m.conversation_id = x.conversation_id WHERE x.member_id = a.id AND m.author_kind = 'human')
     ORDER BY a.created_at LIMIT 1`, [joined])?.id;
  if (!s.db.get('SELECT 1 FROM agents WHERE archived_at IS NULL AND id IS NOT ?', [seed ?? null])) return; // none of the company's yet
  kv.set(SEED, 'joined', joined, s.clock.now());
  if (!seed) return;
  try {
    const chats = s.db.all<{ id: string }>(
      `SELECT conversation_id AS id FROM members WHERE member_id = ?
         AND conversation_id NOT IN (SELECT conversation_id FROM members WHERE kind = 'agent' AND member_id <> ?)`, [seed, seed]);
    s.org.archive(seed);
    for (const chat of chats) s.chats.remove(chat.id);
    s.log.info('own first-run Manager retired', { agentId: seed, chats: chats.length });
  } catch (error) {
    s.log.warn('own first-run Manager not retired', { agentId: seed, error: errorText(error) });
  }
}
