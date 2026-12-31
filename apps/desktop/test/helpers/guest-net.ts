// A meeting's window and its guest pages with nothing between them but the relays of find-net.ts (29.12.2026): the window reaches the
// real links and doors of its runtime (runtime/devices/guest-links.ts, guest-doors.ts), a page has a Finder of its own. The relays' time runs about 20 times
// faster than ours, so a wait of 15 s takes less than one. No socket of any kind: our own server is never there.
//   const net = guestNet(t); const pc = net.pc(); await hostGuests(events, pc.rpc, {door, make: true}); await joinAsGuest(events, invitation, net.page());
// Owns: that wiring. Never: assertions.
import type { TestContext } from 'node:test';
import { GuestDoors, type GuestDoorsDeps } from '../../src/runtime/devices/guest-doors.ts';
import type { Finding } from '../../src/runtime/devices/finding.ts';
import type { Way, WaySpec } from '../../src/shared/link/find/way.ts';
import type { GuestAnswer, GuestLook, GuestOffer } from '../../src/shared/model/guest-door.ts';
import type { GuestRpc } from '../../src/ui/meeting/guest-endpoint.ts';
import { Net, type Spec } from '../unit/link/find-net.ts';
import { directPeers } from './guest-direct.ts';
import { guestDisk, guestLinks } from './guest-links.ts';

const STEP = 100;
const REST = 5;

export function guestNet(t: TestContext) {
  const Socket = globalThis.WebSocket;
  globalThis.WebSocket = class { constructor(url: string | URL) { throw new Error('no server is asked: ' + url); } } as unknown as typeof WebSocket;
  const traffic = directPeers(t);
  const net = new Net();
  const closers: Array<() => void> = [];
  let running = true;
  let made = 0;
  const flow = (async () => { while (running) { await net.time.advance(STEP); await new Promise((resolve) => setTimeout(resolve, REST)); } })();
  t.after(async () => {
    for (const close of closers) close();
    running = false;
    await flow;
    net.stop();
    globalThis.WebSocket = Socket;
  });

  return {
    net, traffic, closers,
    /** A PC with Autark; `turn(false)`: its Finder is off for a while; `disk`: what a restart keeps. */
    pc(spec?: Spec, through?: GuestDoorsDeps['through'], disk = guestDisk()) {
      const finder = net.finder(`pc${++made}`, spec);
      const hears = new Set<(offer: GuestOffer | GuestLook | GuestAnswer) => void>();
      const changes = new Set<() => void>();
      const ways = new Set<Way>();
      let on = true;
      const open = (spec: WaySpec): Way => { const way = finder.way(spec); ways.add(way); return way; };
      const finding = { way: (spec) => (on ? open(spec) : undefined), onChange: (run) => { changes.add(run); return () => changes.delete(run); } } as Pick<Finding, 'way' | 'onChange'>;
      const doors = new GuestDoors({ finding, offer: (_to, offer) => { for (const hear of hears) hear(offer); }, ...(through ? { through } : {}), timers: net.time.timers });
      closers.push(() => doors.stop());
      const own = guestLinks(doors, disk);
      const rpc = {
        call: async (method: string, params: never) => own.methods[method]!(params),
        on: (_event: string, hear: (offer: GuestOffer | GuestLook | GuestAnswer) => void) => { hears.add(hear); return () => hears.delete(hear); },
      } as unknown as GuestRpc;
      return { rpc, doors, disk, ...own, turn(to: boolean) { on = to; if (!on) for (const way of ways) way.close(); for (const run of changes) run(); } };
    },
    /** What a guest's page looks with. */
    page: (spec?: Spec) => net.finder(`page${++made}`, spec),
  };
}
