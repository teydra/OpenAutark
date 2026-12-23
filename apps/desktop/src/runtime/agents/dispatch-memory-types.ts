// What goes into and out of the gate a turn waits at (agents/dispatch-memory.ts).
// Owns: the shapes of its readings, of a turn that asks, and of what is said about a wait.
// Never: decides anything.
import type { HeavyApp, MemoryReadings } from '../system/memory-reading.ts';
import type { PcTurns } from '../system/pc-memory.ts';

export interface MemoryDeps {
  free: () => number;
  now: () => number;
  waitingForSplit: (splitId: string) => boolean;
  schedule: (check: () => void) => () => void;
  /** Windows: commit still available in bytes (cached reading); undefined elsewhere or unknown. */
  commit?: () => number | undefined;
  /** Windows: the share of the commit limit in use, 0..1 (the status line). */
  commitUsed?: () => number | undefined;
  /** Linux/macOS: the system already reclaims hard (PSI, macOS critical level). */
  pressured?: () => boolean;
  /** How late the runtime's event loop is in milliseconds (system/loop-lag.ts); undefined while unknown. */
  lag?: () => number | undefined;
  /**
   * Autark frees its own memory (idle engine processes, hidden browser tabs) – before any turn waits (relieve() says how often).
   * Resolves with what it freed in words ("2 idle engine processes"), or undefined when nothing went.
   */
  relieve?: () => Promise<string | undefined | void>;
  /** A wait passed LONG_WAIT_MS for the first time since the queue was last empty – a bare trigger (the state is in state()). */
  longWait?: () => void;
  /** The heaviest other programs (cached; may be undefined until read). */
  apps?: () => HeavyApp[] | undefined;
  /** This PC's other companies and the budget they share; without it this gate is alone. */
  pc?: PcTurns;
  /** On a phone: how many of Android's places Autark's programs take now. Absent on a PC, where no turn waits for one. */
  programs?: () => number;
}

export interface SystemTurnMemoryOptions {
  /** All readings come from here (system/memory-reading.ts); without it one of its own (no Windows commit without main's reading). */
  readings?: MemoryReadings;
  relieve?: MemoryDeps['relieve'];
  longWait?: MemoryDeps['longWait'];
  apps?: MemoryDeps['apps'];
  lag?: MemoryDeps['lag'];
  pc?: PcTurns;
  programs?: MemoryDeps['programs'];
}

/** Why a turn may not start now: available RAM, Windows' commit, the system's own pressure signal (Linux/macOS), Autark itself being behind, its budget being used up, or a phone's places for programs being taken. */
export type MemoryShort = 'ram' | 'commit' | 'pressure' | 'busy' | 'budget' | 'programs';

/** One turn at the gate. */
export interface Admission {
  runId: string;
  split?: { splitId: string; parentRunId: string };
  /** A person waits on this turn: first in the queue, and never held – not by memory, not because Autark is busy. */
  person?: boolean;
  /** Its engine starts later, and engineStarts() says when; without it the admission counts as the start. */
  engineLater?: boolean;
  signal: AbortSignal;
}

export type Release = () => void;
export interface WaitNote {
  freeMiB: number;
  reservedMiB: number;
  targetMiB: number;
  /** Windows: commit still available. */
  commitFreeMiB?: number;
  /** Linux/macOS: the system reported memory pressure. */
  pressured?: true;
  /** Which limit holds the turn (short()); the texts and thresholds read it from here. */
  short?: MemoryShort;
  /** 'busy': the event loop's lateness and the turns at work. */
  lagMs?: number;
  atWork?: number;
  /** What all of Autark holds and may hold on this PC, while the budget holds a part. */
  usedMiB?: number;
  budgetMiB?: number;
  /** Set on the later reports of a long wait (LONG_WAIT_MS steps). */
  waitedMs?: number;
  /** What Autark's relief freed during this wait, when it freed anything. */
  relieved?: string;
  /** The heaviest other programs, when known. */
  apps?: HeavyApp[];
}

/** The gate's waits now (root/status.ts Memory line). */
export interface MemoryWaitState {
  waiting: number;
  /** How long the oldest waiting turn waits. */
  waitedMs: number;
  freeMiB: number;
  commitFreeMiB?: number;
  /** Windows: percent of the commit limit in use. */
  commitUsedPct?: number;
  pressured?: true;
  /** Which limit holds the turns (short()). */
  short?: MemoryShort;
  /** What Autark's relief freed during this wait (agents/memory-relief.ts), when it freed anything. */
  relieved?: string;
  apps?: HeavyApp[];
}
