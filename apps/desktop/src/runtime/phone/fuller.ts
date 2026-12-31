// phone.ui_tree with `full`: the rough colour of each line, from one picture of the screen that the agent does not get.
// Owns: taking that picture only where it lights nothing, and the colour of a rectangle in it. Never: touches, or shows the picture.

import { decodePng, type RawImage } from '../computer/png.ts';
import { cellsOfJpeg } from '../media/jpeg-cells.ts';
import type { ToolContext } from '../tools/types.ts';
import { darkTarget } from './dark.ts';
import type { PhoneDriver, PhoneShot, PhoneStepOptions } from './driver.ts';
import type { FullList } from './uiautomator.ts';

/** How many pixels of a rectangle are looked at, along each side. */
const SAMPLES = 24;

/** `awake`: the screen the person holds is on. A second screen has a picture of its own either way. */
export async function fullList(phones: Parameters<typeof darkTarget>[0] & Pick<PhoneDriver, 'screenshot'> & { onSecond?(serial?: string, step?: PhoneStepOptions): Promise<boolean> }, ctx: ToolContext, serial: string | undefined, step: PhoneStepOptions, awake: boolean): Promise<FullList> {
  const second = await phones.onSecond?.(serial, step).catch(() => false);
  if (!second && (!awake || await darkTarget(phones, serial, ctx, true))) return {};
  const shot = await phones.screenshot(serial, step).catch(() => undefined);
  return shot ? { colour: colours(shot) } : {};
}

/** The commonest colour inside a rectangle of screen pixels, as #rgb; nothing where the picture cannot be read or is black. */
export function colours(shot: Pick<PhoneShot, 'data' | 'scale' | 'off'>): FullList['colour'] {
  if (shot.off) return undefined;
  const png = decodePng(shot.data);
  const image = png ?? cellsOfJpeg(shot.data);
  if (!image) return undefined;
  const per = shot.scale * (png ? 1 : 8); // screen pixels to one pixel of `image`
  return ([left, top, right, bottom]) => commonest(image, left / per, top / per, right / per, bottom / per);
}

function commonest({ width, height, channels, pixels }: RawImage, left: number, top: number, right: number, bottom: number): string | undefined {
  if (right <= 0 || bottom <= 0 || left >= width || top >= height) return undefined;
  const x0 = Math.max(0, Math.floor(left)), x1 = Math.min(width, Math.max(x0 + 1, Math.ceil(right)));
  const y0 = Math.max(0, Math.floor(top)), y1 = Math.min(height, Math.max(y0 + 1, Math.ceil(bottom)));
  const groups = new Map<number, [number, number, number, number]>(); // alike colours: red, green, blue, how many
  let best: [number, number, number, number] = [0, 0, 0, 0];
  for (let y = y0; y < y1; y += Math.max(1, Math.floor((y1 - y0) / SAMPLES))) {
    for (let x = x0; x < x1; x += Math.max(1, Math.floor((x1 - x0) / SAMPLES))) {
      const i = (y * width + x) * channels;
      const r = pixels[i]!, g = pixels[i + (channels > 2 ? 1 : 0)]!, b = pixels[i + (channels > 2 ? 2 : 0)]!;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const group = groups.get(key) ?? [0, 0, 0, 0];
      groups.set(key, group);
      group[0] += r; group[1] += g; group[2] += b; group[3] += 1;
      if (group[3] > best[3]) best = group;
    }
  }
  return best[3] ? `#${[0, 1, 2].map((c) => Math.round(best[c]! / best[3] / 17).toString(16)).join('')}` : undefined;
}
