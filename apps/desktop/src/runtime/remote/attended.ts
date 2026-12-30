// A headless runtime an app looks after (`runtime-cli --attended`, 2.1.101, 22.12.2026): the Android app runs one as this
// phone's own PC (apps/android, docs/PHONE_RUNTIME.md). The two talk over the runtime's own pipes, one JSON line each way:
//   app → runtime (stdin)      {"join":"AJ1-…"}   join that company; {"reconnect":true}  the phone changed network;
//                              {"leave":true}     say goodbye to the company's PCs, which then drop this device
//                              {"get":"claude"}   fetch a plan's program (phone-programs.ts, with the lines that answer)
//   runtime → app (stdout)     {"ready":true,"port":n}, {"company":"<id>"|null}  once, in this order;
//                              {"join":"joined"|"already"|"failed","why"?}, {"left":true}, {"awake":true|false}
// 23.12.2026, for a company that lives only on this phone and for a key the app keeps (own-company.ts):
//   app → runtime              {"key":"<base64, 32 bytes>"}  with --key-in, the very first line: the key of the stored secrets;
//                              {"phone":{"id","name","pub","mark"?}}  with --own: link this phone as its owner's, repeatable
//   runtime → app              {"grant":{…}} | {"grant":null,"why":"…"}  answers each phone line, in their order;
//                              {"peer":n|null,"fp":"…"}  with --peer self: the listener's port on 127.0.0.1, once after `company` and
//                              at each change; it opens for the linked phone, so it comes before or after that phone's grant.
//                              `fp` (28.12.2026): this runtime's fingerprint. In a company that lives on other PCs the app finds
//                              the one inside this phone by it, and gives it the phone's screen without a way through a server
// 23.12.2026, because a sleeping phone's processor stands still and a timer in here with it:
//   runtime → app              {"due":<ms since 1970>|null}  when the next work is due, at each change, the first before `ready`
//   app → runtime              {"due":true}  its alarm for that time went off: do what is due now
// 24.12.2026, because Android hides the phone's networks from this runtime (devices/phone-nets.ts checks and keeps the list):
//   app → runtime              {"nets":[{"name","kind","addresses":["192.168.1.23/24",…],"gateway"?},…]}  after the key, and when an
//                              address came or left; in one line with "reconnect":true when the phone changed network
//   runtime → app              {"nets":true}  send the list of this moment: the next `nets` line is the answer
// - The key opens everything stored here and a grant holds the company's private key: neither is ever in a log line or an
//   error text, and the key gets no answer. Nothing is opened before the key is here; without it the runtime ends (cli.ts).
// - One reader takes stdin from the first line to the last. A second one would lose what came together with the key.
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
import type { OwnGrant } from './own-company.ts';
import type { ProgramSay } from './phone-programs.ts';

export type AttendedSay =
  | { ready: true; port: number }
  | { company: string | null }
  | { join: HeadlessJoinResult; why?: string }
  | { left: true }
  | { awake: boolean }
  | { due: number | null }
  | OwnGrant
  | { peer: number | null; fp: string }
  | { nets: true }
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
  /** The phone's networks as the app sees them, unchecked; `moved`: the same line said `reconnect`. */
  nets?(value: unknown, moved: boolean): void;
  /** The app's alarm woke the phone for the time `due` named. */
  due(): void;
  /** The person wants this program here (only on a phone). */
  get?(program: string): void;
  /** Links the phone the app names (only in a company of this phone's own; it never throws). */
  phone?(value: unknown): Promise<OwnGrant>;
  /** For the log beside stdout. */
  log(text: string): void;
}

/** How long the app has for the key line: it writes it at once, so a wait this long means it never comes. */
export const KEY_WAIT_MS = 30_000;

/** The key out of the first line; why there is none never repeats the line. */
export async function readKey(lines: AsyncIterator<string>, waitMs = KEY_WAIT_MS): Promise<Buffer | { why: string }> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), waitMs); });
  const first = await Promise.race([lines.next(), late]).finally(() => clearTimeout(timer));
  if (first === 'late') return { why: `no key came within ${Math.round(waitMs / 1000)} seconds` };
  if (first.done) return { why: 'stdin ended before the key came' };
  let key: unknown;
  try { key = (JSON.parse(first.value) as { key?: unknown } | null)?.key; } catch { /* the sentence below says it */ }
  if (typeof key !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(key)) return { why: 'the first line held no key of 32 bytes' };
  return Buffer.from(key, 'base64');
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
    let asked: { join?: unknown; leave?: unknown; reconnect?: unknown; due?: unknown; get?: unknown; phone?: unknown; nets?: unknown } | null;
    // The line itself is never repeated: it may hold a code.
    try { asked = JSON.parse(line) as typeof asked; } catch { deps.log('[attended] a line that is no JSON was skipped'); continue; }
    if (asked?.nets !== undefined) deps.nets?.(asked.nets, asked.reconnect === true); // before the reconnect, which then knows the new addresses
    if (asked?.reconnect === true) deps.reconnect();
    if (asked?.due === true) deps.due();
    if (typeof asked?.get === 'string') deps.get?.(asked.get);
    if (asked?.phone !== undefined && deps.phone) deps.say(await deps.phone(asked.phone));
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
