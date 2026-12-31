// Moonwalk on a phone: where things are, in the one unit the model names places in: the pixels of the picture it gets.
// Owns: that unit, the empty area a finger can draw on, and the list of everything with its place. Never: touches.
import type { MoonThing } from '../../shared/model/moon-call.ts';
import { bareArea, type FullList } from './uiautomator.ts';
import type { ScreenRead } from './moon-screen.ts';
import { area, type Box, type MoonNode, type MoonScreen } from './moon-touch.ts';

/** How wide the app's picture of a phone is at most (UseService.java SHOT_WIDTH), and the longer side of a PC window's. */
const PHONE_WIDTH = 720;
export const PC_PICTURE = 1280;
/** So much of the screen an empty area takes to be worth naming, and so much of it small buttons may cover. */
const FREE = 0.2;
const COVERED = 0.1;
const PLACES = 80;

/** Picture pixels for one of the screen: a phone's picture is bounded by its width, a PC window's by its longer side. */
export const unit = (screen: MoonScreen, pc?: boolean): number => Math.min(1, pc ? PC_PICTURE / Math.max(screen.width, screen.height) : PHONE_WIDTH / screen.width);

const boxAt = ([l, t, r, b]: Box, k: number): string => `${Math.round(l * k)},${Math.round(t * k)} to ${Math.round(r * k)},${Math.round(b * k)}`;
const named = (node: MoonNode): boolean => Boolean(node.text || node.desc || node.edit);

/** The largest area without words, but for small buttons over it: a canvas, a drawing field, a map. */
export function freeArea(screen: MoonScreen, k: number): string | undefined {
  const words = screen.nodes.flatMap((node) => (named(node) && node.bounds ? [node.bounds] : []));
  const covered = (box: Box): number => words.reduce((sum, inner) => {
    const [x, y] = [(inner[0] + inner[2]) / 2, (inner[1] + inner[3]) / 2];
    return x > box[0] && x < box[2] && y > box[1] && y < box[3] ? sum + area(inner) : sum;
  }, 0);
  const parents = new Set(screen.nodes.map((node) => node.parent)); // what holds other things is the page around them
  const free = screen.nodes.flatMap((node) => (!named(node) && !parents.has(node.index) && node.bounds && area(node.bounds) >= FREE * screen.width * screen.height
    && covered(node.bounds) < COVERED * area(node.bounds) ? [node.bounds] : []));
  const largest = free.sort((a, b) => area(b) - area(a))[0];
  return largest && boxAt(largest, k);
}

/** Every thing with its place, and the pictures and areas that have no name, those with their rough colour. */
export function places(screen: MoonScreen, read: ScreenRead, things: Iterable<MoonThing>, k: number, colour?: FullList['colour']): string[] {
  const at = new Map([...things].map((thing) => [read.rows[thing.i] ?? -1, thing]));
  const parents = new Set(screen.nodes.map((node) => node.parent));
  return screen.nodes.flatMap((node, row) => {
    if (!node.bounds || !area(node.bounds)) return [];
    const thing = at.get(row);
    if (thing) return [`[${thing.n} ${thing.what}] ${boxAt(node.bounds, k)}`];
    const bare = node.edit ? undefined : bareArea(node, parents); // phone.ui_tree's rule
    if (!bare) return [];
    const tint = colour?.(node.bounds);
    return [`${bare} ${boxAt(node.bounds, k)}${tint ? ` ${tint}` : ''}`];
  }).slice(0, PLACES);
}
