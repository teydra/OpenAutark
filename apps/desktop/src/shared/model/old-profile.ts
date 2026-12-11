// An old profile this version cannot open is moved aside at start (04.12.2026, Konrad/owner: no repair screen, no
// button): main/old-profile.ts renames the whole data folder to "<name>-old-<time>" beside it before anything opens a
// file in it, and the fresh folder holds a small note (OLD_PROFILE_FILE) that the first run shows once in a line. The
// plain-data shapes, the constants main and runtime share, the note's line and the RPC shape of onboarding.movedData,
// merged into Methods by module augmentation.
// Owns: these shapes, the support floor and the old folder name. Never: behaviour (main/old-profile.ts, db/upgrade.ts).

/** Schema of v0.3.3, the first public release: the oldest data this app upgrades directly (db/migrate.ts re-exports it). */
export const MIN_UPGRADE_SCHEMA = 91;
/** The data folder of the product's old name. Releases up to 0.3.17 moved it to "Autark" once – only while "Autark" held no database yet. */
// Detect data left at the original path; remove only once pre-rename profiles no longer need detection or recovery.
export const OLD_FOLDER = 'Proactive Agent Workforce';
/** SQLite's words for a file that is damaged or no database (db/upgrade.ts data_unreadable). */
export const UNREADABLE = /malformed|not a database|file is encrypted|SQLITE_(?:CORRUPT|NOTADB)/i;
/** The note in the fresh data folder: where the earlier data lies. */
export const OLD_PROFILE_FILE = 'old-profile.json';

/**
 * Why the earlier data was set aside: older than MIN_UPGRADE_SCHEMA, still only in the folder of the old name,
 * unreadable, or this version's migration of it failed (the start before showed the repair screen).
 */
export type OldProfileReason = 'older_schema' | 'old_folder' | 'unreadable' | 'migration_failed' | 'start_fresh' | 'restored';

export interface OldProfileNote {
  reason: OldProfileReason;
  /** The schema the earlier data had, where it was read. */
  schema?: number;
  /** Full path of the folder that holds the earlier data now (shown to the person only, never logged). */
  path: string;
  at: number;
  // bridge: remove restoreOffered and restoreProblem once 0.3.38 is more than 3 months old (with the restore choice).
  /** The old-data to-do has offered to bring this folder back (asked once per note). */
  restoreOffered?: boolean;
  /** Bringing it back failed at the last start: one plain line for the to-do. */
  restoreProblem?: string;
}

/** The origin of the app's own old-data to-dos (runtime/old-data/consent.ts writes it; the first run finds them by it). */
export const OLD_DATA_ORIGIN = { source: 'autark', label: 'Old Autark data' } as const;

/** The first run's one line about it (English, as the first-run cards). */
export function oldProfileLine(note: Pick<OldProfileNote, 'path' | 'reason'>): string {
  return `Your old Autark data is kept in ${note.path}. Nothing was deleted.`;
}

/** The note as read from its file; undefined when it is missing or not one. */
export function parseOldProfileNote(text: string): OldProfileNote | undefined {
  try {
    const value = JSON.parse(text) as Partial<OldProfileNote>;
    if (typeof value.path !== 'string' || !value.path || typeof value.reason !== 'string' || typeof value.at !== 'number') return undefined;
    return {
      reason: value.reason as OldProfileReason, path: value.path, at: value.at, ...(typeof value.schema === 'number' ? { schema: value.schema } : {}),
      ...(value.restoreOffered === true ? { restoreOffered: true } : {}),
      ...(typeof value.restoreProblem === 'string' && value.restoreProblem ? { restoreProblem: value.restoreProblem } : {}),
    };
  } catch {
    return undefined;
  }
}

declare module '../api/methods.ts' {
  interface Methods {
    /** Owner: where the earlier data lies when this start set an old profile aside (null: nothing was moved). */
    'onboarding.movedData': { params: void; result: { moved: OldProfileNote | null } };
  }
}
