// A waiting file need not keep either company running. When it could finally come over the tunnel, give its holder
// one marked start, not the repeating asks of an agent wake. The receiver's broker only needs the earliest next look.
// Owns: this visit per own PC and its local cooldown. Never: wakes a machine or bypasses a person's Quit.

import type { RuntimeServices } from '../../contracts.ts';
import { KvRepo } from '../../store/kv.ts';
import { unref } from '../basics.ts';
import { allowanceOf } from '../folders/allowance.ts';
import { mayRest, type Starter } from '../rest-wake.ts';
import { ownPc } from './home.ts';
import { fileActivity } from './lane-activity.ts';

const NS = 'sync.lane.visits';
const DAY = 24 * 60 * 60_000;
const UNASKED = 2 * 60 * 60_000; // it rests before the meeting server is there: soon again, but no start every half hour without internet
const LEFT = 60_000; // a PC that goes offline may only restart
const LARGE = 5 * 1024 * 1024;

/** The same wait for a direct link in the running lane and at rest. */
export const tunnelAt = (item: { since: number; want: { sealed?: true } }, rest: number): number =>
  item.since + (!item.want.sealed && rest > LARGE ? DAY : 0);

export interface Visit {
  peers: readonly string[];
  at: number;
  rest: number;
  settled(): boolean;
}

/** One pass after trying every available way (ask), or a read only, just before stopping. `now`: when those ways were tried; what became due since then is still to be tried. */
export function visitFiles(s: RuntimeServices, files: Iterable<Visit>, ask = false, now = s.clock.now()): number | undefined {
  const { startResting, restWakeReady } = s.devices as Starter;
  if (!startResting) return undefined;
  const reset = (Math.floor(now / DAY) + 1) * DAY;
  const allowance = allowanceOf(s);
  const due = new Map<string, number>();
  for (const device of s.devices.list()) {
    if (device.caps?.wakeKey && ownPc(s.db, device)) due.set(device.id, Infinity);
  }
  if (!due.size) return undefined;
  for (const file of files) {
    const at = allowance.room(file.rest) ? file.at : Math.max(file.at, reset);
    for (const peer of file.peers) {
      if (at >= (due.get(peer) ?? -Infinity)) continue;
      if (file.settled()) break; // it came another way since the last sweep
      due.set(peer, at);
    }
  }

  const kv = new KvRepo(s.db);
  let next = Infinity;
  for (const [peer, at] of due) {
    if (!Number.isFinite(at)) continue;
    let visit = Math.max(at, kv.get<number>(NS, peer) ?? 0);
    if (visit <= now) {
      if (s.devices.online(peer)) visit = reset; // still waiting, e.g. the other PC used up its day
      else if (restWakeReady && !restWakeReady.call(s.devices)) visit = now + UNASKED; // connecting: no ask spent; watchVisits tries when ready
      else if (ask && mayRest(s, peer)) {
        visit = now + DAY;
        kv.set(NS, peer, visit, now); // before the ask: also after a crash, refusal or lost answer
        try {
          const answer = startResting.call(s.devices, peer);
          fileActivity(s);
          void answer.catch(() => undefined);
        } catch { /* closing: the next visit stands */ }
      }
    }
    next = Math.min(next, visit);
  }
  return Number.isFinite(next) ? next : undefined;
}

/** The meeting server may not yet be connected on a cold start. A resumed PC may have slept past its timer. The files of a PC that went offline are due for a visit now, not at the next round. */
export function watchVisits(s: RuntimeServices, wake: () => void): () => void {
  let ready = false;
  const relay = s.bus.on('relay.updated', ({ status }) => {
    const was = ready;
    ready = status === 'connected';
    if (ready && !was) wake();
  });
  const power = s.host?.onPower?.((event) => {
    if (event === 'resume' || event === 'unlock' || event === 'online') wake();
  });
  const left = new Map<string, ReturnType<typeof setTimeout>>(); // one per device that is away, beside the lane's own timer, which may end sooner
  const devices = s.bus.on('device.upserted', ({ id, status }) => {
    if (status === 'online') { clearTimeout(left.get(id)); left.delete(id); }
    else if (!left.has(id)) left.set(id, unref(setTimeout(wake, LEFT)));
  });
  return () => { relay(); power?.(); devices(); left.forEach((timer) => clearTimeout(timer)); };
}
