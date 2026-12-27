// The sums behind a presentation's colours (24.12.2026). Office says "the second accent, 40 % lighter, half as strong"; the page
// needs "#rrggbb". Tint and shade are reckoned on light (linear), lightness and strength on HSL, as PowerPoint does it: black
// with a tint of 75 % is #898989 there and here.
// Owns: colour arithmetic. Never: knows a theme, or a file format.

/** Red, green, blue from 0 to 1. */
export type Rgb = [number, number, number];

const within = (value: number): number => (value > 0 ? (value < 1 ? value : 1) : 0);
const byte = (value: number): string => Math.round(within(value) * 255).toString(16).padStart(2, '0');

export const hexOf = ([r, g, b]: Rgb): string => `#${byte(r)}${byte(g)}${byte(b)}`;

/** A colour as a file writes it, with or without "#"; undefined when it is none. */
export function rgbOf(value: string | undefined): Rgb | undefined {
  const hex = /^#?([0-9a-f]{6})$/i.exec(value?.trim() ?? '')?.[1];
  return hex ? [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as Rgb : undefined;
}

/** The same as "#rrggbb", the only form that reaches a style. */
export function colorOf(value: string | undefined): string | undefined {
  const rgb = rgbOf(value);
  return rgb && hexOf(rgb);
}

const toLight = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
export const fromLight = (value: number): number => (value <= 0.0031308 ? value * 12.92 : 1.055 * within(value) ** (1 / 2.4) - 0.055);

/** Hue, saturation, lightness, each from 0 to 1. */
function toHsl([r, g, b]: Rgb): Rgb {
  const most = Math.max(r, g, b);
  const least = Math.min(r, g, b);
  const light = (most + least) / 2;
  const span = most - least;
  if (!span) return [0, 0, light];
  const hue = most === r ? (g - b) / span + (g < b ? 6 : 0) : most === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return [hue / 6, span / (light > 0.5 ? 2 - most - least : most + least), light];
}

export function fromHsl([hue, strength, lightness]: Rgb): Rgb {
  const s = within(strength);
  const l = within(lightness);
  if (!s) return [l, l, l];
  const high = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const low = 2 * l - high;
  const part = (shift: number): number => {
    const at = (((hue + shift) % 1) + 1) % 1;
    return at < 1 / 6 ? low + (high - low) * 6 * at : at < 1 / 2 ? high : at < 2 / 3 ? low + (high - low) * (2 / 3 - at) * 6 : low;
  };
  return [part(1 / 3), part(0), part(-1 / 3)];
}

/** One of Office's changes to a colour; `value` as a share (0.75). Undefined: a change that is not one of colour. */
export function changed(rgb: Rgb, how: string, value: number): Rgb | undefined {
  const [h, s, l] = toHsl(rgb);
  switch (how) {
    case 'tint': return rgb.map((one) => fromLight(toLight(one) * value + 1 - value)) as Rgb;
    case 'shade': return rgb.map((one) => fromLight(toLight(one) * value)) as Rgb;
    case 'lumMod': return fromHsl([h, s, l * value]);
    case 'lumOff': return fromHsl([h, s, l + value]);
    case 'lum': return fromHsl([h, s, value]);
    case 'satMod': return fromHsl([h, s * value, l]);
    case 'satOff': return fromHsl([h, s + value, l]);
    case 'sat': return fromHsl([h, value, l]);
    case 'hueMod': return fromHsl([h * value, s, l]);
    case 'inv': return rgb.map((one) => 1 - one) as Rgb;
    case 'gray': return rgb.map(() => 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) as Rgb;
    case 'comp': return fromHsl([h + 0.5, s, l]);
    default: return undefined;
  }
}

/** `over` with `share` of it, on `under`. */
export const mixed = (over: Rgb, under: Rgb, share: number): Rgb => over.map((one, at) => one * share + under[at]! * (1 - share)) as Rgb;

/** Office's named colours that turn up; the others are read as grey. */
export const NAMED: Record<string, string> = {
  black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', blue: '0000ff', yellow: 'ffff00', cyan: '00ffff', aqua: '00ffff', magenta: 'ff00ff', fuchsia: 'ff00ff',
  gray: '808080', grey: '808080', dkGray: 'a9a9a9', ltGray: 'd3d3d3', silver: 'c0c0c0', dimGray: '696969', gainsboro: 'dcdcdc', whiteSmoke: 'f5f5f5', orange: 'ffa500', dkOrange: 'ff8c00',
  orangeRed: 'ff4500', purple: '800080', violet: 'ee82ee', indigo: '4b0082', pink: 'ffc0cb', brown: 'a52a2a', maroon: '800000', navy: '000080', teal: '008080', olive: '808000', lime: '00ff00',
  gold: 'ffd700', beige: 'f5f5dc', ivory: 'fffff0', khaki: 'f0e68c', tan: 'd2b48c', crimson: 'dc143c', coral: 'ff7f50', salmon: 'fa8072', tomato: 'ff6347', turquoise: '40e0d0', skyBlue: '87ceeb',
  dkRed: '8b0000', dkGreen: '006400', dkBlue: '00008b', ltBlue: 'add8e6', ltGreen: '90ee90', ltYellow: 'ffffe0', steelBlue: '4682b4', royalBlue: '4169e1', forestGreen: '228b22', slateGray: '708090',
};
