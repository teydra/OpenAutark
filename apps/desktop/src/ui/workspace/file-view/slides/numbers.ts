// The signs in front of a numbered list: 3. and c) and iv, as both kinds of presentation want them (24.12.2026).
// Owns: a number as a sign. Never: counts (the readers do).

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
/** A list number as Office's `type` writes it: "arabicPeriod" 3 → "3.", "alphaLcParenBoth" 2 → "(b)". */
export function numberSign(type: string, value: number): string {
  let sign = String(value);
  if (type.startsWith('alpha')) {
    sign = '';
    for (let rest = value; rest > 0; rest = Math.floor((rest - 1) / 26)) sign = String.fromCharCode(97 + ((rest - 1) % 26)) + sign;
  } else if (type.startsWith('roman') && value < 4_000) {
    sign = '';
    let rest = value;
    for (const [worth, letters] of ROMAN) while (rest >= worth) { sign += letters; rest -= worth; }
  }
  if (type.includes('Uc')) sign = sign.toUpperCase();
  return type.endsWith('ParenBoth') ? `(${sign})` : type.endsWith('ParenR') ? `${sign})` : type.endsWith('Plain') ? sign : `${sign}.`;
}
