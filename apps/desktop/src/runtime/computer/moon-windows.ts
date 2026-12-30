// Which of the open windows a Moonwalk job can be in, and which one a name means.
// Owns: the comparison of names, the windows no job works in, and what was seen or opened before a job began. Never: lists the windows, or decides where a job is (moon-side.ts).

import type { PcReading } from './moon-pc-screen.ts';
import type { WindowInfo } from './service.ts';

/** A program opened before a job began: the windows that stood there before it, and whether this PC has it. */
export interface PcAhead { name: string; windows: readonly WindowInfo[]; opened: Promise<boolean> }

/** The window in front, read before a job began: `at` is when it stood still. */
export interface PcGlance { window?: WindowInfo; known: Set<number>; reading: PcReading; at: number }

/** Programs that show web pages, by their plain name. */
export const BROWSERS: ReadonlySet<string> = new Set(['chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi', 'arc', 'iexplore', 'chromium', 'librewolf', 'waterfox', 'zen', 'thorium']);

/** Windows that are always there and are no program anybody works in. */
const SCENERY = new Set(['textinputhost', 'shellexperiencehost', 'startmenuexperiencehost', 'searchhost']);

/** A name without case, signs and ".exe", to compare it. */
export const plain = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/\.exe$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The window a name means: its program, or words of its title. */
export function windowNamed(windows: readonly WindowInfo[], name: string): WindowInfo | undefined {
  const want = plain(name);
  if (!want) return undefined;
  const open = windows.filter(worked);
  return open.find((w) => plain(w.process) === want) ?? open.find((w) => plain(w.title) === want)
    ?? open.find((w) => ` ${plain(w.title)} `.includes(` ${want} `));
}

/** A window a job can be in. */
export function worked(w: WindowInfo): boolean {
  return !w.app && !!w.title && w.title !== 'Program Manager' && !SCENERY.has(plain(w.process).replaceAll(' ', '')) && !(w.rect && (w.rect[2] <= 1 || w.rect[3] <= 1));
}
