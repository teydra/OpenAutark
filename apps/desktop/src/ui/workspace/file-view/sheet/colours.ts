// The colours of a table out of a file (24.12.2026). A file names one as RRGGBB, as a place in an old list of 64, or as a colour
// of its theme made lighter or darker; all become #rrggbb here, and nothing else ever reaches a style. The file was made for
// white paper: on a dark page its black words would vanish and its white cells would glare, so a colour is fitted to the ground
// it lands on - its hue stays, its lightness moves until it can be read.
// Owns: those three ways to a colour, and the fitting (words on a fill, words and lines on the page). Never: a CSS rule, or a
// file's XML.

/** "FF1F4E79", "1F4E79" or "#1f4e79" as #1f4e79; undefined for anything else. */
export function colour(text: string | undefined): string | undefined {
  const hex = /^#?(?:[0-9a-f]{2})?([0-9a-f]{6})$/i.exec(text?.trim() ?? '')?.[1];
  return hex ? `#${hex.toLowerCase()}` : undefined;
}

// the list files of the nineties chose from; 0 to 7 stand in it twice
const OLD = ('000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 800000 008000 000080 808000 800080 008080 c0c0c0 808080 9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff '
  + '000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff 00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 '
  + '003366 339966 003300 333300 993300 993366 333399 333333').split(' ');

/** A colour by its place in the old list; undefined for 64 and 65, the page's own two. */
export function oldColour(place: number, own?: (string | undefined)[]): string | undefined {
  if (own?.[place]) return own[place];
  const hex = OLD[place < 8 ? place : place - 8];
  return place >= 0 && place < 64 && hex ? `#${hex}` : undefined;
}

const NAMED: Record<string, string> = {
  black: '#000000', blue: '#0000ff', cyan: '#00ffff', green: '#00ff00', magenta: '#ff00ff', red: '#ff0000', white: '#ffffff', yellow: '#ffff00',
};
/** The colour a number format asks for: a name, or one of 56 numbers. */
export const formatColour = (ink: string | number | undefined): string | undefined => (typeof ink === 'number' ? oldColour(ink + 7) : ink ? NAMED[ink] : undefined);

type Three = [number, number, number];
const rgb = (hex: string): Three => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Three;
const hexOf = (three: Three): string => `#${three.map((part) => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, '0')).join('')}`;

function hslOf(hex: string): Three {
  const [r, g, b] = rgb(hex).map((part) => part / 255) as Three;
  const most = Math.max(r, g, b);
  const least = Math.min(r, g, b);
  const light = (most + least) / 2;
  const span = most - least;
  if (!span) return [0, 0, light];
  const hue = most === r ? ((g - b) / span + 6) % 6 : most === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return [hue / 6, span / (1 - Math.abs(2 * light - 1)), light];
}

function fromHsl([hue, strength, light]: Three): string {
  const span = strength * Math.min(light, 1 - light);
  const part = (n: number) => {
    const k = (n + hue * 12) % 12;
    return 255 * (light - span * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return hexOf([part(0), part(8), part(4)]);
}

/** A theme's colour made lighter (up to 1) or darker (down to -1), the way Excel's palette of ten rows is made. */
export function tinted(hex: string, tint: number): string {
  if (!tint || !Number.isFinite(tint)) return hex;
  const [hue, strength, light] = hslOf(hex);
  const by = Math.min(1, Math.max(-1, tint));
  return fromHsl([hue, strength, by < 0 ? light * (1 + by) : light * (1 - by) + by]);
}

/** How bright a colour is for the eye, 0 to 1. */
function brightness(hex: string): number {
  const [r, g, b] = rgb(hex).map((part) => { const s = part / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }) as Three;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 1 (the same) to 21 (black on white). */
export function contrast(one: string, other: string): number {
  const [low, high] = [brightness(one), brightness(other)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

/** `ink` on `ground`, moved towards black or white only as far as it takes to be read. */
export function readable(ink: string, ground: string, least = 4.5): string {
  if (contrast(ink, ground) >= least) return ink;
  const [hue, strength, light] = hslOf(ink);
  const up = brightness(ground) < 0.18;
  for (let step = 1; step <= 20; step++) {
    const moved = fromHsl([hue, strength, up ? light + ((1 - light) * step) / 20 : light * (1 - step / 20)]);
    if (contrast(moved, ground) >= least) return moved;
  }
  return up ? '#ffffff' : '#000000';
}

/** What the page draws on: its ground, its words, and whether it is dark. */
export interface Paper { dark: boolean; ground: string; text: string }

/** A cell's fill on this page: white is the paper itself, and a dark page dims the pale fills a table is striped with. */
export function fillOn(fill: string | undefined, paper: Paper): string | undefined {
  if (!fill || fill === '#ffffff') return undefined;
  if (!paper.dark) return fill;
  const [hue, strength, light] = hslOf(fill);
  // pale becomes a dark shade of the same hue; what is strong or dark already stays as the file has it
  return light > 0.6 ? fromHsl([hue, strength * 0.6, 0.2 + (1 - light) * 0.6]) : fill;
}

/** The words of a cell: undefined for the page's own colour. */
export function inkOn(ink: string | undefined, fill: string | undefined, paper: Paper): string | undefined {
  if (fill) return readable(ink ?? (paper.dark ? paper.text : '#000000'), fill);
  if (!ink || ink === '#000000') return undefined;
  return readable(ink, paper.ground);
}

/** A line's colour: undefined for the page's own words, which is what black means. */
export const lineOn = (line: string | undefined, paper: Paper): string | undefined => (!line || line === '#000000' ? undefined : readable(line, paper.ground, 1.5));
