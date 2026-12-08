// One info line per port-mapping try (task 3.1.115, 08.12.2026): the S23 ran through the paid tunnel for a whole evening
// and runtime.log said nothing, because a try that found no router was silent (portmap.ts logs its reasons at debug). Now
// every map() – the first one and each renewal – leaves 'port mapping try' with its result ('mapped', 'none' or 'failed'),
// the way (NAT-PMP or UPnP), the lease and how long it took, so a log shows at once whether this PC can be reached directly.
// Owns: that line. Never: logs an address – neither the router's outside IP nor this PC's (the result says enough).

import type { Logger } from '../contracts.ts';
import type { PortMap } from './portmap.ts';

type MapOnly = Pick<PortMap, 'map'>;

/** `map` with one info line per try; what it answers is passed on unchanged. */
export function loggedPortMap(map: MapOnly, log: () => Logger, now: () => number = Date.now): MapOnly {
  let tries = 0;
  return {
    async map(port) {
      const started = now();
      const n = ++tries;
      try {
        const mapped = await map.map(port);
        log().info('port mapping try', { port, try: n, result: mapped ? 'mapped' : 'none', ...(mapped ? { via: mapped.via, lease: mapped.lease } : {}), ms: now() - started });
        return mapped;
      } catch (error) {
        log().info('port mapping try', { port, try: n, result: 'failed', error: String((error as Error)?.message ?? error), ms: now() - started });
        throw error;
      }
    },
  };
}
