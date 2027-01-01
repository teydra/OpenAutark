// Which things of a new reading are still the ones of the reading before, when the thing just pressed has changed its words.
// A grid of buttons ("enable beat 3" in every row) is told apart by the words around each one. A press that renames its own
// button changes those words for all its neighbours, and without this they would all get new numbers in the middle of an answer.
// Owns: finding a row again, and whether anything but the pressed thing's own words changed around a thing.
// Never: gives out numbers (shared/model/moon-look.ts), reads or touches a screen.
import { likeness } from '../../shared/model/moon-look.ts';
import { readScreen, type ScreenRead } from './moon-screen.ts';
import type { MoonNode, MoonScreen } from './moon-touch.ts';

export interface Seen { screen: MoonScreen; read: ScreenRead }

/** The way from a row to the same row in the next reading, -1 without one. A PC names its elements; a phone does not, so there
 *  only a screen built just like the one before has the same rows. */
function finder(was: MoonScreen, is: MoonScreen): ((row: number) => number) | null {
  if (was.pkg !== is.pkg || was.window !== is.window) return null;
  if (was.nodes.some(({ rid }) => rid)) {
    const rows = new Map(is.nodes.flatMap(({ rid }, i) => (rid ? [[rid, i] as const] : [])));
    return (row) => rows.get(was.nodes[row]?.rid ?? '') ?? -1;
  }
  const alike = was.nodes.length === is.nodes.length && was.nodes.every((node, i) => node.cls === is.nodes[i]?.cls && node.parent === is.nodes[i]?.parent);
  return alike ? (row) => row : null;
}

/** A row and all that stands in it. */
function within(nodes: readonly MoonNode[], row: number): number[] {
  const all = new Set([row]);
  nodes.forEach((node, i) => { if (all.has(node.parent)) all.add(i); });
  return [...all];
}

/** `pressed`: its row in the reading before. Gives its row now, and per thing of the new reading the place of the same thing in the old one. */
export function sameThings(was: Seen, pressed: number, { screen, read }: Seen): { pressed: number; kept: Map<number, number> } | null {
  const find = finder(was.screen, screen);
  const row = find?.(pressed) ?? -1;
  if (!find || row < 0) return null;
  const old = within(was.screen.nodes, pressed);
  const now = within(screen.nodes, row);
  const kept = new Map<number, number>();
  if (old.length !== now.length) return { pressed: row, kept };
  // The new screen with the pressed thing's old words: what reads as before in it had nothing else change around it.
  const nodes = [...screen.nodes];
  now.forEach((at, k) => {
    const { text: _text, desc: _desc, ...rest } = nodes[at]!;
    const { text, desc } = was.screen.nodes[old[k]!]!;
    nodes[at] = { ...rest, ...(text === undefined ? {} : { text }), ...(desc === undefined ? {} : { desc }) };
  });
  const back = readScreen({ ...screen, nodes });
  const backAt = new Map(back.rows.map((at, i) => [at, i]));
  const readAt = new Map(read.rows.map((at, i) => [at, i]));
  was.read.rows.forEach((at, before) => {
    const to = find(at);
    const then = was.read.read.items[before];
    const item = read.read.items[readAt.get(to) ?? -1];
    const undone = back.read.items[backAt.get(to) ?? -1];
    // A thing with other words of its own is not the one the worker read.
    if (then && item && undone && item.name === then.name && item.kind === then.kind && likeness(undone) === likeness(then)) kept.set(readAt.get(to)!, before);
  });
  return { pressed: row, kept };
}
