// How many files may go over the meeting server. It gives each device a day's allowance for whatever has no direct way
// (services/remote-relay limits.ts: per UTC day; past it all its tunnels close until the next one, or crawl) – every message
// and the phone's chats with this PC among it. So the files nobody waits for take at most a quarter, all of them together:
// the synced folders – the lists of a phone's folder count like the contents – and what the sync itself brings (sync/lane.ts:
// home projects, larger data files). What does not fit in what is left of it waits for a direct link (the same network, a
// VPN, WebRTC between PCs), where nothing is counted, or for the next day.
// Owns: this count (one per runtime and UTC day, kept over a restart) and what another PC refused for the same reason.
// Never: sends anything.

import { WorkforceError } from '../../../shared/errors.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { KvRepo } from '../../store/kv.ts';
import { PHONE_RELAY_SHARE, RELAY_DAY_BUDGET } from '../rendezvous/phone-traffic.ts';
import { SAID } from './said.ts';

const SHARE = RELAY_DAY_BUDGET * PHONE_RELAY_SHARE;
/** Bytes on the way for `bytes` of a file: base64 and the frame around it. */
const wire = (bytes: number): number => bytes * 1.35;
/** A file larger than what is left goes on up to here, so one larger than a day's share comes over several days; the last quarter stays for what fits into it. */
const PART = SHARE * 0.75;
const NS = 'relay.files';
/** The count is written down after this much more: what a crash forgets. */
const SAVE_BYTES = 1024 * 1024;
const DAY_MS = 86_400_000;
/** Shorter than the engine's next try. */
const REFUSED_MS = 25_000;
const LIMITED = 'rate_limited';

/** Whether a piece did not come only because its way is used up for today. */
export const limited = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === LIMITED;

const all = new WeakMap<RuntimeServices, Allowance>();
/** The one count of this runtime. */
export function allowanceOf(s: RuntimeServices): Allowance {
  if (!all.has(s)) all.set(s, new Allowance(s));
  return all.get(s)!;
}

export class Allowance {
  private readonly s: RuntimeServices;
  /** The phones that reach this PC straight now; any other goes through the meeting server. */
  private direct = new Set<string>();
  private day = 0;
  private used = 0;
  private saved = 0;
  private readonly kv: KvRepo;
  private readonly refused = new Map<string, { rest: number; until: number; error: unknown }>();

  constructor(s: RuntimeServices) {
    this.s = s;
    this.kv = new KvRepo(s.db);
  }

  /** Hears how the phones reach this PC; `freed`: one has a direct way now. Returns the off switch. */
  listen(freed: () => void): () => void {
    return this.s.bus.on('relay.updated', ({ phones }) => {
      const direct = new Set((phones ?? []).filter((phone) => phone.via === 'direct').map((phone) => phone.deviceId));
      const came = [...direct].some((id) => !this.direct.has(id));
      this.direct = direct;
      if (came) freed();
    });
  }

  /** Why `bytes` of a file cannot go between this PC and `device` now; undefined: they can. */
  why(device: string, bytes: number): string | undefined {
    return this.far(device) && !this.room(bytes) ? SAID.internet : undefined;
  }

  /** Whether a file with `bytes` to come may still go over the meeting server today. */
  room(bytes: number): boolean {
    const used = this.today();
    return used < PART || used + wire(bytes) <= SHARE;
  }

  check(device: string, bytes: number): void {
    const why = this.why(device, bytes);
    if (why) throw new WorkforceError(LIMITED, why);
  }

  /** `bytes` of a file or of a folder's list went between this PC and `device`. */
  carried(device: string, bytes: number): void {
    if (!this.far(device)) return;
    this.used = this.today() + wire(bytes);
    if (this.used - this.saved >= SAVE_BYTES) this.kv.set(NS, 'today', { day: this.day, used: this.saved = this.used }, this.s.clock.now());
  }

  /** Asks another PC for a piece. What it refused a moment ago for its size is not asked again, nor what is larger: thousands may wait. */
  async asking<T>(from: string, rest: number, ask: () => Promise<T>): Promise<T> {
    const no = this.refused.get(from);
    if (no && rest >= no.rest && performance.now() < no.until) throw no.error;
    try { return await ask(); } catch (error) {
      if (limited(error)) this.refused.set(from, { rest, until: performance.now() + REFUSED_MS, error });
      throw error;
    }
  }

  private today(): number {
    const day = Math.floor(this.s.clock.now() / DAY_MS);
    if (day !== this.day) {
      const kept = this.kv.get<{ day: number; used: number }>(NS, 'today');
      this.day = day;
      this.saved = this.used = kept?.day === day ? kept.used : 0;
    }
    return this.used;
  }

  /** Whether `device` is reached over the meeting server only. */
  far(device: string, devices = this.s.devices.list()): boolean {
    const record = devices.find((one) => one.id === device);
    return record?.kind === 'phone' ? !this.direct.has(device) : record?.via === 'tunnel';
  }
}
