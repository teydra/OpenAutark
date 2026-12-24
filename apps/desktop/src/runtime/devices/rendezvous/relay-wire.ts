// What the meeting server's frames may hold, as relay-client.ts reads them: a PC's fingerprint, a direct address, a pairing
// source tag, the devices found by a code, the answer about a person's number (My ID), the server's day for its budgets, the
// plain line for a socket that did not connect, and the limits it keeps.
// Split out of relay-client.ts (0.3.25, its hard line limit) without a change in behaviour.
// Owns: these shapes and lines. Never: opens a connection, logs, or trusts a value it did not check.

import { boxSigned } from '../../../shared/link/index.ts';
import { fingerprintOf, fromB64url } from '../keys.ts';
import type { NumberReply, RelayEntry } from './relay-shapes.ts';

export const FINGERPRINT = /^[0-9a-f]{64}$/;
const DIRECT = /^https?:\/\/[^/?#@\s]{1,120}$/;
export const SOURCE_TAG = /^[0-9a-f]{16}$/;

/** At most 4 http(s) addresses from a presence entry. */
export function addressesOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && DIRECT.test(item)).slice(0, 4) : [];
}

/** The devices of a `found` answer whose box key their own key signed, at most 4. */
export async function entriesIn(reply: Record<string, unknown>): Promise<RelayEntry[]> {
  const entries = Array.isArray(reply.entries) ? reply.entries.slice(0, 4) as Array<Record<string, unknown>> : [];
  const out: RelayEntry[] = [];
  for (const entry of entries) {
    if (typeof entry.pub !== 'string' || !(await boxSigned(entry.pub, entry.box, entry.boxSig))) continue;
    const as = Number.isSafeInteger(entry.as) ? { as: entry.as as number } : {};
    out.push({ fp: fingerprintOf(fromB64url(entry.pub)), pub: entry.pub, box: entry.box as string, ...(entry.cert ? { cert: entry.cert } : {}), ...as });
  }
  return out;
}

/** The answer to `take` and `have`. Without `yes` it is neither yes nor no: why, and the seconds the server asks to wait. */
export function numberIn(reply: Record<string, unknown>): NumberReply {
  if (reply.t === 'number' && typeof reply.yes === 'boolean') return { yes: reply.yes };
  return { code: typeof reply.code === 'string' ? reply.code.slice(0, 20) : 'unreadable', ...(Number.isFinite(reply.wait) ? { wait: reply.wait as number } : {}) };
}

/** The server's UTC day (its budgets start at 0 each day). */
export const today = (at: number) => new Date(at).toISOString().slice(0, 10);

export function socketError(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  // 2.1.87: a proxy from the environment (http/env-proxy.ts) refused the tunnel or did not answer – its own words, and what helps
  const message = String((error as { message?: unknown })?.message ?? '');
  if (code === 'EPROXY' && /^proxy refused \S+: 403\b/.test(message)) return `The meeting server is not reachable: ${message.slice(0, 200)} – allow this host in the network settings of the cloud environment or proxy`;
  if (message.startsWith('proxy ')) return `The meeting server is not reachable: ${message.slice(0, 200)}`;
  return typeof code === 'string' && /^E[A-Z]+$/.test(code) ? `The meeting server is not reachable (${code})` : 'The meeting server is not reachable';
}

export const PROBE_MS = 5_000;
export const OPEN_TIMEOUT_MS = 10_000;
/** `take` and `have` wait for the server's database; a lost answer is asked again (My ID). */
export const NUMBER_TIMEOUT_MS = 20_000;
export const MAX_INCOMING_PER_PEER = 2;
export const MAX_INCOMING = 32;
/** A relay that does not take tunnel data this fast loses the tunnel (memory stays bounded). */
export const MAX_SEND_BUFFER = 16 * 1024 * 1024;
/** The server drops a longer control frame without naming its ref (services/remote-relay/src/protocol.ts MAX_CONTROL_BYTES). */
export const MAX_CONTROL_BYTES = 16 * 1024;
export const TOO_LONG = { ok: false, error: { code: 'unavailable', message: 'The answer is too long for the meeting server. Update Autark on both devices, then try again.' } };
