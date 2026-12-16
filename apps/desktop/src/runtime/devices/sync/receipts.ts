// The delivery receipt of a chat line: a line is on device n when n has asked for what comes after it (kv 'sync.has',
// pull.ts) – no timeouts, no 'not sent'. For the chat's ticks (ui/chat/receipts.ts): per line the other devices that hold
// it (by name) and the members whose device holds it – an agent where it runs (its home device; none = this device, which
// holds every line it shows), a person on any of their devices. Read from this device's own store only.
// Owns: that reading. Never: guesses – a device whose position is not known here does not count.

import type { RuntimeServices } from '../../contracts.ts';
import { DevicesRepo } from '../repo.ts';
import { KvRepo } from '../../store/kv.ts';
import { Feed } from './feed.ts';
import { HAS_NS, type Has } from './pull.ts';

/** What the ticks read of one line: the devices (names) that hold it besides this one, and the members it reached. */
export interface LineReceipt { on: string[]; members: string[] }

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
  const members = s.db.all<{ member_id: string; kind: string }>('SELECT member_id, kind FROM members WHERE conversation_id = ? AND left_at IS NULL', [conversationId]);
  /** Each agent member's PC, looked up once for all lines: 'none' = it runs on the PC whose store this is; undefined = unreadable or not numbered. */
  const pcOf = new Map<string, number | 'none' | undefined>();
  for (const member of members) {
    if (member.kind !== 'agent') continue;
    let home: string | undefined;
    try { home = s.org.get(member.member_id)?.deviceId; } catch { continue; }
    // No deviceId = it runs on the PC whose store this is (sync keeps an agent's own PC as no id: tables.ts; all 25 agents of teydra-server have none), and this PC holds the line it answers for.
    pcOf.set(member.member_id, home ? numberOf(home) : 'none');
  }
  const out: Record<string, LineReceipt> = {};
  for (const id of ids.slice(0, MAX_LINES)) {
    const line = feed.get('messages', id);
    if (!line || line.gone || !s.db.get('SELECT 1 FROM messages WHERE id = ? AND conversation_id = ?', [id, conversationId])) continue; // only this chat's own lines
    const holds = new Set(devices.filter((device) => taken.get(device.n)! >= line.seq).map((device) => device.n));
    const reached = members.filter((member) => {
      if (member.kind === 'agent') {
        const n = pcOf.get(member.member_id);
        return n === 'none' || n === me.device || (n !== undefined && holds.has(n));
      }
      const user = numbers.userOf(member.member_id);
      return Boolean(user) && (user!.n === me.user || devices.some((device) => device.user === user!.n && holds.has(device.n)));
    }).map((member) => member.member_id);
    out[id] = { on: devices.filter((device) => holds.has(device.n)).map((device) => device.name), members: reached };
  }
  return out;
}
