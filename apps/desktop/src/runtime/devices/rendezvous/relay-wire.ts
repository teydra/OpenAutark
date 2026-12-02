// What the meeting server's frames may hold, as relay-client.ts reads them: a PC's fingerprint, a direct address, a
// pairing source tag, the server's day for its budgets, and the plain line for a socket that did not connect.
// Split out of relay-client.ts (0.3.25, its hard line limit) without a change in behaviour.
// Owns: these shapes and lines. Never: opens a connection, logs, or trusts a value it did not check.

export const FINGERPRINT = /^[0-9a-f]{64}$/;
const DIRECT = /^https?:\/\/[^/?#@\s]{1,120}$/;
export const SOURCE_TAG = /^[0-9a-f]{16}$/;

/** At most 4 http(s) addresses from a presence entry. */
export function addressesOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && DIRECT.test(item)).slice(0, 4) : [];
}

/** The server's UTC day (its budgets start at 0 each day). */
export const today = (at: number) => new Date(at).toISOString().slice(0, 10);

export function socketError(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  return typeof code === 'string' && /^E[A-Z]+$/.test(code) ? `The meeting server is not reachable (${code})` : 'The meeting server is not reachable';
}
