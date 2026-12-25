// What the letters of a presentation are drawn with (24.12.2026): the named font where the device has it, else one of its kind.
// Nothing is fetched. Symbol fonts (Wingdings and its like) put a tick where an "ü" stands; a phone has none of them, so their
// usual signs become the same signs of ordinary text.
// Owns: font lists for the page and the signs of symbol fonts. Never: loads a font.

const SERIF = /^(times|georgia|garamond|cambria|caladea|book|palatino|baskerville|didot|bodoni|constantia|century(?! gothic)|rockwell|merriweather|playfair|lora|minion|perpetua|sitka|eb garamond)|serif|slab|roman/i;
const MONO = /courier|consolas|mono|menlo|monaco|lucida console|source code/i;
/** Free fonts with the same widths, on Linux and some phones. */
const TWINS: Record<string, string> = {
  calibri: 'Carlito', cambria: 'Caladea', arial: '"Liberation Sans", Arimo', helvetica: 'Arial, "Liberation Sans"',
  'times new roman': '"Liberation Serif", Tinos', 'courier new': '"Liberation Mono", Cousine',
};

const generic = (name: string): string => (MONO.test(name) ? 'monospace' : /sans/i.test(name) || !SERIF.test(name) ? 'sans-serif' : 'serif');

/** A finished font-family list for a name out of a file; the name itself only when it is plainly one. */
export function fontList(name: string | undefined): string {
  const plain = (name ?? '').trim();
  if (!plain || !/^[\p{L}\p{N}][\p{L}\p{N} ._&-]{0,60}$/u.test(plain)) return 'sans-serif';
  const twin = TWINS[plain.toLowerCase()];
  return `"${plain}", ${twin ? `${twin}, ` : ''}${generic(plain)}`;
}

const signs = (list: string): Map<number, string> => new Map(list.split(' ').map((one) => [parseInt(one.slice(0, 2), 16), one.slice(2)]));
/** Code in the font, then the sign; the ones used as bullets and in running text. */
const SIGNS: [RegExp, Map<number, string>][] = [
  [/^wingdings 2$/i, signs('4F✗ 50✓ 51☒ 52☑ 95• 96● 97● 98● 99○ A1◻ A2■ A3□ A4▣ AE◆ B0◊ F5✦')],
  [/^wingdings 3$/i, signs('21→ 22↑ 23↓ 70▲ 71▼ 72△ 73▽ 74◀ 75▶ 76◁ 77▷ 7C◀ 7D▶ 82▶ 83◀ 84► 85► 86▸ C7◀ C8▶')],
  [/^wingdings$/i, signs('21✏ 22✂ 28☎ 2A✉ 36⌛ 41✌ 43👍 44👎 45☜ 46☞ 4A☺ 4B😐 4C☹ 4E☠ 51✈ 52☼ 54❄ 6C● 6D❍ 6E■ 6F□ 70❐ 71❑ 72❒ 73⬧ 74⧫ 75◆ 76❖ 77⬥ 9E· 9F• A1○ A4◉ A7▪ A8◻ AA✦ AB★ AC✶ B2✧ B5✪ B6✰ D7⌫ D8➢ DC➲ DF← E0→ E1↑ E2↓ E8➔ E9↑ EF⇦ F0⇨ F1⇧ F2⇩ FB✗ FC✓ FD☒ FE☑')],
  [/^webdings$/i, signs('34▶ 33◀ 35▲ 36▼ 61✓ 63□ 67■ 6E● 72✗ 73❓ 69ℹ')],
  [/^symbol$/i, signs('2D− A3≤ A5∞ A7♣ A8♦ A9♥ AA♠ AC← AD↑ AE→ AF↓ B0° B1± B3≥ B4× B7• B9≠ BB≈ D0∠ D7⋅ DE⇒ E0◊')],
];

export const isSymbolFont = (name: string | undefined): boolean => !!name && SIGNS.some(([font]) => font.test(name));

/** The words as ordinary signs; a letter without a known sign stays, or becomes `else_`. */
export function plainSigns(text: string, font: string | undefined, unknown?: string): string {
  const map = font ? SIGNS.find(([name]) => name.test(font))?.[1] : undefined;
  if (!map) return /[\uf000-\uf0ff]/.test(text) ? text.replace(/[\uf000-\uf0ff]/g, unknown ?? '•') : text;
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0)!;
    const place = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code;
    out += map.get(place) ?? (char.trim() ? unknown ?? (code >= 0xf000 && code <= 0xf0ff ? '•' : char) : char);
  }
  return out;
}
