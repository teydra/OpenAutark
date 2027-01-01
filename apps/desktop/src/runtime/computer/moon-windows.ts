// Which of the open windows a Moonwalk job can be in, and which one a name means.
// Owns: the comparison of names, the windows no job works in, which small window belongs to a browser's page, and what was seen or opened before a job began.
// Never: lists the windows, or decides where a job is (moon-side.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { PcReading } from './moon-pc-screen.ts';
import type { WindowInfo, WindowNodes } from './service.ts';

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
  return pageOf(windows, open.find((w) => plain(w.process) === want) ?? open.find((w) => plain(w.title) === want)
    ?? open.find((w) => ` ${plain(w.title)} `.includes(` ${want} `)));
}

/** A window a job can be in. */
export function worked(w: WindowInfo): boolean {
  return !w.app && !!w.title && w.title !== 'Program Manager' && !SCENERY.has(plain(w.process).replaceAll(' ', '')) && !(w.rect && (w.rect[2] <= 1 || w.rect[3] <= 1));
}

/** "Google Chrome" in "Drum machine - Google Chrome": a browser's own windows all end in its name, what it shows over a page does not. */
const ending = (title: string): string => plain(title.split(/\s[-\u2013\u2014]\s/).at(-1) ?? '');

/** A browser's question over its page ("Translate this page?", "Restore pages?") is a window of its own, with a title and often in
 *  front: small, inside the browser's window and above it in the list, which runs from front to back. Windows' own dialogs
 *  ("Save as") are none: a job works in those. */
function beside(windows: readonly WindowInfo[], small: WindowInfo, page: WindowInfo): boolean {
  if (small.pid !== page.pid || !small.rect || !page.rect || small.minimized || page.minimized) return false;
  if (!BROWSERS.has(plain(small.process)) || !small.cls?.startsWith('Chrome_WidgetWin') || !worked(small) || !worked(page)) return false;
  const [x, y, width, height] = small.rect;
  const [left, top, wide, high] = page.rect;
  return width * height <= wide * high / 4 && x + width / 2 > left && x + width / 2 < left + wide && y + height / 2 > top && y + height / 2 < top + high
    && ending(small.title) !== ending(page.title) && windows.indexOf(small) < windows.indexOf(page);
}

/** The window a job is in when it is in this one: the browser's own behind its small question, else the window itself. */
export function pageOf(windows: readonly WindowInfo[], window: WindowInfo | undefined): WindowInfo | undefined {
  return window && (windows.find((w) => beside(windows, window, w)) ?? window);
}

/** The small questions that lie over this browser window. */
export const besides = (windows: readonly WindowInfo[], page: WindowInfo): WindowInfo[] => windows.filter((w) => beside(windows, w, page));

/** The reading of a browser's window with its small questions as parts of it, so a job sees the page and can answer them too. */
export async function withBesides(page: WindowNodes, small: readonly WindowInfo[], read: (hwnd: number) => Promise<WindowNodes>): Promise<WindowNodes> {
  if (!small.length) return page;
  const whole = { ...page, nodes: [...page.nodes], popups: [...page.popups] };
  for (const { hwnd, title } of small) {
    // It closed between the list and the look: the page is there without it.
    const part = await read(hwnd).catch((error: unknown) => { if (error instanceof WorkforceError && error.code === 'not_found') return undefined; throw error; });
    const rows = part?.nodes.slice(0, part.popups[0]?.from) ?? [];
    if (!rows.length || whole.nodes.some((node) => node.rid !== undefined && node.rid === rows[0]!.rid)) continue;
    const from = whole.nodes.length;
    whole.nodes.push(...rows.map((node) => (node.p < 0 ? node : { ...node, p: node.p + from })));
    whole.popups.push({ hwnd, from, beside: title });
  }
  return whole;
}
