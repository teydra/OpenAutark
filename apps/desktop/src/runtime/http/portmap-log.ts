// One info line per port-mapping outcome (task 3.1.115, 08.12.2026): the S23 ran through the paid tunnel for a whole
// evening and runtime.log said nothing, because a try that found no router was silent (portmap.ts logs its reasons at
// debug). Now the first map() and every map() whose outcome differs from the one before leave 'port mapping try' with
// its result ('mapped', 'none' or 'failed'), the way (NAT-PMP or UPnP), the lease and how long it took. A renewal with
// the same outcome as the last line (the hourly lease renewal, a retry that again finds no router) is counted, not
// written: the next line says how many went by quietly (`quiet`), and `renewal` marks a try after a mapping was in place.
// Owns: that line. Never: logs an address or an error text (either may hold the router's or this PC's IP).

import type { Logger } from '../contracts.ts';
import type { PortMap } from './portmap.ts';

type MapOnly = Pick<PortMap, 'map'>;

/** `map` with one info line per changed outcome; what it answers or throws is passed on unchanged. */
export function loggedPortMap(map: MapOnly, log: () => Logger, now: () => number = Date.now): MapOnly {
  let tries = 0;
  let last: string | undefined;
  let quiet = 0;
  const note = (port: number, n: number, outcome: { result: 'mapped' | 'none' | 'failed'; via?: string; lease?: number }, ms: number) => {
    const key = `${outcome.result}:${outcome.via ?? ''}`;
    const renewal = last?.startsWith('mapped:') ?? false;
    if (key === last) { quiet++; return; }
    log().info('port mapping try', { port, try: n, ...outcome, ms, ...(renewal ? { renewal: true } : {}), ...(quiet ? { quiet } : {}) });
    last = key;
    quiet = 0;
  };
  return {
    async map(port) {
      const started = now();
      const n = ++tries;
      try {
        const mapped = await map.map(port);
        note(port, n, mapped ? { result: 'mapped', via: mapped.via, lease: mapped.lease } : { result: 'none' }, now() - started);
        return mapped;
      } catch (error) {
        note(port, n, { result: 'failed' }, now() - started);
        throw error;
      }
    },
  };
}
