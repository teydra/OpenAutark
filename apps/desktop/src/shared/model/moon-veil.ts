// Moonwalk: a value the hands typed as a secret never comes back as text – neither as it is nor the way an address, a form,
// a script or a page's source carries it. Both sides keep a veil: the tab's side for what it reads, the runtime's side for
// what the loop shows and logs.
// Owns: the spellings of such a value and their removal. Never: stores a value anywhere but in memory, or learns the
// page's own hidden fields – that is HiddenFields (shared/secrets/hidden-fields.ts), which runs over the same text.

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** The bytes of a text in UTF-8, read from its address form: shared code has neither Buffer nor TextEncoder. */
function bytes(address: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < address.length; i += 1) {
    if (address[i] === '%') { out.push(Number.parseInt(address.slice(i + 1, i + 3), 16)); i += 2; } else out.push(address.charCodeAt(i));
  }
  return out;
}

function base64(from: number[]): string {
  let out = '';
  for (let i = 0; i < from.length; i += 3) {
    const [a = 0, b, c] = [from[i], from[i + 1], from[i + 2]];
    out += LETTERS[a >> 2]! + LETTERS[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    if (b !== undefined) out += LETTERS[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    if (c !== undefined) out += LETTERS[c & 63]!;
  }
  return out;
}

/** Every way a page may show this value again. */
export function spellings(raw: string): string[] {
  const value = raw.toWellFormed();
  const enc = encodeURIComponent(value);
  const form = enc.replace(/[!'()~]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`).replaceAll('%20', '+');
  const low = (text: string): string => text.replace(/%[\dA-F]{2}/g, (code) => code.toLowerCase());
  const html = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const plain = base64(bytes(enc));
  return [
    value, value.replace(/\s+/g, ' ').trim(), enc, enc.replaceAll('%20', '+'), encodeURI(value), form, low(enc), low(form), JSON.stringify(value).slice(1, -1),
    ...['&#39;', '&#x27;', '&apos;'].map((quote) => html.replace(/'/g, quote)), value.replace(/&/g, '&amp;'), plain, plain.replaceAll('+', '-').replaceAll('/', '_'),
  ];
}

export class MoonVeil {
  /** The spellings, longest first, so that no rest of a longer one stays behind. Up to 3 characters would hide ordinary words. */
  private hidden: string[] = [];
  private readonly shown: readonly ((text: string) => string)[];

  /** `shown`: how words are changed on their way to the model, so that a value is known after it too. */
  constructor(shown: readonly ((text: string) => string)[] = []) { this.shown = shown; }

  conceal(value: string): void {
    const all = spellings(value);
    this.hidden = [...new Set([...this.hidden, ...all, ...this.shown.flatMap((way) => all.map(way))])].filter((text) => text.length > 3).sort((a, b) => b.length - a.length);
  }

  safe(text: string | null | undefined): string {
    let out = String(text ?? '');
    for (const word of this.hidden) out = out.split(word).join('(hidden)');
    return out;
  }
}
