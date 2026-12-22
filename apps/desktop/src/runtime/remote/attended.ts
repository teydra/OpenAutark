// A headless runtime an app looks after (`runtime-cli --attended`, 2.1.101, 22.12.2026): the Android app runs one as this
// phone's own PC (apps/android, docs/PHONE_RUNTIME.md). The two talk over the runtime's own pipes, one JSON line each way:
//   app → runtime (stdin)      {"join":"AJ1-…"}   join that company; {"reconnect":true}  the phone changed network;
//                              {"leave":true}     say goodbye to the company's PCs, which then drop this device
//                              {"get":"claude"}   fetch Claude Code or Codex (phone-programs.ts, with the lines that answer)
//   runtime → app (stdout)     {"ready":true,"port":n}, {"company":"<id>"|null}  once, in this order;
//                              {"join":"joined"|"already"|"failed","why"?}, {"left":true}, {"awake":true|false}
// - The join code comes in here and not as an argument or in the environment: another process of this device can read both
//   (/proc/<pid>/cmdline, environ), and an agent's shell inherits the second. It is in no line that goes out.
// - The end of stdin is the app's end, or its Stop: the runtime then shuts down as it does on SIGTERM. The signal cannot
//   carry that: proot ignores SIGTERM and passes none on, and an app the system killed sends nothing at all.
// - `awake` follows the host's one keepAwake hold (day/keep-awake.ts) and the linked PCs' calls (devices/tools.ts), so the
//   app holds its wake lock while agents work here and not all day.
// Owns: the lines and their order. Never: the join itself (headless-join.ts), or starts and ends the process (cli.ts).

import os from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import type { HeadlessJoinResult } from './headless-join.ts';
import type { ProgramSay } from './phone-programs.ts';

export type AttendedSay =
  | { ready: true; port: number }
  | { company: string | null }
  | { join: HeadlessJoinResult; why?: string }
  | { left: true }
  | { awake: boolean }
  | ProgramSay;

export interface AttendedDeps {
  /** What the app writes, a line at a time; it ends when the app closes the pipe or is gone. */
  lines: AsyncIterable<string>;
  say(message: AttendedSay): void;
  /** One try with this code; `line` gets what headless-join.ts reports (never the code). */
  join(code: string, line: (text: string) => void): Promise<HeadlessJoinResult>;
  /** The goodbye 'left' to every PC that is linked now. */
  leave(): Promise<void>;
  reconnect(): void;
  /** The person wants this program here (only on a phone). */
  get?(program: string): void;
  /** For the log beside stdout. */
  log(text: string): void;
}

/** What a failed join says on the phone's screen: the last line without its "[join] failed (…):" (headless-join.ts). */
export const whyOf = (line: string | undefined): string | undefined => line?.replace(/^\[join\]\s*(?:failed(?:\s*\([^)]*\))?:\s*)?/, '').trim() || undefined;

/** Reads the app's lines until they end. A join runs beside the reading, so a Stop while it waits is heard at once. */
export async function attend(deps: AttendedDeps): Promise<void> {
  let joining = false;
  const join = async (code: string) => {
    let last: string | undefined;
    const result = await deps.join(code, (text) => { last = text; deps.log(text); })
      .catch((error: unknown): HeadlessJoinResult => { last = String((error as Error)?.message ?? error); return 'failed'; });
    const why = result === 'failed' ? whyOf(last) : undefined;
    deps.say({ join: result, ...(why ? { why } : {}) });
  };
  for await (const line of deps.lines) {
    if (!line.trim()) continue;
    let asked: { join?: unknown; leave?: unknown; reconnect?: unknown; get?: unknown } | null;
    // The line itself is never repeated: it may hold a code.
    try { asked = JSON.parse(line) as typeof asked; } catch { deps.log('[attended] a line that is no JSON was skipped'); continue; }
    if (asked?.reconnect === true) deps.reconnect();
    if (typeof asked?.get === 'string') deps.get?.(asked.get);
    if (asked?.leave === true) {
      await deps.leave().catch((error: unknown) => deps.log(`[attended] goodbye failed: ${String((error as Error)?.message ?? error)}`));
      deps.say({ left: true });
    }
    if (typeof asked?.join !== 'string') continue;
    if (joining) { deps.log('[attended] a join is running already, the second code was not used'); continue; }
    joining = true;
    void join(asked.join.trim()).finally(() => { joining = false; });
  }
}

/** The host's keepAwake for an attended runtime: `changed(true)` with the first hold, `changed(false)` once none is left. */
export function awakeHolds(changed: (awake: boolean) => void): () => () => void {
  let holds = 0;
  return () => {
    let mine = true;
    if (++holds === 1) changed(true);
    return () => {
      if (!mine) return;
      mine = false;
      if (--holds === 0) changed(false);
    };
  };
}

/**
 * Android refuses an app the list of network interfaces (apps with targetSdk 30 and up get EACCES), and os.networkInterfaces()
 * throws then – in every place that asks for this PC's addresses, some of them in a timer. From here on a refusal is "none".
 */
export function tolerateHiddenInterfaces(): void {
  const real = os.networkInterfaces;
  os.networkInterfaces = () => { try { return real(); } catch { return {}; } };
  syncBuiltinESMExports(); // the named imports of node:os see it too
}
