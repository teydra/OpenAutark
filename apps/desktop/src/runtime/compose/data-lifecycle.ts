// Composition of the data lifecycle: the privacy service (retention of tool traces, the provider
// histories – Claude Code purge on request) on the store and the late-bound accounts and engines.
// Owns: this wiring. Never: behaviour, timers or polling.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/lifecycle.ts';
import { PrivacyService } from '../privacy/service.ts';
import { NativeHistory } from '../privacy/native-history.ts';
import { homeRoots } from '../system/paths.ts';
import { usedByAnotherPerson } from '../accounts/company-homes.ts';

export function createDataLifecycle(s: RuntimeServices): { stop(): void } {
  // Accounts and engines are built later: late-bound.
  const history = new NativeHistory({
    db: s.db, clock: s.clock, log: s.log, accountsRoots: homeRoots(s.paths),
    usedByAnotherPerson: (home) => Boolean(s.host?.app && usedByAnotherPerson(s.host.app, home)),
    accounts: () => s.accounts?.list() ?? [], engine: (id) => { try { return s.engines?.get(id); } catch { return undefined; } },
  });
  const privacy = new PrivacyService({
    db: s.db, clock: s.clock, bus: s.bus, log: s.log, history,
    settings: () => { try { return s.settings.get(); } catch { return {}; } },
  });
  s.privacy = privacy;
  privacy.start();
  const handle = { stop() { privacy.stop(); } };
  s.dataLifecycle = handle;
  return handle;
}
