// Moonwalk on a tab: a picture of what is seen, a drawing as the mouse does it, and everything with its place. The places the
// model names are the pixels of that picture: the page's own pixels, made smaller when it is wider than PICTURE_WIDTH.
// Owns: that one unit and what is outside the screen. Never: reads the words of a drawing (the job's side does, tools/draw.ts).

import type { ExpectedTarget } from './commit-target.ts';
import { PICTURE_WIDTH, type MoonPicture, type MoonStroke } from './moon-call.ts';
import { Refused } from './moon-pointer.ts';
import type { MoonPointer } from './moon-pointer.ts';
import type { MoonTab } from './moon-tab.ts';

const PICTURE_MS = 5000;

/** The strokes on a screen of this size: a hair over the edge is the edge, further out is told. */
export function fit(strokes: MoonStroke[], width: number, height: number): MoonStroke[] | string {
  const over = width / 50;
  const outside = strokes.flatMap((stroke) => stroke.points).find(({ x, y }) => x < -over || y < -over || x > width + over || y > height + over);
  if (outside) return `${outside.x},${outside.y} is outside the screen, which is ${width} x ${height}`;
  const hold = (value: number, size: number): number => Math.min(Math.max(value, 0), size - 1);
  return strokes.map((stroke) => ({ ...stroke, points: stroke.points.map(({ x, y }) => ({ x: hold(x, width), y: hold(y, height) })) }));
}

/** What is seen of the page: its size, how far it is scrolled, and the picture's pixels for one of its own. */
export async function frame(tab: MoonTab): Promise<{ w: number; h: number; x: number; y: number; dpr: number; k: number }> {
  const seen = await tab.evaluate<{ w: number; h: number; x: number; y: number; dpr: number }>('({w: innerWidth, h: innerHeight, x: scrollX, y: scrollY, dpr: devicePixelRatio})');
  return { ...seen, k: Math.min(1, PICTURE_WIDTH / seen.w) };
}

/** The element at a place of the picture, as a script. */
export async function under(tab: MoonTab, at: { x: number; y: number }): Promise<string> {
  const { k } = await frame(tab);
  return `__moon.under(${at.x / k}, ${at.y / k})`;
}

/** Where the link at a place of the picture leads. */
export const linkAt = async (tab: MoonTab, at: { x: number; y: number }): Promise<string | undefined> =>
  await tab.evaluate<string | null>(`${await under(tab, at)}?.closest('a[href],area[href]')?.href ?? null`) ?? undefined;

export async function picture(tab: MoonTab): Promise<MoonPicture | string> {
  const { w, h, x, y, dpr, k } = await frame(tab);
  const shot = tab.seat.send('Page.captureScreenshot', { format: 'jpeg', quality: 70, clip: { x, y, width: w, height: h, scale: k / dpr } }).catch(() => null);
  const got = await Promise.race([shot, tab.clock.sleep(PICTURE_MS).then(() => null)]); // a tab nobody paints gives none
  if (!got?.data) return 'the tab gave no picture';
  return { data: got.data, mime: 'image/jpeg', width: Math.round(w * k), height: Math.round(h * k) };
}

/** The fingers one after another, since there is one mouse, each at its time or as soon as the one before is up. `agree`: what a person agreed to still stands there. */
export async function touch(tab: MoonTab, pointer: MoonPointer, strokes: MoonStroke[], agree: (element: string, expect: ExpectedTarget) => Promise<void>): Promise<string | null> {
  const { w, h, k } = await frame(tab);
  const fitted = fit(strokes, Math.round(w * k), Math.round(h * k));
  if (typeof fitted === 'string') return fitted;
  const start = tab.clock.now();
  for (const { t, d, points, expect } of [...fitted].sort((a, b) => a.t - b.t)) {
    const wait = start + t - tab.clock.now();
    if (wait > 0) await tab.clock.sleep(wait);
    if (!tab.current) throw new Refused('the tab changed while it drew: look again');
    if (expect && points[0]) await agree(await under(tab, points[0]), expect);
    await pointer.draw(points.map((point) => ({ x: point.x / k, y: point.y / k })), d);
  }
  return null;
}

/** Everything with its place, and what carries no words with its colour. */
export async function full(tab: MoonTab): Promise<string[]> {
  const read = await tab.call<{ i: number; what: string; box: string }[]>('full');
  const things = new Map([...tab.looks.all()].map((thing) => [thing.i, thing]));
  return read.flatMap(({ i, what, box }) => {
    const thing = things.get(i);
    const name = thing ? `[${thing.n} ${thing.what}]` : what;
    return name ? [`${name} ${box}`] : [];
  });
}
