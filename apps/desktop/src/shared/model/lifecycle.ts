// Data lifecycle (LIFECYCLE, 23.10.2026): how long derived data is kept (the Settings section `lifecycle`, joined by
// module augmentation) and the result of a retention pass.
// Owns: these shapes and retentionOf. Never: reads, validates or stores anything (runtime/privacy/*).

/** Kept derived data; 0 = keep until deleted by hand. */
export interface RetentionSettings {
  /** The steps (run items) of a run go so many days after it ended, sooner when the database grows large; what stays longer: runtime/privacy/traces.ts. */
  traceDays: number;
}

/** 24.12.2026: 30 days instead of 90 – a busy company writes hundreds of MB of steps a day; 0 keeps the whole history. */
export const DEFAULT_RETENTION: Readonly<RetentionSettings> = { traceDays: 30 };
export const MAX_RETENTION_DAYS = 3650;

/** Settings › lifecycle (absent in settings stored before it – read with the defaults). */
export interface LifecycleSettings {
  retention?: Partial<RetentionSettings>;
}

export interface RetentionResult {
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
