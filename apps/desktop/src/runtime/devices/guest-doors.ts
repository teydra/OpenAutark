// Where the guests of a meeting link find its host (29.12.2026): a door is a way of the app's one Finder, so every valid link shares
// the lines this PC already has. One window or phone holds the door open and answers (shared/model/guest-door.ts): the one that is
// in the call, else this PC's window, else a phone. The others stand by and take over when they are nearer to the call.
//   const doors = new GuestDoors({ finding, offer: (to, offer) => bus.emit('guests.offer', { ...offer, to }) });
//   doors.listen(key, { door, root, place, inCall });   // key: who asks (rpc/call-signal.ts callSignalKey); only the holder can use it
// A guest whose direct try failed is invited once more, through a PC of the company that passes on (`through`).
// Owns: which doors are open, for how long and whose, the way from a guest's offer to the window's answer, the guests' passages.
// Never: WebRTC, who is let in, the link's secret (all in ui/meeting/), when there is a Finder (finding.ts).

import { hex, random, type Bytes } from '../../shared/bytes.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Timers } from '../../shared/flow/timers.ts';
import { Tries, type Try } from '../../shared/link/find/tries.ts';
import type { Way } from '../../shared/link/find/way.ts';
import { GUEST_DOOR_FOR, type GuestAnswer, type GuestLook, type GuestOffer } from '../../shared/model/guest-door.ts';
import type { Finding } from './finding.ts';
import type { Passage } from './pass.ts';

/** Meetings whose link is heard at once, over all windows of this PC and its phones: relays take only so many subscriptions on a line. */
export const MOST_DOORS = 16;
/** A passage whose guest has not proved the link by then ends. */
const PASSAGE_WAITS = 40_000;

export interface GuestDoorsDeps {
  finding: Pick<Finding, 'way' | 'onChange'>;
  /** Tells the window or phone `to` of a guest, or that it no longer holds the door. */
  offer(to: string, offer: GuestOffer | GuestLook | GuestAnswer): void;
  /** Two logins at a PC of the company that passes on; undefined: none can now. */
  through?(): Promise<Passage | undefined>;
  /** A running meeting waits for guests at one of the doors, or at none any more. */
  awaited?(on: boolean): void;
  timers?: Timers;
}
interface Asked { one: Try; answer(sdp: string | undefined): void }
/** A guest's passage. `f`: the number its page gave, which anybody with the link can say too, so no word under it touches a passage
 *  with an `id`: the try that proved the link through it. */
interface Passing { f: string; passage: Passage; id?: string }
interface Door { key: string; inCall: boolean; root: Bytes; place: Bytes; way: Way | undefined; asked: Map<string, Asked>; passages: Set<Passing>; lease: unknown }

const real: Timers = { set: (run, ms) => { const timer = setTimeout(run, ms); timer.unref(); return timer; }, clear: (timer) => clearTimeout(timer as NodeJS.Timeout) };

const rank = ({ key, inCall }: Pick<Door, 'key' | 'inCall'>): number => (inCall ? 2 : key === 'pc' ? 1 : 0);

export class GuestDoors {
  /** Nobody hears this link's guests now. */
  onShut?: (id: string) => void;
  private readonly deps: GuestDoorsDeps;
  private readonly timers: Timers;
  private readonly doors = new Map<string, Door>();
  private readonly off: () => void;
  private awaits = false;

  constructor(deps: GuestDoorsDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? real;
    this.off = deps.finding.onChange(() => { for (const [id, door] of this.doors) this.open(id, door); });
  }

  /**
   * Opens the door, keeps it open, or takes it over from one further from the call (`took`). `holds` false: another one has it.
   * `on` false: this PC is not to be found now; the door opens by itself when it is again.
   */
  listen(key: string, { door: id, root, place, inCall }: { door: string; root: Bytes; place: Bytes; inCall: boolean }): { on: boolean; holds: boolean; took: boolean } {
    let door = this.doors.get(id);
    if (door && hex(door.root) !== hex(root)) { this.end(id); door = undefined; } // a new link since
    const took = !!door && door.key !== key && rank({ key, inCall }) > rank(door);
    if (door && door.key !== key && !took) return { on: !!door.way, holds: false, took };
    if (took) this.release(id);
    if (!door || took) door = this.add(id, { key, inCall, root, place });
    door.inCall = inCall;
    this.look();
    this.timers.clear(door.lease);
    door.lease = this.timers.set(() => this.shut(id), GUEST_DOOR_FOR);
    return { on: !!door.way, holds: true, took };
  }
  /** The window's answer to an offer; without `sdp` it refuses. */
  answer(key: string, id: string, guest: string, sdp?: string): void { this.mine(key, id)?.asked.get(guest)?.answer(sdp); }
  /** What another device answered for a guest, told to whoever holds the door. */
  say(id: string, guest: string, accept: boolean): void {
    const door = this.doors.get(id);
    if (door) this.deps.offer(door.key, { door: id, answer: { guest, accept } });
  }
  /** The guest proved the link. */
  met(key: string, id: string, guest: string): void {
    const door = this.mine(key, id), one = door?.asked.get(guest)?.one;
    const passing = one && this.passing(door!, one);
    if (passing) passing.id = guest;
    one?.done();
  }
  /** The connection of a guest who was met is gone. */
  left(key: string, id: string, guest: string): void {
    const door = this.mine(key, id);
    for (const passing of door?.passages ?? []) if (passing.id === guest) this.leave(door!, passing);
  }
  close(key: string, id: string): void { if (this.doors.get(id)?.key === key) this.shut(id); }
  /** Shuts the door whoever holds it; the holder looks again and learns why. */
  end(id: string): void {
    this.release(id);
    this.onShut?.(id);
  }
  stop(): void {
    this.off();
    for (const id of [...this.doors.keys()]) this.shut(id);
  }

