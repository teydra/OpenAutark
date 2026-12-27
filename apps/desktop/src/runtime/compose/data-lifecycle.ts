// Composition of the data lifecycle: the privacy service (retention of tool traces, the provider
// histories – Claude Code purge on request) and the sweep of native sessions nothing resumes, on the store and the late-bound
// accounts and engines.
// Owns: this wiring. Never: behaviour, timers or polling.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/lifecycle.ts';
import { PrivacyService } from '../privacy/service.ts';
import { NativeHistory, ownHome } from '../privacy/native-history.ts';
import { SessionSweep } from '../agents/session-sweep.ts';
import { splitSessionFolders } from '../git/records.ts';
import { selfId } from '../devices/sync/home.ts';
import { homeRoots } from '../system/paths.ts';
import { usedByAnotherPerson } from '../accounts/home-access.ts';
import { copyBeside } from '../accounts/company-copies.ts';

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
  const sweep = new SessionSweep({
    db: s.db, clock: s.clock, bus: s.bus, log: s.log, device: () => selfId(s.db),
    accounts: () => (s.accounts?.list() ?? []).filter((account) => ownHome(account, homeRoots(s.paths))),
    engine: (id) => { try { return s.engines?.get(id); } catch { return undefined; } },
    copy: () => (s.host?.app ? copyBeside(s.host.app, selfId(s.db)) : 'this start does not know the other companies here'),
    worktrees: () => splitSessionFolders(s.db, s.paths.workspace),
    folders: () => [s.paths.workspace, ...(s.org?.list() ?? []).flatMap((agent) => {
      try { return s.agentCore?.homes.usable(agent.id) ?? []; } catch { return []; }
    })],
  });
  sweep.start();
  const handle = { stop() { privacy.stop(); sweep.stop(); } };
  s.dataLifecycle = handle;
  return handle;
}
