// The time with each request of a Codex turn, as a developer item of its own behind the tool results (thread/inject_items, sent
// just before our tool's answer: 3–7 ms, about 10 tokens; the results and everything before them stay as they are, 0.180.0).
// An item that arrives while the model writes its last answer makes Codex ask the model once more. So it goes only while
// another request is sure to follow: a direct call waits for its answer (of several, the last one to end), or a code-mode script
// is open. A script that runs on in the background is neither. A thread resumed in a new process reports no scripts
// (code-mode.ts); there a call inside one counts unless the model began something new since it was asked for and is still at it.
// Owns: when the time is given, and that it stands once per request. Never: touches a tool's result.

import { isNestedCall, CODE_EXEC, CODE_WAIT } from '../code-mode.ts';
import type { RpcNote } from '../line-rpc.ts';
import { isRecord, num } from '../shared.ts';
import type { EngineEvent } from '../types.ts';
import type { RpcClient } from './rpc.ts';

/** A script call hands back to the model after this long, unless the model names another time. */
const YIELD_MS: Record<string, number> = { [CODE_EXEC]: 30_000, [CODE_WAIT]: 10_000 };
/** So long before that the time goes out, to be there first. */
const AHEAD_MS = 300;

/** When a script call hands back: wait's argument, or exec's first line `// @exec: {"yield_time_ms": 1000}`. */
function yieldMs(name: string, args: unknown): number {
  const given = isRecord(args) ? args : {};
  const pragma = /^\s*\/\/\s*@exec:.*"yield_time_ms"\s*:\s*(\d+)/.exec(String(given.source ?? ''))?.[1];
  return num(given.yield_time_ms) ?? num(Number(pragma)) ?? YIELD_MS[name]!;
}

export class CodexClock {
  private readonly rpc: Pick<RpcClient, 'request'>;
  private readonly threadId: string;
  private readonly clock: () => string;
  private readonly scripts = new Map<string, ReturnType<typeof setTimeout>>(); // open script call → its timer
  private direct = 0; // calls outside a script that still run: the next request waits for all of them
  private reports = false; // this thread reports its scripts
  private items = 0; // what the model wrote in this turn: answers and thoughts
  private writing = false; // … and its response is not over yet
  private given: string | undefined; // what stands in front of the next request already
  private refused = false;

  constructor(rpc: Pick<RpcClient, 'request'>, threadId: string, clock: () => string) {
    this.rpc = rpc;
    this.threadId = threadId;
    this.clock = clock;
  }

  /** A script call began or ended (CodeCalls). */
  script(event: EngineEvent): void {
    if (event.type === 'tool_start') {
      this.reports = true;
      const timer = setTimeout(() => void this.send(), Math.max(0, yieldMs(event.name, event.args) - AHEAD_MS));
      timer.unref?.();
      this.scripts.set(event.callId, timer);
    } else if (event.type === 'tool_end') {
      clearTimeout(this.scripts.get(event.callId));
      this.scripts.delete(event.callId);
    }
  }

  /** The turn's notifications: where the model's response begins and ends. */
  note({ method, params }: RpcNote): void {
    const over = method === 'thread/tokenUsage/updated';
    if (!over && !(method === 'item/started' && isRecord(params.item) && (params.item.type === 'agentMessage' || params.item.type === 'reasoning'))) return;
    if (!over) this.items++;
    this.writing = !over;
    this.given = undefined;
  }

  /** A tool call comes in; what it returns goes to give() with its end. */
  asked(callId: string | undefined): number {
    if (!isNestedCall(callId)) this.direct++;
    return this.items;
  }

  /** The call is done and its answer goes back next. */
  async give(callId: string | undefined, asked: number | undefined): Promise<void> {
    const follows = !isNestedCall(callId) ? --this.direct === 0 : this.reports ? this.scripts.size > 0 : !this.writing || asked === this.items;
    if (follows) await this.send();
  }

  end(): void {
    for (const timer of this.scripts.values()) clearTimeout(timer);
    this.scripts.clear();
  }

  private async send(): Promise<void> {
    if (this.refused) return;
    const text = this.clock();
    if (text === this.given) return;
    this.given = text;
    const item = { type: 'message', role: 'developer', content: [{ type: 'input_text', text }] };
    try { await this.rpc.request('thread/inject_items', { threadId: this.threadId, items: [item] }, 10_000); } catch { this.refused = true; } // a Codex without it: the turn goes on without the time
  }
}
