// Composition of the data lifecycle: the privacy service (retention of tool traces, the provider
// histories – Claude Code purge on request), the sweep of native sessions nothing resumes and the quiet cleanup of the app's own
// leftovers (24.12.2026; its steps stand here), on the store and the late-bound accounts and engines.
// Owns: this wiring. Never: behaviour, timers or polling.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/lifecycle.ts';
import { PrivacyService } from '../privacy/service.ts';
import { NativeHistory, ownHome } from '../privacy/native-history.ts';
import { SessionSweep } from '../agents/session-sweep.ts';
import { selfId } from '../devices/sync/home.ts';
import { homeRoots } from '../system/paths.ts';
import { sharedWithOthers, usedByAnotherPerson } from '../accounts/home-access.ts';
import { copyBeside } from '../accounts/company-copies.ts';
import { removedLogs } from '../agents/removed-logs.ts';
import { callLogOf } from '../calls/wiring.ts';
import { dropOlderCopies } from '../db/upgrade.ts';
import { oldTmp } from '../system/old-tmp.ts';
import { QuietCleanup } from './quiet-cleanup.ts';

/** `settled`: the end of the cleanup round under way, for tests. */
export function createDataLifecycle(s: RuntimeServices): { stop(): void; settled(): Promise<void> } {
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
    folders: () => [s.paths.workspace, ...(s.org?.list() ?? []).flatMap((agent) => {
      try { return s.agentCore?.homes.usable(agent.id) ?? []; } catch { return []; }
    })],
  });
  sweep.start();
  const cleanup = new QuietCleanup({
    clock: s.clock, bus: s.bus, log: s.log,
    busy: () => (callLogOf(s)?.here().length ?? 0) > 0 || s.memoryWaits?.() !== undefined,
    steps: [
      oldTmp({ clock: s.clock, db: s.db, paths: s.paths }),
      { name: 'copies before older updates', run: () => dropOlderCopies(s.paths.data, s.clock.now()) },
      removedLogs({
        clock: s.clock, companies: () => s.host?.app?.companies,
        accounts: () => (s.accounts?.list() ?? []).filter((account) => ownHome(account, homeRoots(s.paths)) && !sharedWithOthers(s.host?.app, account)),
      }),
    ],
  });
  cleanup.start();
  const handle = { stop() { privacy.stop(); sweep.stop(); cleanup.stop(); }, settled: () => cleanup.settled() };
  s.dataLifecycle = handle;
  return handle;
}
