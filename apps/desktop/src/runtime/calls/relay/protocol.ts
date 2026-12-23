// What the runtime and the meeting relay's own process say to each other, one JSON line each (relay-process.ts, relay-main.ts).
// Owns: these shapes only.

import type { RelayUse, Word } from './turn.ts';

export type RelayOrder =
  /** Open the port on these addresses of this PC, or on more of them; answered with `open` (all that are open) or `failed`. */
  | { op: 'open'; addresses: string[]; port: number }
  /** The logins a meeting has from now on, all of them; none ends it. Answered with `held`. */
  | { op: 'hold'; meeting: string; words: Word[] }
  | { op: 'use' };

export type RelayNews =
  | { at: 'open'; port: number; addresses: string[] }
  | { at: 'failed'; code: string }
  /** The logins of a hold are in force. */
  | { at: 'held'; meeting: string }
  /** A login was used from this address. */
  | { at: 'used'; login: string; address: string; tcp: boolean }
  /** What it carries; `cpu` in microseconds since its start, `memory` in bytes. */
  | ({ at: 'use'; lines: number; cpu: number; memory: number } & RelayUse)
  /** A line without an address or a login. */
  | { at: 'log'; line: string };
