// The screen of a phone as the step `moon` brings it, and where a finger reaches what on it.
// Owns: the shape of a reading, the row a point belongs to, what lies over it, the point a touch goes to, the list that goes on.
// The app asks the same again right before the touch (MoonScreen.java); both are held to test/fixtures/moon-touch.json.
// Never: what a thing is called or does (moon-screen.ts), the touch itself (moon-run.ts).
import type { PhoneNode } from './uiautomator.ts';

/** A row of the step `moon`: that of `ui_tree`, plus what only a worker without eyes needs to know. */
export interface MoonNode extends PhoneNode {
  /** It takes text. */
  edit?: boolean;
  /** Text of several lines: only there a line break is one. */
  lines?: boolean;
  /** A PC's document or note: more of its text is shown and kept than of a field on a phone. */
  long?: boolean;
  /** What stands in the field while it is empty. */
  hint?: string;
  /** A secret field that holds something; what it holds never leaves the phone. */
  filled?: boolean;
  /** A phone's WebView: the number of the page in it. Another page has another one (moon-site.ts). */
  doc?: number;
  /** A PC: a saved login may go in here (computer/moon-pc-login.ts). */
  login?: boolean;
  /** A PC: a secret field of the browser itself, not of the page it shows. */
  apart?: boolean;
  /** A PC: the element itself, the same in every reading while it is there. */
  rid?: string;
  heading?: boolean;
  /** This list goes on below, or above. */
  down?: boolean;
  up?: boolean;
}

/** Something over the app. A small window of the app itself (the suggestions under a field) is read too: its rows start at `from`,
 *  and it covers only the ones before. */
export interface Cover { bounds: [number, number, number, number]; name: string; from?: number }

export interface MoonScreen {
  /** The app's number of this reading. */
  id?: number;
  nodes: MoonNode[];
  pkg: string;
  title: string;
  /** A PC: where a saved login would go here (computer/moon-pc-screen.ts). A phone's is read from its rows (moon-site.ts). */
  site?: string;
  /** Android's number of the window in front: another one is another place, also in the same app. */
  window: number;
  width: number;
  height: number;
  /** A dialog or a menu stands in front of the app. */
  front?: boolean;
  /** What lies over the app: the keyboard, the bars of the system, a small window of its own. A touch there never reaches the app. */
  covers?: Cover[];
  locked?: boolean;
}

export type Box = [number, number, number, number];

export const area = ([l, t, r, b]: Box): number => Math.max(0, r - l) * Math.max(0, b - t);

/** The row a touch at this point reaches: the last one drawn there that takes a touch. The app asks the same again (MoonScreen.java). */
export function touched(nodes: readonly MoonNode[], x: number, y: number): number {
  let hit = -1;
  nodes.forEach((node, i) => {
    const b = node.bounds;
    if (b && (node.clickable || node.edit) && x >= b[0] && x < b[2] && y >= b[1] && y < b[3]) hit = i;
  });
  return hit;
}

/** What lies over the app at this point for a touch meant for `row`. The app asks the same again (MoonScreen.java). */
export function coverAt(screen: MoonScreen, x: number, y: number, row: number): string | undefined {
  return screen.covers?.find(({ bounds: b, from }) => x >= b[0] && x < b[2] && y >= b[1] && y < b[3] && (from === undefined || row < from))?.name;
}

/** The middle of what shows of this row. */
export function middleOf(screen: MoonScreen, row: number): { x: number; y: number } | null {
  const box = shown(screen, row);
  return box && { x: Math.floor((box[0] + box[2]) / 2), y: Math.floor((box[1] + box[3]) / 2) };
}

function shown(screen: MoonScreen, row: number): Box | null {
  const bounds = screen.nodes[row]?.bounds;
  if (!bounds) return null;
  const box: Box = [Math.max(0, bounds[0]), Math.max(0, bounds[1]), Math.min(screen.width, bounds[2]), Math.min(screen.height, bounds[3])];
  return area(box) ? box : null;
}

/** A point of this row that really reaches it: its middle, else one beside what lies over it. Null: it is covered. */
export function pointOf(screen: MoonScreen, row: number): { x: number; y: number } | null {
  const box = shown(screen, row);
  if (!box) return null;
  for (const [across, down] of [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75], [0.1, 0.5], [0.9, 0.5]] as const) {
    const x = Math.floor(box[0] + (box[2] - box[0]) * across);
    const y = Math.floor(box[1] + (box[3] - box[1]) * down);
    if (touched(screen.nodes, x, y) === row && coverAt(screen, x, y, row) === undefined) return { x, y };
  }
  return null;
}

/** The nearest list around a row that can go on in this direction, else the largest one on the screen. */
export function listOf(screen: MoonScreen, row: number | null, back: boolean): number {
  const { nodes } = screen;
  const goes = (i: number): boolean => !!(back ? nodes[i]?.up : nodes[i]?.down);
  for (let i = row ?? -1; i >= 0; i = nodes[i]?.parent ?? -1) if (goes(i)) return i;
  if (row !== null) return -1;
  let best = -1;
  nodes.forEach((node, i) => {
    if (goes(i) && node.bounds && (best < 0 || area(node.bounds) > area(nodes[best]?.bounds ?? [0, 0, 0, 0]))) best = i;
  });
  return best;
}
