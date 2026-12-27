// The digits of a typed or pasted number, whatever script they are written in. The number pad of a phone set to Arabic, Persian,
// Hindi or Bengali writes its own ones, and a copied number can bring invisible direction marks along; the proof and My ID know
// only 0 to 9 (shared/person/proof.ts).
// Owns: this one reading. Never: which digits are a number, or how it is grouped (settings/connect-text.ts).

const isDigit = (code: number): boolean => code >= 0 && /^\p{Nd}$/u.test(String.fromCodePoint(code));

/** The same text with every digit as 0 to 9. In Unicode the digits of a script stand together in tens, each ten from its zero. */
export function plainDigits(text: string): string {
  return text.replace(/\p{Cf}/gu, '').replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0)!;
    let first = code;
    while (isDigit(first - 1)) first--;
    return String((code - first) % 10);
  });
}
