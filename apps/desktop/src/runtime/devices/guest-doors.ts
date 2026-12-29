// Where the guests of a meeting link find its host (29.12.2026): a door is a way of the app's one Finder, so every valid link shares
// the lines this PC already has. The window that made the link holds the door open and answers (shared/model/guest-door.ts).
//   const doors = new GuestDoors({ finding, offer: (to, offer) => bus.emit('guests.offer', { ...offer, to }) });
//   doors.listen(key, { door, root, place });   // key: whose door it is (rpc/call-signal.ts callSignalKey); nobody else can use it
// Owns: which doors are open, for how long and whose, and the way from a guest's offer to the window's answer.
// Never: WebRTC, who is let in, the link's secret (all in ui/meeting/), when there is a Finder (finding.ts).

import { hex, random, type Bytes } from '../../shared/bytes.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Timers } from '../../shared/flow/timers.ts';
import { Tries, type Try } from '../../shared/link/find/tries.ts';
import type { Way } from '../../shared/link/find/way.ts';
import { GUEST_DOOR_FOR, type GuestOffer } from '../../shared/model/guest-door.ts';
import type { Finding } from './finding.ts';

/** Meetings with a valid link at once, over all windows of this PC and its phones. */
const MOST_DOORS = 16;

export interface GuestDoorsDeps {
  finding: Pick<Finding, 'way' | 'onChange'>;
  /** Tells the window or phone `to` of a guest. */
  offer(to: string, offer: GuestOffer): void;
  timers?: Timers;
}
interface Asked { one: Try; answer(sdp: string | undefined): void }
interface Door { key: string; root: Bytes; place: Bytes; way: Way | undefined; asked: Map<string, Asked>; lease: unknown }

const real: Timers = { set: (run, ms) => { const timer = setTimeout(run, ms); timer.unref(); return timer; }, clear: (timer) => clearTimeout(timer as NodeJS.Timeout) };

export class GuestDoors {
  private readonly deps: GuestDoorsDeps;
  private readonly timers: Timers;
  private readonly doors = new Map<string, Door>();
  private readonly off: () => void;

  constructor(deps: GuestDoorsDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? real;
    this.off = deps.finding.onChange(() => { for (const [id, door] of this.doors) this.open(id, door); });
  }

  /** Opens the door or keeps it open. False: this PC is not to be found now; the door opens by itself when it is again. */
  listen(key: string, { door: id, root, place }: { door: string; root: Bytes; place: Bytes }): boolean {
    const door = this.mine(key, id) ?? this.add(key, id, root, place);
    this.timers.clear(door.lease);
    door.lease = this.timers.set(() => this.shut(id), GUEST_DOOR_FOR);
    return !!door.way;
  }
  /** The window's answer to an offer; without `sdp` it refuses. */
  answer(key: string, id: string, guest: string, sdp?: string): void { this.mine(key, id)?.asked.get(guest)?.answer(sdp); }
  /** The guest proved the link. False: its try was over before, the connection is to be closed. */
  met(key: string, id: string, guest: string): boolean { return this.mine(key, id)?.asked.get(guest)?.one.done() ?? false; }
  close(key: string, id: string): void { if (this.mine(key, id)) this.shut(id); }
  stop(): void {
    this.off();
    for (const id of [...this.doors.keys()]) this.shut(id);
  }

  private mine(key: string, id: string): Door | undefined {
    const door = this.doors.get(id);
    if (door && door.key !== key) throw new WorkforceError('forbidden', 'This guest link belongs to another window.');
    return door;
  }
  private add(key: string, id: string, root: Bytes, place: Bytes): Door {
    if (this.doors.size >= MOST_DOORS) throw new WorkforceError('conflict', 'Too many guest links are open. End one first.');
    const door: Door = { key, root, place, way: undefined, asked: new Map(), lease: undefined };
    this.open(id, door);
    this.doors.set(id, door);
    return door;
  }
  private shut(id: string): void {
    const door = this.doors.get(id);
    if (!door) return;
    this.doors.delete(id);
    this.timers.clear(door.lease);
    door.way?.close();
  }

  /** A way from before is closed already when the Finder went off and on. */
  private open(id: string, door: Door): void {
    const { root, place, key } = door;
    const way = door.way = this.deps.finding.way({ root, mine: place, theirs: place, takes: ['hello', 'offer', 'answer'], read: (message) => tries?.read(message) });
    const tries = way && new Tries(way, {
      role: 'host',
      dial: () => Promise.reject(new Error('a host does not offer')),
      // PR 6: `one.pass`, this side's login at a PC that passes on, goes to the window with the offer; `failed` asks for `tries.second`.
      answer: (one, sdp) => new Promise<string>((resolve, reject) => {
        const guest = hex(random(8));
        const refuse = (): void => reject(new Error('no answer to this guest'));
        door.asked.set(guest, { one, answer: (mine) => { if (mine === undefined) refuse(); else resolve(mine); } });
        one.onEnd(() => { door.asked.delete(guest); refuse(); });
        this.deps.offer(key, { door: id, id: guest, f: one.f, sdp });
      }),
    });
  }
}
