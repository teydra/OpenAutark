// PCs that find each other over the public relays inside the test process (29.12.2026): the relays and the time of find-net.ts, the
// real CompanyWays and mesh of each PC, and an `Air` in place of WebRTC, which joins the two ends once offer and answer went over.
// Owns: this rig only. Never: asserts anything.

import { readFileSync } from 'node:fs';
import { GoneWords } from '../../../src/runtime/company/gone-words.ts';
import { removalsOf } from '../../../src/runtime/company/heard.ts';
import { Removed } from '../../../src/runtime/company/removed.ts';
import { admitRows } from '../../../src/runtime/company/trust.ts';
import type { Bus } from '../../../src/runtime/bus.ts';
import type { SocketLike } from '../../../src/runtime/devices/channel.ts';
import type { Passage } from '../../../src/runtime/devices/pass.ts';
import type { Pass } from '../../../src/shared/link/find/messages.ts';
import { AppFinder } from '../../../src/runtime/devices/finding.ts';
import type { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import type { DeviceMesh } from '../../../src/runtime/devices/mesh.ts';
import { CompanyWays, type CompanyWaysDeps } from '../../../src/runtime/devices/rendezvous/meet.ts';
import type { PcRtc } from '../../../src/runtime/devices/rendezvous/pc-rtc.ts';
import { removedHere } from '../../../src/runtime/devices/removed-here.ts';
import type { RtcSocket } from '../../../src/runtime/devices/rendezvous/rtc-socket.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import type { Dev } from '../company/rig.ts';
import type { Net, Spec } from '../link/find-net.ts';
import { ManualClock, silentLog } from './fakes.ts';
import { socketPair } from './socket-pair.ts';

const vectors = JSON.parse(readFileSync(new URL('../../link-vectors/find-v1.json', import.meta.url), 'utf8')) as { sdp: { why: string; op: string; in: string }[] };
const OFFER = vectors.sdp.find((one) => one.why === 'an offer')!.in;
const ANSWER = vectors.sdp.find((one) => one.op === 'answer')!.in;
const NAME = /a=ice-ufrag:(\S+)/;

type Rtc = Pick<PcRtc, 'dial' | 'answer' | 'stop'>;
/** What stands between two PCs: `blocked` lets offer and answer pass and no connection open, as two strict networks do; two logins of one `passage` still meet. */
export class Air {
  blocked = false;
  /** The passages somebody asked for, as at a PC that passes on: by login, its room. */
  private readonly rooms = new Map<string, number>();
  readonly passages: { ended: boolean }[] = [];
  /** What `through` gives a PC. */
  readonly passage = async (): Promise<Passage> => {
    const room = this.passages.push({ ended: false }) - 1;
    const login = (side: string): Pass => {
      this.rooms.set(`${side}${room}`, room);
      return { urls: ['turn:203.0.113.9:47814?transport=udp'], user: `${side}${room}`, word: 'w', until: 2_000_000_000 };
    };
    return { logins: [login('a'), login('b')], end: () => { this.passages[room]!.ended = true; } };
  };
  private meet(one: Pass | undefined, two: Pass | undefined): boolean {
    const room = one && this.rooms.get(one.user);
    return room !== undefined && one!.user !== two?.user && room === this.rooms.get(two?.user ?? '') && !this.passages[room]!.ended;
  }
  /** Connections that opened, by the PC that dialed. `cut`: both ends hear that it is gone; `asleep`: only the other end does, as when the PC that dialed was asleep. */
  readonly opened: { by: string; cut(): void; asleep(): void }[] = [];
  private readonly answered = new Map<string, { pass: Pass | undefined; accept(socket: RtcSocket): void }>();
  private next = 1000;

  rtc(name: string): Rtc {
    return {
      dial: async (exchange, signal, pass) => {
        const id = `u${this.next++}`;
        await exchange(OFFER.replace(NAME, `a=ice-ufrag:${id}`), signal ?? new AbortController().signal);
        const other = this.answered.get(id)!, way = this.blocked && this.meet(pass, other.pass) ? 'pc' : 'rtc';
        if (this.blocked && way === 'rtc') await new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => reject(new Error('no way through')), { once: true }); });
        const [mine, theirs] = socketPair();
        let deaf = false;
        this.opened.push({ by: name, cut: () => mine.close(), asleep: () => { deaf = true; theirs.close(); } });
        other.accept(Object.assign(theirs, { way }) as RtcSocket);
        return { ...mine, way, onClose: (heard) => mine.onClose((code) => { if (!deaf) heard(code); }) } as RtcSocket;
      },
      answer: (_key, offer) => {
        this.answered.set(NAME.exec(offer.sdp)![1]!, { pass: offer.pass, accept: (socket) => { void offer.accept(socket); } });
        void offer.reply(ANSWER);
      },
      stop: () => undefined,
    };
  }
}

export interface Pc { name: string; identity: DeviceIdentity; mesh: DeviceMesh; db: Db; bus: Bus; clock: ManualClock }
export interface Found { ways: CompanyWays; finding: AppFinder; on: { is: boolean }; dials: string[] }

/** This PC on the relays; `more` changes what the runtime would hand in. */
export function onRelays(net: Net, air: Air, pc: Pc, more: Partial<CompanyWaysDeps> = {}, spec: Spec = {}): Found {
  const on = { is: true }, dials: string[] = [];
  let ways: CompanyWays | undefined;
  const finding = new AppFinder({ on: () => Boolean(ways?.holding()) || (on.is && !removedHere(pc.db)), open: () => net.finder(pc.name, spec), log: silentLog });
  ways = new CompanyWays({
    finding, identity: pc.identity, db: pc.db, bus: pc.bus, log: silentLog, clock: pc.clock, mesh: pc.mesh,
    phones: { acceptDirect: async () => { throw new Error('no phones here'); } },
    stun: () => undefined, addresses: () => [], rows: () => [], knows: () => true, admit: async () => false,
    dial: async (address): Promise<SocketLike> => { dials.push(address); throw new Error('unreachable'); },
    ...more,
  }, air.rtc(pc.name));
  ways.start();
  return { ways, finding, on, dials };
}

/** The removals a PC keeps: the runtime's own, or for one of company/rig.ts without its services the same made here. */
const removedOf = ({ db, numbers, clock, bus, company, mesh }: Dev): Removed =>
  (company as typeof company & { removed?: Removed }).removed ?? new Removed({ s: { db, numbers, log: silentLog, clock, bus }, company, mesh, endWork: () => undefined });
export const goneOf = (dev: Dev): GoneWords => new GoneWords({ company: dev.company, removed: removedOf(dev), db: dev.db, numbers: () => dev.numbers, clock: dev.clock });
/** This PC of a company (company/rig.ts) on the relays, with its removals and leaves, as devices/connect.ts wires it. */
export function companyOnRelays(net: Net, air: Air, dev: Dev, more: Partial<CompanyWaysDeps> = {}): Found {
  const gone = goneOf(dev);
  const found: Found = onRelays(net, air, dev, {
    gone, over: () => found.finding.look(), rows: () => dev.company.state.rows(),
    knows: (of) => of === dev.company.selfKey || Boolean(dev.numbers.deviceByKey(of)) || removalsOf(dev.db).some((one) => one.key === of),
    admit: (rows, key) => admitRows({ db: dev.db, numbers: dev.numbers, log: silentLog, clock: dev.clock }, rows, key),
    ...more,
  });
  found.ways.words = async (deviceId, word, answered) => { if (word.w === 'gone') await gone.read(dev.repo.get(deviceId)!.publicKey!, word, answered); };
  dev.company.onChange(() => found.finding.look());
  return found;
}
