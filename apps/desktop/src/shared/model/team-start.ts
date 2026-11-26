// F-51: the shapes of the local team pattern library (runtime/patterns) – what patterns.find lists. B-059: no start
// flag – the first run picks no team (B-047 D7).
// Owns: plain-data shapes and limits. Never: parsing or reading (runtime).

export type PatternSource = 'builtin' | 'saved' | 'imported';

/** Where an imported or saved pattern came from (shown with it). */
export interface PatternProvenance {
  kind: 'url' | 'file' | 'org';
  /** The https URL or the file name (never a local path). */
  ref?: string;
  sha256: string;
  at: number;
  /** The previous content's hash after an update. */
  previousSha256?: string;
}

export interface PatternSummary {
  id: string;
  name: string;
  description: string;
  version: string;
  source: PatternSource;
  provenance?: PatternProvenance;
  tags: string[];
  agentCount: number;
  /** Optional patterns are offered, never applied without the person's choice (e.g. a CEO assistant). */
  optional: boolean;
  updatedAt: number;
}

export const PATTERN_MAX_CHARS = 200_000;
