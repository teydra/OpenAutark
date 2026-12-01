// Types of scripts/codex-live/report.mjs (the live check's verdict and its public diagnostics).

import type { Facts } from './fixture.mjs';

export const ENVELOPES: readonly ['code mode', 'direct'];
export const PASSED: string;
export function missingEnvelopes(lifecycles: object | undefined): string[];
export function verdict(lifecycles: object | undefined): string;
export function errorClass(error: unknown, open?: boolean): string;
export function publicFacts(facts: (Facts & { outputHead?: string }) | undefined): any;
export function publicTurns(turns: Record<string, Facts>): Record<string, any>;
