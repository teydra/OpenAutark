// Types of next-tap.mjs (which tap follows on which screen of a phone, and when a file counts as scanned).

export interface Part { text: string; app: string; id: string; box: number[]; switchable: boolean; enabled: boolean }
export interface Seen { asked: boolean; safe: boolean; sent: boolean; blocked: boolean; allowed: string }

export function readScreen(dump: string): Part[];
export function words(parts: Part[]): string;
export function nextTap(parts: Part[], file: string, seen: Seen): { tap: Part } | { back: true } | null;
export function answersIn(log: string, app: string): number[];
export function wantsCopy(log: string, app: string): boolean;
export function outcome(install: { installed: boolean; same: boolean; asked: boolean; safe: boolean; sent?: boolean; copy?: boolean; blocked: boolean; answers: number[] }): { ok: boolean; says: string };
