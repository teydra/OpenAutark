// 16.12.2026 (research item 4, after OpenHands' stuck detector): nothing stopped an agent from repeating the same failing
// call. From its third failure in a run, the same call – tool and arguments – says so in its result; it still answers and
// nothing halts. A resend under one call id counts once.
// Owns: the count per registry (registry.ts call). Never: keeps arguments (only their hash), halts or retries a call.

import { createHash, randomUUID } from 'node:crypto';
import type { ToolOutput } from './types.ts';

const KEPT = 500; // calls counted at most; beyond it the count starts anew

export class FailedCalls {
  private readonly calls = new Map<string, Set<string>>(); // hash of (run, tool, arguments) → the call ids that failed

  /** `output`, with one more line from the third failure of this call in this run. */
  note(runId: string, name: string, args: unknown, callId: string, output: ToolOutput): ToolOutput {
    if (!output.isError || !runId) return output;
    const key = createHash('sha256').update(`${runId}\n${name}\n${JSON.stringify(args ?? null)}`).digest('base64');
    if (this.calls.size >= KEPT && !this.calls.has(key)) this.calls.clear();
    const ids = this.calls.get(key) ?? new Set<string>();
    this.calls.set(key, ids.add(callId || randomUUID()));
    return ids.size < 3 ? output : { ...output, content: [...output.content, { type: 'text', text: `This exact call failed ${ids.size} times; change the approach.` }] };
  }
}
