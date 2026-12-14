// The origin contract for journal items and message metadata. A present list is authoritative, even if empty.
// Keep valid members of a malformed list for later disconnect matching, but mark it restricted, never unrestricted.
// Owns: source-origin normalization and restriction markers. Never: routing, consent, or access decisions.

import { GOOGLE_ORIGIN } from './ranges.ts';

/** Restriction marker, not a connection id. The original source may not be recoverable. */
export const UNKNOWN_ORIGIN = '!invalid-origin-metadata';

export function sourceOrigins(data: object | undefined | null): string[] {
  if (!data) return [];
  const fields = data as { origins?: unknown; origin?: unknown };
  const raw = Object.hasOwn(fields, 'origins') ? fields.origins
    : Object.hasOwn(fields, 'origin') ? [fields.origin] : [];
  if (!Array.isArray(raw)) return [UNKNOWN_ORIGIN];
  return [...new Set(Array.from(raw, (one: unknown) =>
    typeof one === 'string' && one !== '' && one.trim() === one ? one : UNKNOWN_ORIGIN))];
}

export const googleOrigin = (origin: string): boolean => origin.startsWith(GOOGLE_ORIGIN);

export function restrictedOrigins(origins: readonly string[]): boolean {
  return origins.some((origin) => origin === UNKNOWN_ORIGIN || googleOrigin(origin));
}
