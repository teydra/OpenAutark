// Data lifecycle: the privacy service (old context ledger and provider histories), the sweep of native sessions
// nothing resumes and quiet cleanup of old tool outputs and traces.
// Owns: this wiring. Never: behaviour, timers or polling.

import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import '../contracts/lifecycle.ts';
import { Feed } from '../devices/sync/feed.ts';
import { ROOT_SETTINGS } from '../root/layout.ts';
import { outputCleanup, type OutputCleanupDeps } from '../files/output-cleanup.ts';
import { journalFence } from '../files/tool-outputs.ts';
import { traceCleanup } from '../privacy/traces.ts';
import { PrivacyService } from '../privacy/service.ts';
import { NativeHistory, ownHome } from '../privacy/native-history.ts';
import { SessionSweep } from '../agents/session-sweep.ts';
import { splitSessionFolders } from '../git/records.ts';
import { selfId } from '../devices/sync/home.ts';
import { homeRoots } from '../system/paths.ts';
import { retentionOf } from '../../shared/model/lifecycle.ts';
import { usedByAnotherPerson } from '../accounts/home-access.ts';
import { copyBeside } from '../accounts/company-copies.ts';
import { callLogOf } from '../calls/wiring.ts';
import { QuietCleanup } from './quiet-cleanup.ts';

/** The core passes the underlying blob store and what the memory knows of its notes. Without them (partial runtimes) neither quiet step runs. */
export function createDataLifecycle(s: RuntimeServices, outputs?: Pick<OutputCleanupDeps, 'files' | 'notesKnown'>): { stop(): Promise<void>; settled(): Promise<void> } {
  // Accounts and engines are built later: late-bound.
  const history = new NativeHistory({
    db: s.db, clock: s.clock, log: s.log, accountsRoots: homeRoots(s.paths),
    usedByAnotherPerson: (home) => Boolean(s.host?.app && usedByAnotherPerson(s.host.app, home)),
    accounts: () => s.accounts?.list() ?? [], engine: (id) => { try { return s.engines?.get(id); } catch { return undefined; } },
  });
  const privacy = new PrivacyService({
    db: s.db, clock: s.clock, bus: s.bus, log: s.log, history,
  });
  s.privacy = privacy;
  privacy.start();
  const sweep = new SessionSweep({
    db: s.db, clock: s.clock, bus: s.bus, log: s.log, device: () => selfId(s.db),
    accounts: () => (s.accounts?.list() ?? []).filter((account) => ownHome(account, homeRoots(s.paths))),
    engine: (id) => { try { return s.engines?.get(id); } catch { return undefined; } },
    copy: () => (s.host?.app ? copyBeside(s.host.app, selfId(s.db)) : 'this start does not know the other companies here'),
    worktrees: () => splitSessionFolders(s.db, s.paths.workspace),
    stores: (engine) => homeRoots(s.paths).map((root) => path.join(root, engine)), // <root>/<provider>/<account> (accounts/cli-homes.ts)
    folders: () => [s.paths.workspace, ...(s.org?.list() ?? []).flatMap((agent) => {
      try { return s.agentCore?.homes.usable(agent.id) ?? []; } catch { return []; }
    })],
  });
  sweep.start();
  // While settings.json cannot say how long old work is kept, everything stays: what get() answers then can be a stand-in.
  const chosen = () => (s.settings.applies?.('lifecycle') === false ? { lifecycle: { retention: { traceDays: 0 } } } : s.settings.get());
  const cleanup = new QuietCleanup({
    clock: s.clock, bus: s.bus, log: s.log,
    busy: () => (callLogOf(s)?.here().length ?? 0) > 0 || s.memoryWaits?.() !== undefined,
    steps: outputs ? [
      outputCleanup({
        ...outputs, db: s.db, clock: s.clock, log: s.log, settingsFile: path.join(s.paths.data, ROOT_SETTINGS),
        forget: (id) => new Feed(s.db, () => s.clock.now()).forget('files', id),
        keepsAll: () => retentionOf(chosen()).traceDays <= 0,
      }),
      // When traces go first next time, they can remove only rows the output reader already covered.
      traceCleanup({ db: s.db, clock: s.clock, log: s.log, settings: chosen, ready: () => journalFence(s.db) }),
    ] : [],
  });
  cleanup.start();
  const handle = {
    stop() {
      privacy.stop();
      sweep.stop();
      cleanup.stop();
      return cleanup.settled(); // the database stays open until in-flight removals have finished
    },
    settled: () => cleanup.settled(),
  };
  s.dataLifecycle = handle;
  return handle;
}
