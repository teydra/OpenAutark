// PCs that find each other over the public relays inside the test process (29.12.2026): the relays and the time of find-net.ts, the
// real CompanyWays and mesh of each PC, and an `Air` in place of WebRTC, which joins the two ends once offer and answer went over.
// Owns: this rig only. Never: asserts anything.

import { readFileSync } from 'node:fs';
import type { Bus } from '../../../src/runtime/bus.ts';
import type { SocketLike } from '../../../src/runtime/devices/channel.ts';
import { AppFinder } from '../../../src/runtime/devices/finding.ts';
import type { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import type { DeviceMesh } from '../../../src/runtime/devices/mesh.ts';
import { CompanyWays, type CompanyWaysDeps } from '../../../src/runtime/devices/rendezvous/meet.ts';
import type { PcRtc } from '../../../src/runtime/devices/rendezvous/pc-rtc.ts';
import { removedHere } from '../../../src/runtime/devices/removed-here.ts';
import type { RtcSocket } from '../../../src/runtime/devices/rendezvous/rtc-socket.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import type { Net, Spec } from '../link/find-net.ts';
import { ManualClock, silentLog } from './fakes.ts';
import { socketPair } from './socket-pair.ts';

const vectors = JSON.parse(readFileSync(new URL('../../link-vectors/find-v1.json', import.meta.url), 'utf8')) as { sdp: { why: string; op: string; in: string }[] };
const OFFER = vectors.sdp.find((one) => one.why === 'an offer')!.in;
const ANSWER = vectors.sdp.find((one) => one.op === 'answer')!.in;
const NAME = /a=ice-ufrag:(\S+)/;

type Rtc = Pick<PcRtc, 'dial' | 'answer' | 'stop'>;
/** What stands between two PCs: `blocked` lets offer and answer pass and no connection open, as two strict networks do. */
export class Air {
  blocked = false;
  /** Connections that opened, by the PC that dialed. `cut`: both ends hear that it is gone; `asleep`: only the other end does, as when the PC that dialed was asleep. */
  readonly opened: { by: string; cut(): void; asleep(): void }[] = [];
  private readonly answered = new Map<string, (socket: RtcSocket) => void>();
  private next = 1000;

  rtc(name: string): Rtc {
    return {
      dial: async (exchange, signal) => {
        const id = `u${this.next++}`;
        await exchange(OFFER.replace(NAME, `a=ice-ufrag:${id}`), signal ?? new AbortController().signal);
        if (this.blocked) await new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => reject(new Error('no way through')), { once: true }); });
        const [mine, theirs] = socketPair();
        let deaf = false;
        this.opened.push({ by: name, cut: () => mine.close(), asleep: () => { deaf = true; theirs.close(); } });
        this.answered.get(id)!(theirs as RtcSocket);
        return { ...mine, onClose: (heard) => mine.onClose((code) => { if (!deaf) heard(code); }) } as RtcSocket;
      },
      answer: (_key, offer) => {
        this.answered.set(NAME.exec(offer.sdp)![1]!, (socket) => { void offer.accept(socket); });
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
