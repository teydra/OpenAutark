// What a phone's bytes are (24.12.2026, task 16.1.9: about 1 GB of one phone's day nobody could explain): per phone and
// day the bytes of each kind of frame, out and in – a live event by its name, a call and its answer by the method, phone
// control with its operation (phoneUse.request:shell), any other frame by its tag (t:beat). And how long its page was in
// front: it follows the running work while somebody sees it or a call runs on it (agents.follow, ui/lib/follow-work.ts),
// so that time counts as long as this PC sends it the changes; the rest of its connected time it was behind.
// The day's 'phone traffic' line (phone-traffic.ts) names each phone's TOP kinds as a list, not as an object: the log hides
// the value of a key that looks like a secret's, and some methods do (secrets.list).
// Owns: these counts, in memory. Never: keeps or names anything else of a frame – no text, path, id or command.

import { isCall, isCancel, isLive, isReply } from '../../../shared/link/index.ts';
import { FOLLOW_MS } from '../../rpc/follow-runs.ts';

export interface KindCount { kind: string; out: number; in: number }
export type FrameWay = 'out' | 'in';

/** So many kinds of a phone stand in the day's line. */
const TOP = 10;
/** So many calls of one side are remembered until their answer; past it the oldest one's answer counts as 'answer'. */
const WAITING = 500;
/** What may stand in the log as a name; a frame that calls itself anything else is 'other'. */
const NAME = /^[\w.:-]{1,64}$/;
const named = (name: string): string => (NAME.test(name) ? name : 'other');

interface Phone {
  kinds: Map<string, KindCount>;
  /** The kind of every call that waits for its answer, by the way the call went. */
  calls: Record<FrameWay, Map<number, string>>;
  /** In front from `from` on, at most until `until`; `ms` is the day's sum so far. Undefined: its app never said it. */
  front?: { from: number; until: number; ms: number };
}

/** The time in front up to `at` goes to the sum. */
function settle(front: NonNullable<Phone['front']>, at: number): void {
  const end = Math.min(at, front.until);
  if (end > front.from) { front.ms += end - front.from; front.from = end; }
}

export class PhoneKinds {
  private readonly phones = new Map<string, Phone>();
  private readonly now: () => number;

  constructor(now: () => number) { this.now = now; }

  /** One frame of a phone's channel, `bytes` as it travels. */
  frame(deviceId: string, message: unknown, bytes: number, way: FrameWay): void {
    let phone = this.phones.get(deviceId);
    if (!phone) this.phones.set(deviceId, phone = { kinds: new Map(), calls: { out: new Map(), in: new Map() } });
    const kind = this.kindOf(phone, message, way);
    const count = phone.kinds.get(kind) ?? { kind, out: 0, in: 0 };
    count[way] += bytes;
    phone.kinds.set(kind, count);
  }

  /** The phone's last channel closed: its calls get no answer any more, and nobody here knows of its page. */
  gone(deviceId: string): void {
    const phone = this.phones.get(deviceId);
    if (!phone) return;
    phone.calls.out.clear();
    phone.calls.in.clear();
    if (phone.front) this.front(phone, false);
  }

  /** The phone's part of the day's line, at its end `at`. */
  top(deviceId: string, at: number): { kinds?: KindCount[]; frontMs?: number } {
    const phone = this.phones.get(deviceId);
    if (!phone) return {};
    if (phone.front) settle(phone.front, at);
    const kinds = [...phone.kinds.values()].sort((a, b) => b.out + b.in - a.out - a.in).slice(0, TOP).map((count) => ({ ...count }));
    return { ...(kinds.length ? { kinds } : {}), ...(phone.front ? { frontMs: phone.front.ms } : {}) };
  }

  /** A new day begins at `at`: every count starts again, a page in front stays in front. */
  clear(at: number): void {
    for (const { kinds, front } of this.phones.values()) {
      kinds.clear();
      if (front) { settle(front, at); front.ms = 0; }
    }
  }

  private kindOf(phone: Phone, message: unknown, way: FrameWay): string {
    if (isCall(message)) {
      const params = message.params as { op?: unknown; on?: unknown } | null | undefined;
      if (way === 'in' && message.method === 'agents.follow') this.front(phone, params?.on === true);
      const kind = named(way === 'out' && message.method === 'phoneUse.request' ? `${message.method}:${String(params?.op)}` : message.method);
      const calls = phone.calls[way];
      calls.set(message.id, kind);
      if (calls.size > WAITING) calls.delete(calls.keys().next().value!);
      return kind;
    }
    if (isReply(message)) { // an answer goes the other way than its call
      const calls = phone.calls[way === 'out' ? 'in' : 'out'];
      const kind = calls.get(message.id) ?? 'answer';
      calls.delete(message.id);
      return kind;
    }
    if (isLive(message)) return named(message.event);
    if (isCancel(message)) return 'cancel';
    const tag = (message as { t?: unknown } | null)?.t;
    return typeof tag === 'string' ? named(`t:${tag}`) : 'other';
  }

  private front(phone: Phone, on: boolean): void {
    const now = this.now();
    const front = phone.front ??= { from: now, until: now, ms: 0 };
    settle(front, now);
    front.from = now;
    front.until = on ? now + FOLLOW_MS : now;
  }
}
