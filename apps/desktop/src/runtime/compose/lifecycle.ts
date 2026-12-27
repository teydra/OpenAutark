// Start and stop steps of the runtime composition root (main.ts), kept apart so tests can run
// them without a whole runtime: the staged restore before the database opens – with the
// workspace, so a backup's skills come back too (MM8) – and the stop order at shutdown, where
// each step runs on its own (a failing step is logged and the rest still runs). The stop closes
// the open sign-in processes and windows (AccountServiceImpl.dispose, PR4) before the database.
// 16.11.2026: the updater's restart pause closes before the dispatcher stops, so its timer never starts agent work again.
// Owns: the restore call at start and the stop order. Never: business logic, timers, polling or
// starting anything.

import { startupOwnership } from '../../host/company-ownership.ts';
import type { Logger, Paths } from '../contracts.ts';
import type { Host } from '../host.ts';
import { newCompanyPending, openAsNewCompany } from '../portability/new-company.ts';
import { applyPendingRestore, restorePending } from '../portability/restore.ts';
import type { Network } from './network.ts';
import { filesAt } from '../devices/sync/lane.ts';
import { stopCalls } from '../calls/wiring.ts';
import { stopCalendar } from './calendar.ts';
import { stopCloud } from './cloud.ts';
import { closeCatalogs } from '../library/catalog.ts';
import { clearBrowserTmp } from '../secrets/browser-copy.ts';
import type { Core } from './services.ts';

/**
 * Puts a staged backup into this new company (portability/new-company.ts), before createCore opens the database; true when
 * it did. A restore staged over an existing company stays refused (applyPendingRestore). Ownership conflicts stop startup with the marker intact.
 */
export async function restoreAtStart(paths: Pick<Paths, 'data' | 'workspace'>, log: Logger, host: Pick<Host, 'extendBoot'>): Promise<boolean> {
  startupOwnership(paths.data).close();
  // MM7: copying a large backup in may take longer than the host's normal wait for 'ready'.
  if (restorePending(paths.data)) await host.extendBoot?.('restore').catch(() => undefined);

  try {
    if (newCompanyPending(paths.data)) return openAsNewCompany(paths.data, log, { workspace: paths.workspace });
    return applyPendingRestore(paths.data, log, { workspace: paths.workspace });
  } catch (error) {
    log.error('staged restore failed', { error: String(error) });
    // Do not accept new writes that a still-pending restore would replace on retry.
    throw error;
  }
}

export interface StopStep {
  name: string;
  run(): unknown;
}

/**
 * Stop order: the work state's last word, the restart pause, the dispatcher (no new turns), then realtime calls and the calendar, sign-ins, timers,
 * watchers, the PC's cleaning, the client-facing servers with the device connections (meeting server, LAN
 * answers) before the peer listener, the mesh, the work state again (nothing from outside can arrive after these), engines and
 * child processes, the file owners of the data folder before its watcher, and the database last.
 */
export function stopSteps(core: Core, network: Network): StopStep[] {
  const s = core.services;
  return [
    { name: 'work state', run: () => core.workState.stop(filesAt(s)) }, // 12.1.3: the word before a turn is cut, for the next start
    { name: 'restart pause', run: () => network.restartPause?.close() }, // 16.11.2026: its timer ends; nothing starts the dispatcher again
    { name: 'dispatcher', run: () => core.dispatcher.stop() },
    { name: 'calls', run: () => stopCalls(s) }, // realtime sessions close
    { name: 'calendar', run: () => stopCalendar(s) }, // B-041: the keep-awake hold and calendar sync stop before the engines
    { name: 'cloud', run: () => stopCloud(s) }, // 2.1.107: its waits end; a job goes on on its machine
    { name: 'account monitor', run: () => core.accountMonitor.stop() },
    { name: 'sign-ins', run: () => s.accounts.dispose?.() },
    { name: 'apps', run: () => s.apps?.stop() }, // connector sign-ins and the connectors watcher end, connections and servers close
    { name: 'mcp', run: () => core.mcp.close() },
    { name: 'scheduler', run: () => core.scheduler.stop() }, // B-044: awaits the last next-due.json write (no temp file left)
    { name: 'catalog', run: () => core.catalog.stop() },
    { name: 'public library', run: () => closeCatalogs() }, // 04.12.2026: the catalogue file and its retry timer (library/catalog.ts)
    { name: 'PC cleanup', run: () => network.cleanup?.stop() }, // before the computer service its closing runs through
    { name: 'browser', run: () => network.browser.close?.() },
    { name: 'computer', run: () => network.computer.dispose?.() },
    { name: 'plugin code', run: () => network.pluginCode?.stop() }, // before rpc and the processes: each is told to stop and awaited, so its folder is free
    { name: 'rpc', run: () => network.rpc.close() },
    { name: 'browser copies', run: () => clearBrowserTmp(s.paths.temp) }, // after rpc: no import can start anymore
    { name: 'devices', run: () => network.devices?.stop() }, // the meeting server connection, connect requests and LAN answers
    { name: 'peer', run: () => network.peer.close() },
    { name: 'http', run: () => network.http.close() },
    { name: 'mesh', run: () => core.mesh.close() },
    { name: 'work state, last word', run: () => core.workState.last(core.scheduler.earliest(), filesAt(s)) }, // 24.12.2026: a line that came in since the first one
    { name: 'engines', run: () => core.engines.dispose() },
    { name: 'processes', run: () => core.supervisor.killAll() },
    { name: 'data lifecycle', run: () => s.dataLifecycle?.stop() }, // no retention pass after this
    { name: 'data folder maps', run: () => s.rootMaps?.stop() }, // B-044: README.md / agents/README.md follow the team no longer
    { name: 'device information', run: () => s.deviceInfo?.stop() },
    { name: 'memory budget', run: () => s.pcMemory?.stop() }, // the ledger of all companies here; this one's entry counts no longer once its process ended
    { name: 'system status', run: () => s.status?.stop() }, // Einfach-Runde 29.11.2026: STATUS.md follows the bus no longer
    { name: 'memory', run: () => core.knowledge?.stopMemory?.() }, // <data>/memory leaves the data folder watcher
    { name: 'plugins', run: () => { s.pluginStore?.stop(); return s.plugins?.stop(); } }, // <data>/plugins leaves the data folder watcher, no list is told any more
    { name: 'secret files', run: () => s.secretFiles?.stop() }, // B-044: <data>/secrets leaves the data folder watcher
    { name: 'settings file', run: () => s.settings?.close?.() }, // B-044: settings.json leaves the data folder watcher
    { name: 'agent core', run: () => s.agentCore?.stop() }, // wave 3: the agent folders (SYSTEM.md, Main Skills) leave the data folder watcher
    { name: 'data folder', run: () => s.rootWatcher?.stop() }, // B-044: the one watcher on <data> (theme.css, connectors …), after its owners
    { name: 'database', run: () => s.db.close() },
  ];
}

/** Runs the steps one after another, each awaited; a failure is logged and the next step runs. */
export async function runStopSteps(steps: readonly StopStep[], log: Logger): Promise<void> {
  for (const step of steps) {
    try {
      await step.run();
    } catch (error) {
      log.warn('shutdown step failed', { step: step.name, error: String(error) });
    }
  }
}
