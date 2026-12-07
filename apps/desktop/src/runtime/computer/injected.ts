// Review of the rebuilt calls (07.12.2026, P3-6): when Autark itself last moved this PC's mouse or typed on it. The
// system's idle time counts that injected input too, and agents use mouse and keyboard all day – so "the person is at
// this PC" (calls/live/presence.ts, an agent's ring) must not come from it. computer use records every input step here
// (pointer-input.ts counted). Each company runs as its own app process on one PC, so the window is also kept in a small
// file in the temp folder that every one of them reads. Not seen: input an agent injects past computer use (its own
// shell script, an engine's own computer tool).
// Owns: that window and its file. Never: what counts as the person being there (the reader's rule).

import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** An input step of ours: from when it started to when it ended (or is planned to end). */
export interface InjectedWindow { from: number; to: number }

/** An input within this long before or after a step of ours is taken for ours. */
export const INJECTED_SLACK_MS = 2_000;
/** A window that ends further ahead than any input step lasts is a wrong clock's: not kept. */
const AHEAD_MAX_MS = 10 * 60_000;

let file = path.join(os.tmpdir(), 'autark-injected-input.json');
let own: InjectedWindow | undefined;

/** Tests: another file (and nothing remembered). */
export function useInjectedFile(next: string): void {
  file = next;
  own = undefined;
}

function shared(): InjectedWindow | undefined {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as Partial<InjectedWindow>;
    return typeof value.from === 'number' && typeof value.to === 'number' ? { from: value.from, to: value.to } : undefined;
  } catch { return undefined; }
}

/** The windows known: this process's own and the file's (another company's runtime may have written it). */
const known = (now: number) => [own, shared()].filter((one): one is InjectedWindow => one !== undefined && one.to <= now + AHEAD_MAX_MS);

/** A step of ours runs from `from` to `to`; steps that overlap one already running are one window. */
export function noteInjectedInput(from: number, to: number): void {
  const running = known(from).filter((one) => one.to >= from);
  own = { from: Math.min(from, ...running.map((one) => one.from)), to: Math.max(to, ...running.map((one) => one.to)) };
  try { writeFileSync(file, JSON.stringify(own)); } catch { /* this process still knows */ }
}

/** Whether an input seen at `at` is (or may be) one of ours. */
export function wasInjected(at: number, now: number): boolean {
  return known(now).some((one) => at >= one.from - INJECTED_SLACK_MS && at <= one.to + INJECTED_SLACK_MS);
}
