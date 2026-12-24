// What stands beside the signed list (My ID, 23.12.2026): how the person's devices are called, which agent pressed, who has not
// heard of a removal yet, whether the server said yes to the number, and which company's window speaks for the key. None of it
// is signed and none of it decides anything: a file that is gone or unreadable costs names until the devices are heard again.
// Any process of this PC may read it; only the one that holds the lock writes.
// It never grows past what is read again: then the agents' names go first, the oldest ones before the others, then when a device
// was heard, then names of devices. The number and who knows of a removal stay; where they alone are too much, the old file does.
// Owns: that file, and what of a stranger's words fits into it. Never: a key, a number, a decision about who is in.

import fs from 'node:fs';
import type { MyDeviceKind } from '../../shared/model/my-id.ts';

export interface Card { name: string; kind: MyDeviceKind }
interface Kept {
  v: 1;
  /** The company whose window holds the lock; null: the first one of this PC, which has no id. */
  company?: string | null;
  /** New devices ask in that window right now, for the line in the others (notice.ts). Over at `until`, whatever became of that window. */
  asking?: { count: number; kind: MyDeviceKind | 'both'; until: number };
  /** The root whose number the server said yes to, twice. */
  number?: string;
  /** Numbers in a row that belonged to somebody else, and when the last one did. */
  taken?: { count: number; at: number };
  /** By device key. `own`: the device said it itself; another one's word never replaces that. */
  cards: Record<string, Card & { own?: true }>;
  /** By entry (line.ts entryId): the agent that did it. */
  agents: Record<string, string>;
  heard: Record<string, number>;
  /** By removal (or leaving) signed on this device: the devices that know of it. */
  knows: Record<string, string[]>;
  /** Devices that are out and have said that they heard it. */
  told: Record<string, number>;
}

const MAX_TEXT = 60;
const MAX_ROWS = 512;
const KINDS: readonly string[] = ['pc', 'phone', 'both'];
const MAX_BYTES = 512 * 1024;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A name as another device wrote it: one short line of plain text, or nothing. */
export function plain(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = [...value.slice(0, 400).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, MAX_TEXT).join('').trim();
  return text || undefined;
}

export function cardOf(value: unknown): Card | undefined {
  if (!isRecord(value)) return undefined;
  const name = plain(value.name);
  return name && (value.kind === 'pc' || value.kind === 'phone') ? { name, kind: value.kind } : undefined;
}

const time = (at: unknown): number | undefined => typeof at === 'number' && Number.isFinite(at) ? at : undefined;
const empty = (): Kept => ({ v: 1, cards: {}, agents: {}, heard: {}, knows: {}, told: {} });
/** An object without a prototype, so no key a device names can be anything but a row. */
const rows = <T>(value: unknown, read: (row: unknown) => T | undefined): Record<string, T> => {
  const out: Record<string, T> = Object.create(null) as Record<string, T>;
  if (isRecord(value)) for (const [key, row] of Object.entries(value).slice(0, MAX_ROWS)) { const kept = read(row); if (kept !== undefined && key.length <= 100) out[key] = kept; }
  return out;
};

/** As it is written: within MAX_BYTES, or undefined. */
function fitting(kept: Kept): string | undefined {
  let text = JSON.stringify(kept);
  let over = Buffer.byteLength(text) - MAX_BYTES;
  for (const less of [kept.agents, kept.heard, kept.cards]) {
    if (over <= 0) break;
    for (const [key, row] of Object.entries(less)) {
      if (over <= 0) break;
      over -= Buffer.byteLength(JSON.stringify({ [key]: row as unknown })) - 2;
      delete less[key];
    }
    text = JSON.stringify(kept);
    over = Buffer.byteLength(text) - MAX_BYTES;
  }
  return over <= 0 ? text : undefined;
}

export class Notes {
  readonly #file: string;
  constructor(file: string) { this.#file = file; }

  read(): Kept {
    try {
      if (fs.statSync(this.#file).size > MAX_BYTES) return empty();
      const value = JSON.parse(fs.readFileSync(this.#file, 'utf8')) as unknown;
      if (!isRecord(value) || value.v !== 1) return empty();
      const { taken, asking } = value;
      return {
        v: 1,
        ...(typeof value.company === 'string' ? { company: value.company.slice(0, 100) } : value.company === null ? { company: null } : {}),
        ...(isRecord(asking) && Number.isSafeInteger(asking.count) && (asking.count as number) > 0 && (asking.count as number) < 10 && KINDS.includes(asking.kind as string) && Number.isFinite(asking.until)
          ? { asking: { count: asking.count as number, kind: asking.kind as MyDeviceKind, until: asking.until as number } } : {}),
        ...(typeof value.number === 'string' ? { number: value.number.slice(0, 100) } : {}),
        ...(isRecord(taken) && Number.isSafeInteger(taken.count) && Number.isFinite(taken.at) ? { taken: { count: taken.count as number, at: taken.at as number } } : {}),
        cards: rows(value.cards, (row) => { const card = cardOf(row); return card && { ...card, ...(isRecord(row) && row.own === true ? { own: true as const } : {}) }; }),
        agents: rows(value.agents, plain),
        heard: rows(value.heard, time),
        told: rows(value.told, time),
        knows: rows(value.knows, (keys) => Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string').slice(0, MAX_ROWS) : undefined),
      };
    } catch { return empty(); }
  }

  /** Changes it whole or not at all. Only for the process that holds the lock. True: something is different now. */
  change(work: (kept: Kept) => void): boolean {
    const kept = this.read();
    const before = JSON.stringify(kept);
    work(kept);
    const after = fitting(kept);
    if (after === undefined || after === before) return false;
    const next = `${this.#file}.${process.pid}`;
    try {
      fs.writeFileSync(next, after, { mode: 0o600 });
      fs.renameSync(next, this.#file);
      return true;
    } catch { fs.rmSync(next, { force: true }); return false; } // a scanner held it: names come again with the next word of that device
  }
}
