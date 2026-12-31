// Types of scripts/update-note.mjs (the waiting update notes, their joining and the release gate).

export function sectionVersions(text: unknown): string[];
export function waitingNotes(folder?: string): string[];
export function joinNotes(text: string, version: string, notes: readonly string[]): string;
