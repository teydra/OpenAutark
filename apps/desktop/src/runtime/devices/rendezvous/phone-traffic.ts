// F29 stage 1 (16.11.2026): how many bytes each phone's channels carried with this PC – straight to its peer listener
// ('direct', /peer/phone) or through the meeting server ('relay', a tunnel) – and which way its channel runs now, so the
// gain of the direct way is measured. Settings › Devices shows it (RelayState.phones), and one 'phone traffic' info line
// per day says it in the log: at the first count of a new day for the day before, and at shutdown for the running day.
// 02.12.2026 (identity-sync §6 answer 4: no WebRTC on phones): these counters are the health signal of the phones' relay
// bytes. A phone whose tunnel bytes today pass PHONE_RELAY_SHARE of the meeting server's daily tunnel budget per device is
// marked (`overShare`), and `over` is called once – at that moment, and again when a new day starts after a day that had
// one – so the state goes out and STATUS.md gets its one line (root/status.ts). The day is this PC's (the server's is UTC):
// close enough for a warning that comes at a quarter of the budget.
// Owns: these counters (in memory, from this start or from midnight on). Never: reads, keeps or logs any content.

import type { Logger } from '../../contracts.ts';

export type PhonePath = 'direct' | 'relay';

/** The meeting server's tunnel budget per device key and UTC day (services/remote-relay limits.ts tunnelBytesPerDay, its
 *  default; a tunnel past it closes until the next day). This PC's sends to all its tunnels count against its key. */
export const RELAY_DAY_BUDGET = 256 * 1024 * 1024;
/** One phone's share of that budget per day (both ways) before STATUS.md says so: phones move only data now. */
export const PHONE_RELAY_SHARE = 0.25;
const OVER_BYTES = RELAY_DAY_BUDGET * PHONE_RELAY_SHARE;

/** One phone's counts since `since` (ms): bytes both ways per path, the path of its open channel (none: not connected),
 *  and `overShare` once its tunnel bytes today passed its share of the meeting server's budget. */
export interface PhoneCount { deviceId: string; via?: PhonePath; direct: number; relay: number; since: number; overShare?: true }

type Ways = Record<PhonePath, number>;
const none = (): Ways => ({ direct: 0, relay: 0 });

/** Local midnight of the day of `ms`, or of a day `plus` days later (a DST day is 23 or 25 hours long). */
const midnight = (ms: number, plus = 0): number => { const day = new Date(ms); return new Date(day.getFullYear(), day.getMonth(), day.getDate() + plus).getTime(); };

export class PhoneTraffic {
  private readonly log: Logger;
  private readonly now: () => number;
  private readonly over: () => void;
  private readonly bytes = new Map<string, Ways>();
  private readonly open = new Map<string, Ways>();
  private day: number;
  private next: number;
  private since: number;

  /** `over`: a phone passed its tunnel share today, or a new day began after one had (called in a microtask, never inside a send). */
  constructor(log: Logger, now: () => number = Date.now, over: () => void = () => undefined) {
    this.log = log;
    this.now = now;
    this.over = over;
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

  /** A channel of `deviceId` on `path` opened; the returned function marks its close (once). */
  opened(deviceId: string, path: PhonePath): () => void {
    const row = this.open.get(deviceId) ?? none();
    row[path]++;
    this.open.set(deviceId, row);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      row[path]--;
      if (!row.direct && !row.relay && this.open.get(deviceId) === row) this.open.delete(deviceId);
    };
  }

  /** Every phone with bytes today or an open channel now. */
  list(): PhoneCount[] {
    this.roll();
    return [...new Set([...this.bytes.keys(), ...this.open.keys()])].map((deviceId) => {
      const bytes = this.bytes.get(deviceId) ?? none();
      const open = this.open.get(deviceId);
      const via: PhonePath | undefined = open?.direct ? 'direct' : open?.relay ? 'relay' : undefined;
      return { deviceId, ...(via ? { via } : {}), direct: bytes.direct, relay: bytes.relay, since: this.since, ...(bytes.relay > OVER_BYTES ? { overShare: true as const } : {}) };
    });
  }

  /** Shutdown: the running day's line. */
  flush(): void { this.report(); }

  private roll(): void {
    const now = this.now();
    if (now >= this.day && now < this.next) return; // the same day (a clock set back starts a new one too)
    this.report();
    const hadOver = [...this.bytes.values()].some((row) => row.relay > OVER_BYTES);
    this.bytes.clear();
    this.day = midnight(now);
    this.next = midnight(now, 1);
    this.since = this.day;
    if (hadOver) this.tell(); // the new day's state has no phone over: its line goes
  }

  private tell(): void {
    queueMicrotask(() => {
      try { this.over(); } catch (error) { this.log.warn('phone traffic: the state did not go out', { error: String((error as Error)?.message ?? error) }); }
    });
  }

  private report(): void {
    if (!this.bytes.size) return;
    const day = new Date(this.day);
    const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    const phones = [...this.bytes].map(([deviceId, row]) => ({ deviceId, direct: row.direct, relay: row.relay, ...(row.relay > OVER_BYTES ? { overShare: true } : {}) }));
    this.log.info('phone traffic', { day: date, since: new Date(this.since).toISOString(), phones });
  }
}
