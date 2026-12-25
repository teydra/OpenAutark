// Letters of the symbol fonts (Symbol, Wingdings, Webdings) as real characters. Those fonts draw a tick where the file says "ü", and
// a phone does not have them: without this a ticked list reads "ü ü o". Word also stores them at U+F000 + the same code.
// Owns: these tables. Never: a font, or what a letter means in a sentence.

/** Symbol, code 0x20 onwards; a space stands for "no letter here". */
const SYMBOL = [
  ' !∀#∃%&∋()∗+,−./0123456789:;<=>?', '≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_', '‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼ ', '                                ',
  '€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…⏐⎯↵', 'ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓', '◊〈®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪ 〉∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭ ',
].join('');

/** From code `at` onwards, one character each (some take two units, so they are split by code point). */
const run = (at: number, letters: string): [number, string][] => [...letters].map((letter, index) => [at + index, letter]);

const WINGDINGS = new Map<number, string>([
  ...run(0x21, '✏✂✁👓🔔📖🕯☎✆✉📨📪📫📬📭📁📂📄📄📄🗄⌛⌨🖱🖲💻💾💾💾✇✍✍✌👌👍👎☜☞☝☟✋☺😐☹💣☠⚑⚐✈☼💧❄✝✞✝✠✡☪☯ॐ☸♈♉♊♋♌♍♎♏♐♑♒♓&&●❍■□❐❑❒⬧⧫◆❖⬥⌧⍓⌘❀✿“”'),
  ...run(0x80, '⓪①②③④⑤⑥⑦⑧⑨⑩⓿❶❷❸❹❺❻❼❽❾❿'), ...run(0x9e, '·•▪○○○◉◎○▪◻✦✦★✶✴✹✵✢⌖✧⌑◆✪✰🕐🕑🕒🕓🕔🕕🕖🕗🕘🕙🕚🕛'),
  ...run(0xd5, '⌫⌦➢➢➢➢➢➲➲➲←→↑↓↖↗↙↘←➔↑↓↖↗↙↘⇦⇨⇧⇩⬄⇳⬀⬁⬃⬂▫▫✗✓☒☑'),
]);
const WINGDINGS_2 = new Map<number, string>([...run(0x4f, '✗✓☒☑☒☒☒'), ...run(0x95, '··●●○○◉◉'), ...run(0x9e, '■■□□☐☐☐')]);
const WINGDINGS_3 = new Map<number, string>([...run(0x66, '←→↑↓↖↗↙↘'), ...run(0x70, '▲▼△▽◀▶◁▷◣◢◤◥'), ...run(0x7c, '◀▶▲▼')]);
const WEBDINGS = new Map<number, string>([...run(0x31, '⏷⏶⏴⏵'), [0x61, '✓'], [0x63, '□'], [0x67, '■'], [0x6e, '●'], [0x72, '✕'], [0x9f, '☎'], [0xc5, '☎'], [0xc8, '📱'], [0xfc, '🌍']]);

/** The character that symbol font draws for `code`. Null: the font is one of these, but what it draws there is not known here.
 *  Undefined: an ordinary font, or a letter no symbol font has. */
export function signIn(font: string | undefined, code: number): string | null | undefined {
  const name = font?.trim().toLowerCase();
  const low = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code;
  if (low === 0x20) return name && /^(?:symbol|wingdings|webdings)/.test(name) ? ' ' : undefined;
  if (low > 0xff) return undefined;
  switch (name) {
    case 'symbol': case 'symbolmt': { const letter = SYMBOL[low - 0x20]; return letter && letter !== ' ' ? letter : null; }
    case 'wingdings': return WINGDINGS.get(low) ?? null;
    case 'wingdings 2': return WINGDINGS_2.get(low) ?? null;
    case 'wingdings 3': return WINGDINGS_3.get(low) ?? null;
    case 'webdings': return WEBDINGS.get(low) ?? null;
    default: return undefined;
  }
}

/** The same where an unknown sign may read as a small dot. */
export function fromSymbolFont(font: string | undefined, code: number): string | undefined {
  const sign = signIn(font, code);
  return sign === null ? '•' : sign;
}

/** Text set in `font`, readable without that font. A private letter (U+F0xx) in an ordinary font reads as in Symbol: that is where bullets come from. */
export function plainLetters(text: string, font: string | undefined): string {
  const special = font !== undefined && /^\s*(?:symbol|wingdings|webdings)/i.test(font);
  if (!special && !/[\uf000-\uf0ff]/.test(text)) return text;
  let out = '';
  for (const letter of text) {
    const code = letter.codePointAt(0) ?? 0;
    if (code < 0x20) out += letter;
    else if (special) out += fromSymbolFont(font, code) ?? letter;
    else out += code >= 0xf000 && code <= 0xf0ff ? fromSymbolFont('Symbol', code) ?? letter : letter;
  }
  return out;
}
