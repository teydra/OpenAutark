// Wording and view rules of the repair screen (23.10.2026), pure so tests can check them: a title
// and one or two plain sentences per start problem, honest about what happened to the data (a copy
// from before the update is only mentioned when one this version can open exists), the label of
// each pre-update copy, which copies can be restored (not one newer than this app's schema), and
// which action still runs for the state on screen (a retry or restore stays busy only until the
// restarted runtime answers again – then every button works again, also when the same problem
// came back).
// Owns: the texts and those rules. Never: renders or calls the runtime (RepairScreen.tsx does).

import type { RepairState, StartProblem, UpgradeBackupInfo } from '../../shared/model/repair.ts';

export interface ProblemText { title: string; body: string[]; more?: readonly string[] }

/** The small Help link of the keyring screen: the README says how to get an unlocked keyring on Linux. */
export const KEYRING_HELP_URL = 'https://github.com/teydra/OpenAutark#installing';

const KEYRING_MORE = ['If you’ve used Autark before, unlock the same keyring you used with it. For a new setup, enable GNOME Keyring or KWallet in your desktop session.'];

export function problemText(problem: StartProblem, backups: readonly UpgradeBackupInfo[], linux = false): ProblemText {
  const kept = backups.length > 0;
  if (problem.bridgeVersions?.length) {
    return { title: 'This data is from an older Autark', body: ['Nothing was deleted. Choose how to go on:'] };
  }
  switch (problem.code) {
    case 'migration_failed':
      return {
        title: 'Your data could not be updated for this version',
        body: ['Nothing was deleted.', kept ? 'A copy of your data from before the update is kept and can be restored.' : 'Try again. If it still doesn’t work, you can export your data or start fresh.'],
      };
    case 'schema_newer':
      return {
        title: 'Your data is from a newer version',
        body: ['This version cannot open your data. Use Other version to get the newer Autark again' + (kept ? ', or restore a copy from before that update.' : '.')],
      };
    case 'backup_failed':
      return {
        title: 'The update could not start safely',
        body: ['Autark copies your data before updating it. The copy failed, so your data was not changed.', 'Free some disk space and try again.'],
      };
    case 'data_unreadable':
      return {
        title: 'Your data could not be read',
        body: ['Nothing was deleted. Choose how to go on:'],
      };
    case 'device_key_unavailable':
      return {
        title: 'Autark could not open this device’s identity key',
        body: problem.detail ? [] : [
          'Open Autark under the original OS account with its secure storage unlocked, then try again. This key cannot be re-entered like a password.',
          // A profile set up with KWallet and started in another desktop asks the Secret Service (linux-keyring.ts).
          ...(linux ? ['Set up under KDE? Start Autark in KDE again.'] : []),
          'If that secure storage is no longer available, contact support before reconnecting this device. Restoring a data copy will not unlock it.',
        ],
      };
    case 'keyring_unavailable':
      return {
        title: 'Autark can’t open your computer’s password store',
        more: KEYRING_MORE,
        body: ['Choose Try again. If it still doesn’t work, choose Help for setup steps.', 'Autark keeps your saved logins and keys in that store, so it needs one to start. It hasn’t opened your data.'],
      };
    case 'keyring_locked':
      return {
        title: 'Autark is waiting for your password',
        more: KEYRING_MORE,
        body: [
          'Follow the instructions in your computer’s password window. If you don’t see it, choose Try again.',
          'Autark opens on its own once your password store is ready.',
        ],
      };
    case 'crash_loop':
    default:
      return {
        title: 'Autark stopped while starting',
        body: [`It stopped ${problem.attempts ?? 'several'} times in a row before it was ready.`, kept ? 'Try again, or restore a copy from before the last update.' : 'Try again, or export diagnostics.'],
      };
  }
}

/**
 * "Before the update to 0.3.0 · 21 Oct 2026, 14:05" (the version that made the copy right before it
 * updated the data); a copy of data an incomplete update left behind says so.
 */
export function copyLabel(copy: UpgradeBackupInfo, date: (ms: number) => string): string {
  return `Before the update to ${copy.appVersion} · ${date(copy.createdAt)}${copy.partial ? ' · after an incomplete update' : ''}`;
}

/** A copy this version can open (restoring a newer one would only bring back "data from a newer version"). */
export function restorable(copy: UpgradeBackupInfo, appSchema: number): boolean {
  return copy.schema <= appSchema;
}

export type RepairAction = 'retry' | 'diagnostics' | 'export' | 'fresh' | 'versions' | 'download' | `restore:${string}`;

/** The last action pressed on the screen, for the state it was pressed on. */
export interface LastAction {
  kind: RepairAction;
  /** The state on screen when it was pressed (identity: every answer of repair.state is a new object). */
  state: RepairState;
  /** False while it runs; a retry or restore that succeeded stays running until the runtime answers again. */
  done: boolean;
  note?: { text: string; error?: boolean };
}

export interface ScreenStatus { busy: RepairAction | null; note: { text: string; error?: boolean } | null }

/** What the screen shows for `last` while `state` is on screen. */
export function screenStatus(last: LastAction | null, state: RepairState): ScreenStatus {
  if (!last) return { busy: null, note: null };
  if (last.state === state) return { busy: last.done ? null : last.kind, note: last.note ?? null };
  // The restarted runtime answered: a new state, every button works again.
  if (last.kind === 'retry' && state.active && state.problem && state.problem.code === last.state.problem?.code) {
    return { busy: null, note: { text: `Autark still can’t start. ${nextStep(state)}`, error: true } };
  }
  return { busy: null, note: null };
}

function nextStep(state: RepairState): string {
  const problem = state.problem;
  const needed = problem?.bridgeVersions?.[0];
  if (needed) return 'Choose “Keep my old data” to get the version you need.';
  if (problem?.code === 'schema_newer') return 'Choose “Other version…” to get the newer Autark.';
  if (problem?.code === 'backup_failed') return 'Free some disk space, then choose “Try again”.';
  if (problem?.code === 'device_key_unavailable') return 'Unlock the original system key storage, then choose “Try again”.';
  if (problem?.code === 'data_unreadable' && state.canExportData) return 'Choose “Export my data” or “Start fresh”.';
  if (state.backups.some(copy => restorable(copy, state.appSchema))) return 'Choose “Restore” next to a copy, or choose “Export my data”.';
  return state.canExportData ? 'Choose “Export my data”, then “Start fresh – keep my old data”.' : 'Choose “Export diagnostics”.';
}
