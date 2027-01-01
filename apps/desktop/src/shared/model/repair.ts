// A start that could not open the company (23.10.2026; a notice without buttons since 20.12.2026, D2): the plain-data
// shapes shared by runtime and UI and the RPC shape of repair.state, merged into Methods by module augmentation
// (api/methods.ts is at its size limit). While the runtime cannot start it serves only this and session.info; the app
// shows one line instead of the shell. Data the update could not carry is kept aside instead (runtime/db/quarantine.ts).
// Owns: the shapes. Never: behaviour (runtime/repair/*, runtime/db/upgrade.ts, ui/repair/*).

/** Why this start shows the start notice. */
export type StartProblemCode =
  | 'migration_failed' // the data could not be updated to this version's schema
  | 'schema_newer' // the data was written by a newer app version
  | 'backup_failed' // the safety copy before the update could not be made (nothing was migrated)
  | 'data_unreadable' // the database file is damaged or not a database
  | 'backup_not_opened' // the backup this new company was to open could not be put in (portability/new-company.ts)
  | 'device_key_unavailable' // the PC's essential identity key could not be read or created safely
  | 'keyring_unavailable' // Linux has no usable OS keyring
  | 'keyring_locked' // Linux: the keyring waits for the person (unlock it, or set a new one's password); the start then goes on
  | 'crash_loop'; // several starts in a row ended before the runtime was stable

/** Whether this repair code means the person must unlock or set up the OS keyring. */
export function needsKeyring(code: StartProblemCode | string | undefined): boolean {
  return code === 'keyring_unavailable' || code === 'keyring_locked';
}

/**
 * Whether closing the window over the start notice quits Autark. Its words say "close Autark and open it again", and an app that
 * went on in the tray would only show the same failed start again. Not where it goes on by itself: a password window that is open,
 * a crash loop.
 */
export function closeQuits(state: RepairState): boolean {
  return state.active && !!state.problem && state.problem.code !== 'keyring_locked' && state.problem.code !== 'crash_loop';
}

export interface StartProblem {
  code: StartProblemCode;
  /** Short, redacted English text of the underlying error (never a stack trace or a secret). */
  detail?: string;
  /** The app version that hit the problem. */
  version: string;
  /** Schema the data has, and the schema this app expects (upgrade problems). */
  dataSchema?: number;
  appSchema?: number;
  /** Starts in a row that ended before the runtime was stable (crash loop). */
  attempts?: number;
  at: number;
}

/** One consistent copy of the data taken right before a new app version migrated it. */
export interface UpgradeBackupInfo {
  /** File name without extension (`<version>-s<schema>`). */
  id: string;
  /** The app version that made the copy (before it migrated). */
  appVersion: string;
  /** The data's schema in the copy. */
  schema: number;
  bytes: number;
  createdAt: number;
  /** When the migration from this copy's data finished (absent: it failed or has not finished yet). */
  migratedAt?: number;
  /** Made from data an incomplete update had left behind (not a state a released version wrote cleanly). */
  partial?: true;
}

export interface RepairState {
  /** True while the runtime could not start (the start notice replaces the app). */
  active: boolean;
  problem?: StartProblem;
}

declare module '../api/methods.ts' {
  interface Methods {
    /** Owner: whether this start could not open the company, and why. */
    'repair.state': { params: void; result: RepairState };
  }
}
