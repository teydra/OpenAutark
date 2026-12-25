// A slide's colours and lengths as the page wants them (24.12.2026). The numbers come out of a stranger's file, so everything that
// reaches a style goes through here: a colour is "#rrggbb" or nothing, a length a finite number.
// Owns: paints, gradients, the cut of a picture and the way text lies, as values for a style. Never: the DOM.

import type { Crop, Fill, Paint, TextBody } from './model.ts';

export const px = (value: number): string => `${Number.isFinite(value) ? Math.round(value * 100) / 100 : 0}px`;

export const colorCss = ({ color, alpha }: Paint): string => {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return 'transparent';
  return alpha >= 1 ? color : `${color}${Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, '0')}`;
};

const percent = (share: number): string => `${Math.round(Math.max(0, Math.min(1, share)) * 1_000) / 10}%`;

/** A colour or a gradient as a background; undefined for a picture, which is drawn, and for none. */
export function backgroundOf(fill: Fill | null | undefined): string | undefined {
  if (!fill || fill.kind === 'picture') return undefined;
  if (fill.kind === 'color') return colorCss(fill);
  const stops = fill.stops.map((stop) => `${colorCss(stop)} ${percent(stop.at)}`).join(', ');
  if (fill.stops.length < 2) return fill.stops[0] && colorCss(fill.stops[0]);
  return fill.round ? `radial-gradient(ellipse farthest-corner, ${stops})` : `linear-gradient(${Math.round(fill.angle + 90)}deg, ${stops})`;
}

/** Where a gradient begins and ends in a box, so that its first and last colour just reach the corners. */
export function gradientEnds(w: number, h: number, angle: number): { x1: number; y1: number; x2: number; y2: number } {
  const [across, down] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  const half = (Math.abs(w * across) + Math.abs(h * down)) / 2;
  return { x1: w / 2 - across * half, y1: h / 2 - down * half, x2: w / 2 + across * half, y2: h / 2 + down * half };
}

/** The whole picture's place around the box that shows a part of it, in shares of the box. */
export function pictureStyle(crop: Crop): Record<string, string> {
  const [wide, high] = [1 - crop.left - crop.right, 1 - crop.top - crop.bottom];
  if (!(wide > 0.001) || !(high > 0.001)) return { left: '0', top: '0', width: '100%', height: '100%' };
  const share = (value: number): string => `${Math.round(value * 100_000) / 1_000}%`;
  return { left: share(-crop.left / wide), top: share(-crop.top / high), width: share(1 / wide), height: share(1 / high) };
}

/** Where the text lies in a shape. Words that read downwards or upwards lie in a box on its side, and so do its edges. */
export function textPlace(text: TextBody, w: number, h: number): { box: Record<string, string>; high: number } {
  const [left, top, right, bottom] = text.pad;
  const pad = text.turn === 90 ? [right, bottom, left, top] : text.turn === 270 ? [left, top, right, bottom] : [top, right, bottom, left];
  const [wide, high] = text.turn ? [h, w] : [w, h];
  // Edges larger than a small shape would leave no room at all.
  const fit = (a: number, b: number, room: number): [number, number] => { const sum = a + b; return sum > room * 0.9 && sum > 0 && a >= 0 && b >= 0 ? [(a / sum) * room * 0.5, (b / sum) * room * 0.5] : [a, b]; };
  const [first, last] = fit(pad[0]!, pad[2]!, high);
  const [end, start] = fit(pad[1]!, pad[3]!, wide);
  return {
    high: Math.max(0, high - first - last),
    box: {
      left: px((w - wide) / 2 + start), top: px((h - high) / 2 + first), width: px(Math.max(1, wide - start - end)), height: px(Math.max(0, high - first - last)),
      ...(text.turn ? { transform: `rotate(${text.turn}deg)`, transformOrigin: `${px(wide / 2 - start)} ${px(high / 2 - first)}` } : {}),
    },
  };
}

/** How much smaller text has to be to fit, from how high it is now; the lines break anew after each step, so it is asked again. */
export const nextFit = (now: number, high: number, room: number, least: number): number =>
  (high <= room + 1 || now <= least || room <= 0 ? now : Math.max(least, now * Math.max(0.8, Math.min(0.97, Math.sqrt(room / high)))));