  private mine(key: string, id: string): Door | undefined {
    const door = this.doors.get(id);
    if (door && door.key !== key) throw new WorkforceError('forbidden', 'This guest link belongs to another window.');
    return door;
  }
  private add(id: string, of: Pick<Door, 'key' | 'inCall' | 'root' | 'place'>): Door {
    if (this.doors.size >= MOST_DOORS) {
      const quiet = of.inCall && [...this.doors].find(([, { inCall }]) => !inCall);
      if (!quiet) throw new WorkforceError('conflict', 'Too many guest links are open. End one first.');
      this.shut(quiet[0]);
    }
    const door: Door = { ...of, way: undefined, asked: new Map(), passages: new Set(), lease: undefined };
    this.open(id, door);
    this.doors.set(id, door);
    return door;
  }
  private shut(id: string): void {
    this.drop(id);
    this.onShut?.(id);
  }
  private release(id: string): void {
    const key = this.doors.get(id)?.key;
    this.drop(id);
    if (key !== undefined) this.deps.offer(key, { door: id, look: true });
  }
  private drop(id: string): void {
    const door = this.doors.get(id);
    if (!door) return;
    this.doors.delete(id);
    this.timers.clear(door.lease);
    door.way?.close();
    for (const passing of door.passages) this.leave(door, passing);
    this.look();
  }

  private look(): void {
    const on = [...this.doors.values()].some(({ inCall }) => inCall);
    if (on !== this.awaits) this.deps.awaited?.(this.awaits = on);
  }
  private leave(door: Door, passing: Passing): void { if (door.passages.delete(passing)) passing.passage.end(); }
  /** The passage this try goes through: known by the login this PC asked for, never by the guest's number. */
  private passing(door: Door, one: Try): Passing | undefined { return [...door.passages].find(({ passage }) => passage.logins[0] === one.pass); }
  /** Once more, through a PC that passes on. */
  private async second(id: string, door: Door, tries: Tries, one: Try): Promise<void> {
    const { way } = door;
    const passage = await this.deps.through?.().catch(() => undefined);
    if (!passage) return;
    if (this.doors.get(id) !== door || door.way !== way) { passage.end(); return; }
    for (const before of door.passages) if (before.f === one.f && !before.id) this.leave(door, before);
    const passing: Passing = { f: one.f, passage };
    door.passages.add(passing);
    this.timers.set(() => { if (!passing.id) this.leave(door, passing); }, PASSAGE_WAITS);
    tries.second(one, passage.logins);
  }

  /** A way from before is closed already when the Finder went off and on. */
  private open(id: string, door: Door): void {
    const { root, place } = door;
    const way = door.way = this.deps.finding.way({ root, mine: place, theirs: place, takes: ['hello', 'offer', 'answer'], read: (message) => tries?.read(message) });
    const tries: Tries | undefined = way && new Tries(way, {
      role: 'host',
      dial: () => Promise.reject(new Error('a host does not offer')),
      failed: (one) => {
        if (one.attempt === 1) { void this.second(id, door, tries!, one); return; }
        const passing = this.passing(door, one);
        if (passing) this.leave(door, passing);
      },
      answer: (one, sdp) => new Promise<string>((resolve, reject) => {
        const guest = hex(random(8));
        const refuse = (): void => reject(new Error('no answer to this guest'));
        door.asked.set(guest, { one, answer: (mine) => { if (mine === undefined) refuse(); else resolve(mine); } });
        one.onEnd(() => { door.asked.delete(guest); refuse(); });
        // Only the login this PC asked for itself: a guest's word sends the window nowhere.
        const pass = this.passing(door, one) && one.pass;
        this.deps.offer(door.key, { door: id, id: guest, f: one.f, sdp, ...(pass ? { pass } : {}) });
      }),
    });
  }
}
