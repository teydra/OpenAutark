// 16.12.2026 (research item 4, after OpenHands' stuck detector): nothing stopped an agent from repeating the same failing
// call. From its third failure in a run, the same call – tool and arguments – says so in its result; it still answers and
// nothing halts. A resend under one call id counts once.
// Owns: the count per registry (registry.ts call). Never: keeps arguments (only their hash), halts or retries a call.

import { createHash, randomUUID } from 'node:crypto';
import type { ToolOutput } from './types.ts';

const KEPT = 500; // calls counted at most; beyond it the count starts anew

/** One text for one call's arguments: object keys sorted at every depth, arrays in order, absent or null arguments as {}. */
const fingerprint = (args: unknown): string =>
  JSON.stringify(args ?? {}, (_, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v);

export class FailedCalls {
  private readonly calls = new Map<string, Set<string>>(); // hash of (run, tool, arguments) → the call ids that failed

  /** `output`, with one more line from the third failure of this call in this run. */
  note(runId: string, name: string, args: unknown, callId: string, output: ToolOutput): ToolOutput {
    if (!output.isError || !runId) return output;
    const key = createHash('sha256').update(`${runId}\n${name}\n${fingerprint(args)}`).digest('base64');
    if (this.calls.size >= KEPT && !this.calls.has(key)) this.calls.clear();
    const ids = this.calls.get(key) ?? new Set<string>();
    this.calls.set(key, ids.add(callId || randomUUID()));
    return ids.size < 3 ? output : { ...output, content: [...output.content, { type: 'text', text: `This exact call failed ${ids.size} times; change the approach.` }] };
  }
}

/** 16.12.2026 (research round 10 item 1): the line a turn is told while it runs when an engine-native call failed twice in a row. */
export const REPEAT_NUDGE = 'The same call (same tool, same arguments) just failed twice in a row. Running it again will likely fail again – read the error and change the approach.';

/**
 * The engine's own calls (a CLI's shell, edits – they never reach the registry): the same call failing twice in a row says so
 * once (`note` returns REPEAT_NUDGE). A success or another call ends the streak; successful repeats (polling) never count.
 * Keeps only a hash of the arguments.
 */
export class FailedStreak {
  private last?: string;
  private count = 0;
  note(name: string, args: unknown, ok: boolean): string | undefined {
    const key = createHash('sha256').update(`${name}\n${fingerprint(args)}`).digest('base64');
    this.count = ok ? 0 : key === this.last ? this.count + 1 : 1;
    this.last = ok ? undefined : key;
    return this.count === 2 ? REPEAT_NUDGE : undefined;
  }
}
