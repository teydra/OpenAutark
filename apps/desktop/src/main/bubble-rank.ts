// Which company shows the one bubble (task_zbnv2b3h, Konrad 27.11.2026): the person's own companies come before a company
// of another firm they work in as an employee, and among their own the one they brought to the front last. This file is
// the rank itself and the one-line JSON a waiting company and the holder exchange over the lock socket (Windows, Linux).
// Fail closed: a rank counts only where the role is known to be 'owner' (ownRole) and a line that is not exactly a rank or
// a place is no line – an unknown or half-read company stands level with the other firms' companies and never takes the
// bubble from anyone.
// Owns: the rank order, its role reading and the wire lines. Never: opens a socket, a window or a company's data.

/** Where a company stands for the bubble. */
export interface BubbleRank {
  /** One of the person's own companies (their role there is 'owner'); false for any other or unknown role. */
  own: boolean;
  /** When the person last brought this company's window to the front (ms since 1970); 0 = not since it started. Counts among own companies only. */
  activeAt: number;
}

/** A rank that is not known (yet): behind every own company, level with the other firms' companies. */
export const UNRANKED: BubbleRank = { own: false, activeAt: 0 };

/** A front time further ahead than this is no clock of ours: such a line is dropped, so no company claims the bubble for good. */
const FUTURE_MS = 24 * 3_600_000;

/** Whether `a` takes the bubble from `b`: own before another firm's; among own the later front; otherwise nobody moves. */
export function outranks(a: BubbleRank, b: BubbleRank): boolean {
  if (a.own !== b.own) return a.own;
  return a.own && a.activeAt > b.activeAt;
}

/**
 * Whether the company asked (the `current` entry of companies.list) is the person's own: true for 'owner', false for
 * 'employee', null where it cannot be told (no current entry, no role, any other value) – then the rank stays UNRANKED.
 */
export function ownRole(companies: ReadonlyArray<{ current?: boolean; role?: unknown }> | null | undefined): boolean | null {
  const mine = companies?.filter((entry) => entry?.current === true) ?? [];
  if (mine.length !== 1) return null;
  const role = mine[0]!.role;
  return role === 'owner' ? true : role === 'employee' ? false : null;
}

function parseLine<T>(line: string, pick: (value: Record<string, unknown>) => T | null): T | null {
  try {
    const value = JSON.parse(line) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? pick(value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A waiting company's line `{"rank":{"own":bool,"activeAt":n}}`, or null. `now` is the holder's clock. */
export function rankOf(line: string, now = Date.now()): BubbleRank | null {
  return parseLine(line, (value) => {
    const rank = value['rank'];
    if (!rank || typeof rank !== 'object') return null;
    const { own, activeAt } = rank as Record<string, unknown>;
    if (typeof own !== 'boolean' || typeof activeAt !== 'number' || !Number.isFinite(activeAt) || activeAt < 0 || activeAt > now + FUTURE_MS) return null;
    return { own, activeAt };
  });
}

/** The holder's answer `{"place":n}` (0 = next in line), or null. */
export function placeOf(line: string): number | null {
  return parseLine(line, (value) => {
    const place = value['place'];
    return typeof place === 'number' && Number.isInteger(place) && place >= 0 && place < 1_000 ? place : null;
  });
}

export const rankLine = (rank: BubbleRank): string => `${JSON.stringify({ rank: { own: rank.own, activeAt: rank.activeAt } })}\n`;
export const placeLine = (place: number): string => `${JSON.stringify({ place })}\n`;

const LINE_MAX = 4_096; // a line is a few dozen bytes; anything longer is no company of ours

/** Splits a socket's text into lines; text that grows past a line's size ends the connection. */
export function readLines(socket: { setEncoding(encoding: 'utf8'): unknown; on(event: 'data', listener: (chunk: string) => void): unknown; destroy(): unknown }, onLine: (line: string) => void): void {
  let buffer = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      onLine(line);
    }
    if (buffer.length > LINE_MAX) { buffer = ''; socket.destroy(); }
  });
}
