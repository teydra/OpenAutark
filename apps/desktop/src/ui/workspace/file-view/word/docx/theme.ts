// The theme of an Office document: two fonts and twelve colours that styles name ("accent 1, a little darker") instead of writing
// them out.
// Owns: theme1.xml and turning such a name into a font or '#rrggbb'. Never: decides where a colour goes.

import { hexColour } from '../model.ts';
import { at, elems, first, kid, type Elem } from './xml-tree.ts';

export interface Theme {
  /** `raw` as written, or the theme's colour when the file only names one; undefined for "auto". */
  colour(raw: string | undefined, name?: string, tint?: string, shade?: string): string | undefined;
  font(name: string | undefined): string | undefined;
  /** A drawing's colour element (a:srgbClr, a:schemeClr, a:sysClr) inside `of`. */
  drawn(of: Elem | undefined): string | undefined;
}

const ALIAS: Record<string, string> = {
  dark1: 'dk1', light1: 'lt1', dark2: 'dk2', light2: 'lt2', text1: 'dk1', background1: 'lt1', text2: 'dk2', background2: 'lt2', hyperlink: 'hlink', followedHyperlink: 'folHlink',
  tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2',
};
const USUAL: Record<string, string> = { dk1: '#000000', lt1: '#ffffff', hlink: '#0563c1' };

const parts = (colour: string): number[] => [1, 3, 5].map((index) => parseInt(colour.slice(index, index + 2), 16));
const joined = (rgb: number[]): string => `#${rgb.map((part) => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, '0')).join('')}`;
const toWhite = (colour: string, keep: number): string => joined(parts(colour).map((part) => part * keep + 255 * (1 - keep)));
const toBlack = (colour: string, keep: number): string => joined(parts(colour).map((part) => part * keep));
/** 'BF' → 0.75. */
const share = (hex: string | undefined): number | undefined => (hex && /^[0-9a-f]{1,2}$/i.test(hex) ? parseInt(hex, 16) / 255 : undefined);

export function readTheme(root: Elem): Theme {
  const colours = new Map<string, string>(Object.entries(USUAL));
  for (const one of elems(first(root, 'a:clrScheme'))) {
    const inner = elems(one).next().value;
    const colour = hexColour(at(inner ?? undefined, 'lastClr') ?? at(inner ?? undefined, 'val'));
    if (colour) colours.set(one.name.replace('a:', ''), colour);
  }
  const scheme = first(root, 'a:fontScheme');
  const face = (which: string) => at(kid(kid(scheme, which), 'a:latin'), 'typeface') || undefined;
  const fonts = { major: face('a:majorFont'), minor: face('a:minorFont') };
  const named = (name: string | undefined) => (name ? colours.get(ALIAS[name] ?? name) : undefined);
  return {
    colour(raw, name, tint, shade) {
      const written = hexColour(raw); // Word writes the finished colour beside the name
      if (written) return written;
      let colour = named(name);
      const light = share(tint);
      const dark = share(shade);
      if (colour && light !== undefined) colour = toWhite(colour, light);
      if (colour && dark !== undefined) colour = toBlack(colour, dark);
      return colour;
    },
    font: (name) => (name === undefined ? undefined : name.startsWith('major') ? fonts.major : name.startsWith('minor') ? fonts.minor : undefined),
    drawn(of) {
      for (const one of elems(of)) {
        let colour = one.name === 'a:srgbClr' ? hexColour(at(one, 'val')) : one.name === 'a:sysClr' ? hexColour(at(one, 'lastClr')) : one.name === 'a:schemeClr' ? named(at(one, 'val')) : undefined;
        if (!colour) continue;
        const amount = (name: string) => { const raw = Number(at(kid(one, name), 'val') ?? NaN); return raw >= 0 && raw <= 200_000 ? raw / 100_000 : undefined; };
        const keep = amount('a:lumMod');
        const add = amount('a:lumOff');
        if (keep !== undefined) colour = add ? toWhite(colour, Math.min(1, keep)) : toBlack(colour, Math.min(1, keep));
        const tint = amount('a:tint');
        const shade = amount('a:shade');
        if (tint !== undefined) colour = toWhite(colour, Math.min(1, tint));
        if (shade !== undefined) colour = toBlack(colour, Math.min(1, shade));
        return colour;
      }
      return undefined;
    },
  };
}
