// Owns: One complete offer/answer per direct channel. A find grants only a single
// introduction. Repeat the original search for later pairing steps, and check
// the same key and signed box again. Never trust an introduction as a login.
import { WorkforceError } from '../../../shared/errors.ts';
import { isNewCompanyId } from '../../../shared/company/codes.ts';
import { realTimers } from '../../flow/timers.ts';
import { FindPace } from './find-pace.ts';
import { DEFAULT_STUN } from '../../../shared/model/relay.ts';
import { isKey } from '../../../shared/person/index.ts';
import { PcRtc } from './pc-rtc.ts';
import { helloKind } from './held-socket.ts';
import { entriesIn, keyOf, personIn, SOURCE_TAG } from './relay-wire.ts';
import { SEVERAL_COMPANIES, type FindBy, type RelayClientDeps, type RelayEntry, type RelayPeer, type RelayPerson } from './relay-shapes.ts';
import type { RtcSocket } from './rtc-socket.ts';
import type { DirectExchanges } from './direct-exchanges.ts';

type Frame = Record<string, unknown>;
interface Hit {
  entry: RelayEntry;
  refresh: (fp: string, signal?: AbortSignal, cancel?: boolean) => Promise<RelayEntry[]>;
  expires: number;
}
interface Deps {
  client: RelayClientDeps;
  ready(): boolean;
  known(fp: string): string | undefined;
  findable(): boolean;
  search(frame: Frame, signal: AbortSignal): Promise<Frame>;
  introduce(fp: string, sdp: string, signal: AbortSignal): Promise<Frame>;
  exchanges: DirectExchanges;
}
const unavailable = () => new WorkforceError('unavailable', 'No direct connection to that device.');

export class DirectIntros {
  private readonly deps: Deps;
  private readonly rtc: PcRtc;
  private readonly numbers: FindPace;
  private readonly legacy: FindPace;
  private connection = new AbortController();
  private readonly hits = new Map<string, Hit>();

  constructor(deps: Deps) {
    this.deps = deps;
    const { log, stun, now } = deps.client;
    this.numbers = new FindPace(now ?? Date.now, deps.client.timers ?? realTimers);
    this.legacy = new FindPace(now ?? Date.now, deps.client.timers ?? realTimers);
    this.rtc = new PcRtc({ log, stun: stun ?? (() => DEFAULT_STUN), now });
  }

  stop(): void { this.connection.abort(); this.rtc.stop(); this.hits.clear(); }
  dropped(): void {
    this.connection.abort();
    this.connection = new AbortController();
    for (const hit of this.hits.values()) hit.expires = 0;
  }

  private signal(signal?: AbortSignal): AbortSignal {
    if (!this.deps.ready()) throw unavailable();
    return signal ? AbortSignal.any([signal, this.connection.signal]) : this.connection.signal;
  }

  async find(code: string, signal?: AbortSignal, by?: FindBy, cancel = false): Promise<RelayEntry[]> {
    const reserved = isNewCompanyId(code);
    const frame = reserved ? { t: 'find', kind: 'company', id: code, ...(by?.fp ? { fp: by.fp } : {}) } : { t: 'find', id: code, ...by };
    const live = this.signal(signal);
    const pace = reserved ? this.numbers : this.legacy;
    const reply = await pace.search(() => this.deps.search(frame, live), live, cancel);
    if (!reserved && reply.several === true && !(by?.company || by?.bind || by?.fp)) throw new WorkforceError('conflict', SEVERAL_COMPANIES);
    const entries = await entriesIn(reply, reserved ? { id: code, by } : undefined);
    if (live.aborted) throw unavailable();
    const found = by?.fp ? entries.filter((entry) => entry.fp === by.fp) : entries;
    this.found(found, (fp, again, urgent) => this.find(code, again, { ...by, fp }, urgent));
    return found;
  }

  async findPerson(digits: string, signal?: AbortSignal): Promise<RelayPerson | undefined> {
    const live = this.signal(signal);
    const person = await personIn(await this.numbers.search(() => this.deps.search({ t: 'find', id: digits }, live), live), digits);
    if (live.aborted) throw unavailable();
    if (person) this.found(person.devices, async (_, again) => (await this.findPerson(digits, again))?.devices ?? []);
    return person;
  }

  private found(entries: RelayEntry[], refresh: Hit['refresh']): void {
    for (const entry of entries) {
      this.hits.delete(entry.fp);
      this.hits.set(entry.fp, { entry, refresh, expires: (this.deps.client.now?.() ?? Date.now()) + 40_000 });
      if (this.hits.size > 64) this.hits.delete(this.hits.keys().next().value!);
    }
  }

  // Wait for discovery before starting the direct request's own deadline.
  async take(fp: string, box?: string, signal?: AbortSignal, cancel = false): Promise<RelayPeer> {
    const hit = this.hits.get(fp);
    if (!hit || (box !== undefined && hit.entry.box !== box)) throw unavailable();
    const refresh = hit.expires <= (this.deps.client.now?.() ?? Date.now());
    hit.expires = 0;
    if (refresh) {
      const current = (await hit.refresh(fp, signal, cancel)).find((entry) => entry.fp === fp);
      if (!current || current.pub !== hit.entry.pub || current.box !== hit.entry.box) {
        if (cancel) throw unavailable(); // cancellation is best effort, never start another search
        throw new Error('The device listing changed (stale).');
      }
      const latest = this.hits.get(fp);
      if (latest) latest.expires = 0;
    }
    return { fp, pub: hit.entry.pub };
  }

  dial(fp: string, pub: string, signal?: AbortSignal): Promise<RtcSocket> {
    return this.rtc.dial(async (sdp, cancel) => {
      const answer = await this.deps.introduce(fp, sdp, cancel);
      if (answer.op !== 'answer' || answer.from !== fp || answer.pub !== pub || !keyOf(pub, fp) || typeof answer.sdp !== 'string') throw unavailable();
      return answer.sdp;
    }, signal);
  }

  offer(frame: Frame, reply: (sdp?: string) => boolean): void {
    const { from, pub, sdp, src } = frame;
    const known = typeof from === 'string' && this.deps.known(from);
    if (typeof from !== 'string' || typeof sdp !== 'string' || !isKey(pub) || !keyOf(pub, from)
      || (known ? known !== pub : !this.deps.findable())) { reply(); return; }
    this.rtc.answer(from, {
      sdp, reply, ...(known ? {} : { door: this.deps.client.door }),
      accept: (socket) => {
        const timer = setTimeout(() => socket.close(), 10_000);
        timer.unref?.();
        socket.onClose(() => clearTimeout(timer));
        socket.route((data) => {
          clearTimeout(timer);
          const first = JSON.parse(data.toString('utf8')) as Frame;
          const client = this.deps.client;
          if (this.deps.findable() && first?.t === (client.numbersOnly ? 'ask' : 'pair')) {
            this.deps.exchanges.incoming(socket, first, { from, pub, src: typeof src === 'string' && SOURCE_TAG.test(src) ? src : undefined });
            return false;
          }
          if (this.deps.known(from) !== pub || data.length > 4096) throw unavailable();
          const peer = Object.assign(socket, { peer: from, phone: helloKind(data, true) === 'phone' });
          if (first?.t === 'courier' && client.events.courier) {
            client.events.courier(peer);
            return false;
          }
          if (first?.t !== 'hello' || first.pub !== pub) throw unavailable();
          if (client.numbersOnly) socket.person(false);
          client.events.incoming(peer);
          return true;
        });
      },
    });
  }
}
