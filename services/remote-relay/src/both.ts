// One address for new and old apps while both are in use. Every connection starts at the server from before (legacy/relay.ts);
// a hello that says `directOnly` (apps from 0.3.77-beta.6) moves it to the direct-only one (relay.ts), which has no tunnels.
// A new and an old app therefore do not see each other. Both keep numbers in the same store.
// Once no app from before is in use: delete legacy/ and this file, and mount createRelay instead.
import { createCounts } from './counts.ts';
import { createRelay, type Relay } from './relay.ts';
import { createRelay as createLegacy, type Relay as Legacy, type RelayOptions } from './legacy/relay.ts';

export interface Both extends Pick<Legacy, 'port' | 'handleUpgrade' | 'close'> {
  /** The counts of the part for old apps, and beside them those of the direct-only part. */
  stats(): ReturnType<Legacy['stats']> & { direct: ReturnType<Relay['stats']> };
}

export async function createBoth(options: Omit<RelayOptions, 'direct'> = {}): Promise<Both> {
  const counts = options.counts ?? createCounts({ store: options.numbers, log: options.log, now: options.now }); // one for both
  const direct = await createRelay({ ...options, counts, noServer: true });
  const legacy = await createLegacy({ ...options, counts, direct });
  return {
    port: legacy.port,
    handleUpgrade: legacy.handleUpgrade,
    stats: () => ({ ...legacy.stats(), direct: direct.stats() }),
    close: async () => {
      await Promise.all([legacy.close(), direct.close()]);
      if (!options.counts) await counts.close();
    },
  };
}
