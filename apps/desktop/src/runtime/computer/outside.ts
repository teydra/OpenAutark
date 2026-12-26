// Whose hands are on this PC's screen (My ID, 23.12.2026, 24.12.2026). A step that only the person at this PC may take
// (person/own-screen.ts, person/said.ts) asks here first, because a click there looks the same whoever makes it:
//   device  another device works this screen through Autark: an agent of a linked PC may click here, also in Autark's window.
//   agent   an agent puts input into Autark's own window (own-window.ts notes it before the input goes out).
// Each company runs as its own process and any of them may carry such a step, so each writes its own small file into one
// folder of this user's own data, with both reasons in it, and all of them are read. Where that is comes from the system, not
// from the environment: that differs from one company's process to the next (AUTARK_DATA).
// What goes into Autark's own window waits for its note: without one it is not sent. What may go to another window goes out
// either way.
// Seen: what goes through Autark's own computer tools. A program that runs as this PC's own user is that user's own.
// Owns: that folder. Never: whether such a step is allowed at all (tools/guest.ts), what is refused meanwhile (the reader).

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { MY_ID_ON } from '../../shared/model/my-id.ts';
import type { RuntimeServices } from '../contracts.ts';

/** What a click sets off reaches the runtime within this long after the step ended. */
export const OUTSIDE_SLACK_MS = 5_000;
/** No step lasts longer; one whose process ended in the middle counts until then. */
const LONGEST_MS = 10 * 60_000;

export type Hands = 'device' | 'agent';
/** The key of each in the file. */
const KEY = { device: 'until', agent: 'agent' } as const;
const ALL: readonly Hands[] = ['device', 'agent'];

/** The same for every company and every Autark of this user; another user of this computer has their own. */
export function notesFolder(platform: NodeJS.Platform = process.platform, home = ownHome()): string {
  const data = platform === 'win32' ? ['AppData', 'Local'] : platform === 'darwin' ? ['Library', 'Application Support'] : ['.local', 'share'];
  return (platform === 'win32' ? path.win32 : path.posix).join(home, ...data, 'Autark', 'outside-input');
}
function ownHome(): string {
  try { return os.userInfo().homedir || os.homedir(); } catch { return os.homedir(); }
}

let folder = notesFolder();
const fresh = () => ({ device: { running: 0, last: 0 }, agent: { running: 0, last: 0 } });
let mine = fresh();

/** Tests: another folder, and nothing remembered. */
export function useOutsideFolder(next: string): void {
  folder = next;
  mine = fresh();
}

/** Notes are made only where My ID is: nobody else reads them. */
export function handsMatter(services: Pick<RuntimeServices, 'myId'> | undefined): boolean {
  return MY_ID_ON || Boolean(services?.myId);
}

/** Both reasons go out together, so that neither wipes the other. False: only this process knows. */
function write(now: number): boolean {
  const note = Object.fromEntries(ALL.map((hands) => [KEY[hands], mine[hands].running > 0 ? now + LONGEST_MS : mine[hands].last]));
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(folder, `${process.pid}.json`), JSON.stringify(note));
    return true;
  } catch { return false; }
}

const UNNOTED = "This input would go into Autark's own window, and there Autark could not note that it comes from me: it could not write a small file (the disk may be full). Nothing was sent. Other windows work as before.";

async function during<T>(hands: Hands, work: () => T | Promise<T>, now: () => number, onlyNoted = false): Promise<T> {
  const note = mine[hands];
  note.running++;
  if (!write(now()) && onlyNoted) {
    note.running--;
    throw new WorkforceError('unavailable', UNNOTED);
  }
  try { return await work(); } finally {
    note.running--;
    note.last = now();
    if (note.running === 0) write(note.last);
  }
}

/** Runs a step another device takes on this PC's screen. */
export const fromOutside = <T>(work: () => T | Promise<T>, now: () => number = Date.now): Promise<T> => during('device', work, now);

/** Runs an input of an agent that goes into Autark's own window: the note is there before the input is, or it is not sent. */
export const intoOwnWindow = <T>(work: () => T | Promise<T>, now: () => number = Date.now): Promise<T> => during('agent', work, now, true);

/** The same for an input that may go there, or anywhere else: noted where that works, and never held back. */
export const perhapsOwnWindow = <T>(work: () => T | Promise<T>, now: () => number = Date.now): Promise<T> => during('agent', work, now);

const recent = (note: { running: number; last: number }, now: number) => note.running > 0 || (note.last > 0 && Math.abs(now - note.last) <= OUTSIDE_SLACK_MS);

/** Letting go after a Stop: a button still held in Autark's own window ends as a click there. It always happens. */
export const letGo = <T>(work: () => Promise<T>, now: () => number = Date.now): Promise<T> => (recent(mine.agent, now()) ? perhapsOwnWindow(work, now) : work());

/** Whose hands are on this screen now, or were a moment ago; undefined: as far as Autark knows, the person's. */
export function handsOnScreen(now = Date.now()): Hands | undefined {
  const found = new Set(ALL.filter((hands) => recent(mine[hands], now)));
  let names: string[] = [];
  try { names = readdirSync(folder); } catch { /* nobody ever did */ }
  for (const name of names) {
    const file = path.join(folder, name);
    try {
      const note = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      // A time further ahead than any step lasts is a wrong clock's.
      const ends = ALL.map((hands) => ({ hands, until: note[KEY[hands]] })).filter((end): end is { hands: Hands; until: number } => typeof end.until === 'number' && end.until <= now + LONGEST_MS + OUTSIDE_SLACK_MS);
      for (const { hands, until } of ends) if (now - until <= OUTSIDE_SLACK_MS) found.add(hands);
      if (ends.length > 0 && ends.every(({ until }) => now - until > LONGEST_MS)) rmSync(file, { force: true });
    } catch { /* half written: its process knows */ }
  }
  return ALL.find((hands) => found.has(hands));
}
