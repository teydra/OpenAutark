// Data lifecycle (LIFECYCLE, 23.10.2026): how long derived data is kept (the Settings section `lifecycle`, joined by
// module augmentation) and the result of a retention pass.
// Owns: these shapes and retentionOf. Never: reads, validates or stores anything (runtime/privacy/*).

/** Kept derived data; 0 = keep until deleted by hand. */
export interface RetentionSettings {
  /** Tool traces of finished runs (run items and their work episodes) older than this many days are deleted; open effects stay. */
  traceDays: number;
}

/** R9 (20.12.2026): traces are trimmed by default; 0 keeps the whole history. */
export const DEFAULT_RETENTION: Readonly<RetentionSettings> = { traceDays: 90 };
export const MAX_RETENTION_DAYS = 3650;

/** Settings › lifecycle (absent in settings stored before it – read with the defaults). */
export interface LifecycleSettings {
  retention?: Partial<RetentionSettings>;
}

export interface RetentionResult {
  traces: number;
  episodes: number;
  /** Rows of the old context ledger (context_items) deleted in this pass. */
  ledger: number;
  at: number;
}

declare module './system.ts' {
  interface Settings {
    /** LIFECYCLE: retention of derived data (absent = DEFAULT_RETENTION). */
    lifecycle?: LifecycleSettings;
  }
}

/** The retention in force (missing parts: the defaults). */
export function retentionOf(settings: { lifecycle?: LifecycleSettings } | undefined): RetentionSettings {
  return { ...DEFAULT_RETENTION, ...(settings?.lifecycle?.retention ?? {}) };
}
