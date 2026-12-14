// Display values only. No task, provider or quest records cross this boundary.
// Owns: the requested window and its read-only company day shapes. Never: viewer or scope decisions.
export interface CompanyWindow {
  enabled?: boolean;
  dates: readonly string[];
  expandedDate?: string;
}

export type CompanyMark =
  | { kind: 'deadline'; title: string; allDay: true }
  | { kind: 'deadline'; title: string; allDay: false; at: number }
  | { kind: 'event'; title: string; allDay: boolean; startAt: number; endAt: number };

export interface CompanyGroup { quest: string; results: string[] }

export interface CompanyDay {
  date: string;
  marks: CompanyMark[];
  finished: number;
  groups?: CompanyGroup[];
}
