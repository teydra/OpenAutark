// The delivery receipt of a chat line: a line is on device n when n has asked for what comes after it (kv 'sync.has',
// pull.ts) – no timeouts, no 'not sent'. For the chat's ticks (ui/chat/receipts.ts): per line the other devices that hold
// it (by name) and the members whose device holds it – an agent where it runs (its home device; none = this device, which
// holds every line it shows), a person on any of their devices. Read from this device's own store only.
// The third tick ("read"): per line also the agents that had it in a model call – the mark set as soon as a call had it
// (chat/had-line.ts, also while the turn still runs; for an agent of another PC what that PC answered, had-ask.ts) or, for
// an agent of this PC, its cursor (members.read_seq, moved when a turn ends done: agents/turn-finish.ts) is at or past the
// line's seq here. A phone cannot work that out itself: it numbers lines by their time and holds no cursor of an agent, so
// this device answers per line.
// Owns: that reading. Never: guesses – a device whose position is not known here does not count.

import type { RuntimeServices } from '../../contracts.ts';
import { DevicesRepo } from '../repo.ts';
import { KvRepo } from '../../store/kv.ts';
import { Feed } from './feed.ts';
import { HAS_NS, type Has } from './pull.ts';
import { hadLine } from '../../chat/had-line.ts';

/** What the ticks read of one line: the devices (names) that hold it besides this one, the members it reached and, of those, the agents that had it in a model call. */
export interface LineReceipt { on: string[]; members: string[]; seen: string[] }

/** At most this many lines per call (the ticks of the visible own lines). */
export const MAX_LINES = 200;

export function lineReceipts(s: Pick<RuntimeServices, 'db' | 'org' | 'numbers'>, conversationId: string, ids: readonly string[]): Record<string, LineReceipt> {
  const numbers = s.numbers;
  const me = numbers?.self();
  if (!numbers || !me) return {};
  const feed = new Feed(s.db, () => 0);
  const kv = new KvRepo(s.db);
  const devices = numbers.devices().filter((device) => device.n !== me.device);
  const repo = new DevicesRepo(s.db);
  const taken = new Map(devices.map((device) => [device.n, kv.get<Has>(HAS_NS, String(device.n))?.after ?? 0]));
  /** An agent's home device by its number (the mesh knows devices by their key until P4 numbers them everywhere). */
  const numberOf = (meshId: string): number | undefined => { const key = repo.get(meshId)?.publicKey; return key ? numbers.deviceByKey(key)?.n : undefined; };
  const members = s.db.all<{ member_id: string; kind: string; read_seq: number | null }>('SELECT member_id, kind, read_seq FROM members WHERE conversation_id = ? AND left_at IS NULL', [conversationId]);
  /** Each agent member's PC, looked up once for all lines: 'none' = it runs on the PC whose store this is; undefined = unreadable or not numbered. */
  const pcOf = new Map<string, number | 'none' | undefined>();
  for (const member of members) {
    if (member.kind !== 'agent') continue;
    let home: string | undefined;
    try { home = s.org.get(member.member_id)?.deviceId; } catch { continue; }
    // No deviceId = it runs on the PC whose store this is (sync keeps an agent's own PC as no id: tables.ts; all 25 agents of teydra-server have none), and this PC holds the line it answers for.
    pcOf.set(member.member_id, home ? numberOf(home) : 'none');
  }
  // The cursor counts only for an agent that runs on THIS PC. Where another PC runs it, the cursor in this store is a copy that starts at "what is here" (sync/tables.ts) and says nothing; its mark here is what that PC answered (had-ask.ts).
  const cursor = (member: { member_id: string; read_seq: number | null }) => { const n = pcOf.get(member.member_id); return n === 'none' || n === me.device ? member.read_seq ?? 0 : 0; };
  const hadTo = new Map(members.filter((member) => member.kind === 'agent')
    .map((member) => [member.member_id, Math.max(cursor(member), hadLine(s.db, conversationId, member.member_id))]));
  const out: Record<string, LineReceipt> = {};
  for (const id of ids.slice(0, MAX_LINES)) {
    const line = feed.get('messages', id);
    const own = s.db.get<{ seq: number }>('SELECT seq FROM messages WHERE id = ? AND conversation_id = ?', [id, conversationId]); // the line's number in THIS chat here – the one the agents' cursors count in (not the feed's)
    if (!line || line.gone || !own) continue; // only this chat's own lines
    const holds = new Set(devices.filter((device) => taken.get(device.n)! >= line.seq).map((device) => device.n));
    const reached = members.filter((member) => {
      if (member.kind === 'agent') {
        const n = pcOf.get(member.member_id);
        return n === 'none' || n === me.device || (n !== undefined && holds.has(n));
      }
      const user = numbers.userOf(member.member_id);
      return Boolean(user) && (user!.n === me.user || devices.some((device) => device.user === user!.n && holds.has(device.n)));
    }).map((member) => member.member_id);
    const seen = reached.filter((memberId) => (hadTo.get(memberId) ?? 0) >= own.seq);
    out[id] = { on: devices.filter((device) => holds.has(device.n)).map((device) => device.name), members: reached, seen };
  }
  return out;
}
