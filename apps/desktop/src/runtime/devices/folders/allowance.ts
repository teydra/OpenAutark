// How much the synced folders may carry over the meeting server. It gives each device a day's allowance for whatever has no
// direct way (services/remote-relay limits.ts: per UTC day, then all its tunnels are slow until the next one) – the phone's
// chats with this PC among it. So the folders of this PC take at most a quarter – the lists of a phone's folder count like
// the contents –, and what does not fit in what is left of it waits for a direct link (the same network, a VPN, WebRTC
// between PCs), where nothing is counted.
// Owns: this count (in memory, per UTC day) and what another PC refused for the same reason. Never: sends anything.

import { WorkforceError } from '../../../shared/errors.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { PHONE_RELAY_SHARE, RELAY_DAY_BUDGET } from '../rendezvous/phone-traffic.ts';
import { SAID } from './said.ts';

const SHARE = RELAY_DAY_BUDGET * PHONE_RELAY_SHARE;
/** Bytes on the way for `bytes` of a file: base64 and the frame around it. */
const wire = (bytes: number): number => bytes * 1.35;
const DAY_MS = 86_400_000;
/** Shorter than the engine's next try. */
const REFUSED_MS = 25_000;
const LIMITED = 'rate_limited';

/** Whether a piece did not come only because its way is used up for today. */
export const limited = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === LIMITED;

export class Allowance {
  private readonly s: RuntimeServices;
  /** The phones that reach this PC straight now; any other goes through the meeting server. */
  private direct = new Set<string>();
  private day = 0;
  private used = 0;
  private readonly refused = new Map<string, { rest: number; until: number; error: unknown }>();

  constructor(s: RuntimeServices) { this.s = s; }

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
    return this.tunnelled(device) && this.today() + wire(bytes) > SHARE ? SAID.internet : undefined;
  }

  check(device: string, bytes: number): void {
    const why = this.why(device, bytes);
    if (why) throw new WorkforceError(LIMITED, why);
  }

  /** `bytes` of a file or of a folder's list went between this PC and `device`. */
  carried(device: string, bytes: number): void {
    if (this.tunnelled(device)) this.used = this.today() + wire(bytes);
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
    if (day !== this.day) { this.day = day; this.used = 0; }
    return this.used;
  }

  private tunnelled(device: string): boolean {
    const record = this.s.devices.list().find((one) => one.id === device);
    return record?.kind === 'phone' ? !this.direct.has(device) : record?.via === 'tunnel';
  }
}
