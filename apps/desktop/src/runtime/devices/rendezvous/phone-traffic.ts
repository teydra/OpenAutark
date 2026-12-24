// F29 stage 1 (16.11.2026): how many bytes each phone's channels carried with this PC – straight to its peer listener
// ('direct', /peer/phone) or through the meeting server ('relay', a tunnel) – and which way its channel runs now, so the
// gain of the direct way is measured. Settings › Devices shows it (RelayState.phones), and one 'phone traffic' info line
// per day says it in the log: at the first count of a new day for the day before, and at shutdown for the running day.
// 02.12.2026 (identity-sync §6 answer 4: no WebRTC on phones): these counters are the health signal of the phones' relay
// bytes. A phone whose tunnel bytes today pass PHONE_RELAY_SHARE of the meeting server's daily tunnel budget per device is
// marked (`overShare`), and `over` is called once – at that moment, and again when a new day starts after a day that had
// one – so the state goes out and STATUS.md gets its one line (root/status.ts). The day is this PC's (the server's is UTC):
// close enough for a warning that comes at a quarter of the budget.
// 08.12.2026 (task 3.1.115, direct from anywhere): bytes alone don't say how often a phone runs direct – a phone that
// sleeps moves few bytes on any way. So each phone's time is counted too: the milliseconds today its channel ran direct
// (any direct channel open) or only through the tunnel, and only the day's line names them (`directMs`, `relayMs`) with the
// day's `directShare` of all phones' connected time, in percent – Autark's real direct share instead of a guess.
// 24.12.2026 (task 16.1.9): the day's line also names what each phone's bytes were, its largest `kinds`, and how long its app
// was in front (`frontMs`) – counted in phone-kinds.ts.
// Owns: these counters (in memory, from this start or from midnight on). Never: keeps or logs any content.

import type { Logger } from '../../contracts.ts';
import { PhoneKinds, type FrameWay } from './phone-kinds.ts';

export type PhonePath = 'direct' | 'relay';

/** The meeting server's tunnel budget per device key and UTC day (services/remote-relay limits.ts tunnelBytesPerDay, its
 *  default; past it its tunnels go on slowly until the next day). This PC's sends to all its tunnels count against its key. */
export const RELAY_DAY_BUDGET = 256 * 1024 * 1024;
/** One phone's share of that budget per day (both ways) before STATUS.md says so: phones move only data now. */
export const PHONE_RELAY_SHARE = 0.25;
const OVER_BYTES = RELAY_DAY_BUDGET * PHONE_RELAY_SHARE;

/** One phone's counts since `since` (ms): bytes both ways per path, the path of its open channel (none: not connected),
 *  and `overShare` once its tunnel bytes today passed its share of the meeting server's budget. */
export interface PhoneCount { deviceId: string; via?: PhonePath; direct: number; relay: number; since: number; overShare?: true }

type Ways = Record<PhonePath, number>;
const none = (): Ways => ({ direct: 0, relay: 0 });

/** The way a phone runs now: direct wins while a direct channel is open, else the relay, else none. */
const wayOf = (open: Partial<Ways> | undefined): PhonePath | undefined => (open?.direct ? 'direct' : open?.relay ? 'relay' : undefined);

/** Local midnight of the day of `ms`, or of a day `plus` days later (a DST day is 23 or 25 hours long). */
const midnight = (ms: number, plus = 0): number => { const day = new Date(ms); return new Date(day.getFullYear(), day.getMonth(), day.getDate() + plus).getTime(); };

export class PhoneTraffic {
  private readonly log: Logger;
  private readonly now: () => number;
  private readonly over: () => void;
  private readonly bytes = new Map<string, Ways>();
  private readonly open = new Map<string, Ways>();
  /** Milliseconds today per phone and the way its channel ran (direct wins while one is open). */
  private readonly time = new Map<string, Ways>();
  /** Since when each connected phone runs on its way now. */
  private readonly running = new Map<string, { path: PhonePath; at: number }>();
  private readonly kinds: PhoneKinds;
  private day: number;
  private next: number;
  private since: number;

  /** `over`: a phone passed its tunnel share today, or a new day began after one had (called in a microtask, never inside a send). */
  constructor(log: Logger, now: () => number = Date.now, over: () => void = () => undefined) {
    this.log = log;
    this.now = now;
    this.over = over;
    this.kinds = new PhoneKinds(now);
    this.since = now();
    this.day = midnight(this.since);
    this.next = midnight(this.since, 1);
  }

