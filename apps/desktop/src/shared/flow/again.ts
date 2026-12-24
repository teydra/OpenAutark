// The one waiting rule (Einfach-Runde 29.11.2026; owner: "nicht hier eine Lösung und da eine andere" – before, about
// twenty hand-made schedules waited between tries: ladders like 1, 2, 5, 15, 30, 60 s copied three times, flat 10 and
// 30 minutes, doublings from 0.5 s, 5 s, 15 s and 60 s). Every try again – a socket, a dial, a line or a recording
// waiting for its receiver, work waiting for an account – waits `first × 2^(tries−1)`, at most
// `max`, with one of the paces below, each named for what it protects. A hint the other side gave (a provider's retry-after) wins when
// it is longer.
// Owns: the paces and the formula. Never: holds a timer or state (the caller counts its tries and sets its timer).

export interface Pace {
  /** The wait before the first try again. */
  readonly first: number;
  /** The longest wait; reached by doubling. */
  readonly max: number;
}

export const PACE = {
  /** A Stop the engine cannot take yet, because the turn is only just starting (engines/codex/interrupt.ts). */
  stop: { first: 10, max: 500 },
  /** A page or phone link in front of the person, reconnecting after a drop (owner 27.11.2026: "it simply reconnects fast by itself"; Again.FRONT in Java). */
  front: { first: 500, max: 2_000 },
  /** A page a person looks at, reconnecting to its PC: fast, never long (hidden, or refused by its PC). */
  page: { first: 500, max: 10_000 },
  /** A link between devices or to the meeting server. */
  link: { first: 1_000, max: 30_000 },
  /** A straight way to a PC whose link runs over the meeting server (runtime/devices/mesh-direct.ts): fast at first, then next to nothing. */
  direct: { first: 1_000, max: 5 * 60_000 },
  /** A phone whose page sleeps and says itself when it wakes (sync link-retry.ts): only a safety round, its wake signal links at once. */
  asleep: { first: 5 * 60_000, max: 15 * 60_000 },
  /** Something a person made (a chat line, a report, a recording) waiting for its receiver. */
  send: { first: 5_000, max: 60_000 },
  /** Work waiting for an account or model to be usable again. */
  work: { first: 60_000, max: 30 * 60_000 },
} as const satisfies Record<string, Pace>;

/**
 * The wait before try again number `tries` (1 = the first try again): `first × 2^(tries−1)`, at most `max`; `hintMs`
 * (what the other side asked for) wins when it is longer.
 */
export function againIn(tries: number, pace: Pace, hintMs?: number): number {
  const step = Math.max(1, Math.floor(Number.isFinite(tries) ? tries : 1));
  const wait = Math.min(pace.first * 2 ** Math.min(step - 1, 30), pace.max);
  return hintMs !== undefined && Number.isFinite(hintMs) && hintMs > wait ? hintMs : wait;
}

/**
 * A wait spread by ±20 % (17.12.2026, "the app must not go crazy when the internet drops"): after a drop every link of
 * every PC and phone would otherwise try again on the same second, again and again, and meet each other at the server.
 * For links and sockets that dial out; a person's own retry stays exact. `random` only for tests.
 */
export function jittered(ms: number, random: () => number = Math.random): number {
  const r = random();
  return Math.round(ms * (0.8 + 0.4 * (Number.isFinite(r) ? Math.min(Math.max(r, 0), 1) : 0.5)));
}
