// When another device last worked this PC's screen through Autark (My ID, 23.12.2026): an agent of a linked PC may click here,
// also in Autark's own window, and there its click looks like the person's. A step that only the person at this PC may take
// (person/own-screen.ts) asks here first. Each company runs as its own process and any of them may carry the other device's
// step, so each writes its own small file into one folder in the temp folder and all of them are read.
// Not seen: a script another device runs here. That is a program of this PC's own user then.
// Owns: that folder. Never: whether such a step is allowed at all (tools/guest.ts), what is refused meanwhile (the reader).

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** What a click sets off reaches the runtime within this long after the step ended. */
export const OUTSIDE_SLACK_MS = 5_000;
/** No step lasts longer; one whose process ended in the middle counts until then. */
const LONGEST_MS = 10 * 60_000;

let folder = path.join(os.tmpdir(), 'autark-outside-input');
let running = 0;
let last = 0;

/** Tests: another folder, and nothing remembered. */
export function useOutsideFolder(next: string): void {
  folder = next;
  running = 0;
  last = 0;
}

function write(until: number): void {
  try {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, `${process.pid}.json`), JSON.stringify({ until }));
  } catch { /* this process still knows */ }
}

/** Runs a step another device takes on this PC's screen. */
export async function fromOutside<T>(work: () => T | Promise<T>, now: () => number = Date.now): Promise<T> {
  running++;
  write(now() + LONGEST_MS);
  try { return await work(); } finally {
    running--;
    last = now();
    if (running === 0) write(last);
  }
}

/** Whether another device works this PC's screen now, or did a moment ago. */
export function drivenFromOutside(now = Date.now()): boolean {
  if (running > 0 || (last > 0 && Math.abs(now - last) <= OUTSIDE_SLACK_MS)) return true;
  let names: string[] = [];
  try { names = readdirSync(folder); } catch { return false; /* nobody ever did */ }
  return names.some((name) => {
    const file = path.join(folder, name);
    try {
      const { until } = JSON.parse(readFileSync(file, 'utf8')) as { until?: unknown };
      if (typeof until !== 'number' || until > now + LONGEST_MS + OUTSIDE_SLACK_MS) return false; // a wrong clock's
      if (now - until <= OUTSIDE_SLACK_MS) return true;
      if (now - until > LONGEST_MS) rmSync(file, { force: true });
      return false;
    } catch { return false; }
  });
}