  /** `n` bytes of one phone's channel on `path` (frames both ways, handshake included). */
  add(deviceId: string, path: PhonePath, n: number): void {
    if (!(n > 0)) return;
    this.roll();
    const row = this.bytes.get(deviceId) ?? none();
    const was = row.relay;
    row[path] += n;
    this.bytes.set(deviceId, row);
    if (was <= OVER_BYTES && row.relay > OVER_BYTES) this.tell();
  }

  /** One of those frames, read: `bytes` of what kind (phone-kinds.ts). */
  frame(deviceId: string, message: unknown, bytes: number, way: FrameWay): void {
    this.roll();
    this.kinds.frame(deviceId, message, bytes, way);
  }

  /** A channel of `deviceId` on `path` opened; the returned function marks its close (once). */
  opened(deviceId: string, path: PhonePath): () => void {
    this.roll();
    const row = this.open.get(deviceId) ?? none();
    row[path]++;
    this.open.set(deviceId, row);
    this.retime(deviceId);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.roll();
      row[path]--;
      if (!row.direct && !row.relay && this.open.get(deviceId) === row) {
        this.open.delete(deviceId);
        this.kinds.gone(deviceId);
      }
      this.retime(deviceId);
    };
  }

  /** The time of `deviceId`'s way so far goes to its count, and its clock starts again on the way it runs now (or stops). */
  private retime(deviceId: string, at = this.now()): void {
    const was = this.running.get(deviceId);
    if (was && at > was.at) {
      const row = this.time.get(deviceId) ?? none();
      row[was.path] += at - was.at;
      this.time.set(deviceId, row);
    }
    const open = this.open.get(deviceId);
    const path = wayOf(open);
    if (path) this.running.set(deviceId, { path, at });
    else this.running.delete(deviceId);
  }

  /** Every phone with bytes today or an open channel now. */
  list(): PhoneCount[] {
    this.roll();
    return [...new Set([...this.bytes.keys(), ...this.open.keys()])].map((deviceId) => {
      const bytes = this.bytes.get(deviceId) ?? none();
      const open = this.open.get(deviceId);
      const via = wayOf(open);
      return { deviceId, ...(via ? { via } : {}), direct: bytes.direct, relay: bytes.relay, since: this.since, ...(bytes.relay > OVER_BYTES ? { overShare: true as const } : {}) };
    });
  }

  /** Shutdown: the running day's line. */
  flush(): void {
    this.roll();
    for (const deviceId of [...this.running.keys()]) this.retime(deviceId);
    this.report(this.now());
  }

  private roll(): void {
    const now = this.now();
    if (now >= this.day && now < this.next) return; // the same day (a clock set back starts a new one too)
    const forward = now >= this.next;
    // a channel open across midnight: its time up to the day's end belongs to the day before
    const end = forward ? this.next : now;
    for (const deviceId of [...this.running.keys()]) this.retime(deviceId, end);
    this.report(end);
    this.kinds.clear(end);
    const hadOver = [...this.bytes.values()].some((row) => row.relay > OVER_BYTES);
    this.bytes.clear();
    this.time.clear();
    this.day = midnight(now);
    this.next = midnight(now, 1);
    this.since = this.day;
    if (forward) for (const run of this.running.values()) run.at = this.day; // and from the new day's start on to this one
    if (hadOver) this.tell(); // the new day's state has no phone over: its line goes
  }

  private tell(): void {
    queueMicrotask(() => {
      try { this.over(); } catch (error) { this.log.warn('phone traffic: the state did not go out', { error: String((error as Error)?.message ?? error) }); }
    });
  }

  /** The day's line, as of its end `at`. */
  private report(at: number): void {
    if (!this.bytes.size && !this.time.size) return;
    const day = new Date(this.day);
    const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    let direct = 0;
    let all = 0;
    const phones = [...new Set([...this.bytes.keys(), ...this.time.keys()])].map((deviceId) => {
      const row = this.bytes.get(deviceId) ?? none();
      const ms = this.time.get(deviceId);
      const timed = ms && ms.direct + ms.relay > 0;
      if (timed) { direct += ms.direct; all += ms.direct + ms.relay; }
      return { deviceId, direct: row.direct, relay: row.relay, ...(timed ? { directMs: ms.direct, relayMs: ms.relay } : {}), ...(row.relay > OVER_BYTES ? { overShare: true } : {}), ...this.kinds.top(deviceId, at) };
    });
    this.log.info('phone traffic', { day: date, since: new Date(this.since).toISOString(), phones, ...(all ? { directShare: Math.round((direct / all) * 100) } : {}) });
  }
}
