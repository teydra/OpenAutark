// A number's digits the way a spreadsheet counts them (24.12.2026). A cell holds 15 digits, and a price is rounded on those:
// 1.005 shows as 1.01, although the computer's own number behind it is a hair smaller and plain rounding would give 1.00.
// So everything here works on the written digits, never on the binary number.
// Owns: those digits, their rounding, and "General" (a number no format was chosen for). Never: a language's comma or point.

/** 0.`digits` times ten to the `point`; no zero at the end of `digits`, none at all for 0. */
export interface Decimal { digits: string; point: number }

const PLACES_MAX = 30;

/** The 15 digits of `value` without its sign. */
export function decimalOf(value: number): Decimal {
  const size = Math.abs(value);
  if (!Number.isFinite(size) || size === 0) return { digits: '', point: 0 };
  const [mantissa, exponent] = size.toExponential(14).split('e') as [string, string];
  return { digits: mantissa.replace('.', '').replace(/0+$/, ''), point: Number(exponent) + 1 };
}

/** `value` times ten to the `by`. */
export const shifted = (value: Decimal, by: number): Decimal => (value.digits ? { digits: value.digits, point: value.point + by } : value);

/** Rounded to `places` behind the point, a 5 away from zero. `whole` has no zero in front ('' below 1), `part` is `places` long. */
export function rounded(value: Decimal, places: number): { whole: string; part: string } {
  const behind = Math.min(PLACES_MAX, Math.max(0, places));
  let { digits, point } = value;
  const keep = point + behind; // so many digits stay
  if (keep < digits.length) {
    const up = keep >= 0 && digits.charCodeAt(keep) >= 53;
    digits = digits.slice(0, Math.max(0, keep));
    if (up) {
      let at = digits.length - 1;
      while (at >= 0 && digits[at] === '9') at--;
      if (at < 0) { digits = '1'; point++; }
      else digits = digits.slice(0, at) + String(Number(digits[at]) + 1);
      if (keep === 0) point = 1 - behind; // nothing stayed but the one carried up
    }
  }
  if (!/[1-9]/.test(digits)) return { whole: '', part: '0'.repeat(behind) };
  const whole = point > 0 ? digits.slice(0, point).padEnd(point, '0') : '';
  const part = (point < 0 ? '0'.repeat(Math.min(behind, -point)) : '') + digits.slice(Math.max(0, point));
  return { whole, part: part.slice(0, behind).padEnd(behind, '0') };
}

/** "General" without the sign: as many digits as eleven characters hold, else as 1.23457E+12. */
export function general(value: number, decimal: string): string {
  const number = decimalOf(value);
  if (!number.digits) return '0';
  const power = number.point - 1;
  // below 0.0001 only what fits without losing a digit is written out
  if (power <= 10 && (power >= -4 || number.digits.length - number.point <= 9)) {
    const { whole, part } = rounded(number, power >= 0 ? Math.max(0, 9 - power) : 9);
    const behind = part.replace(/0+$/, '');
    return (whole || '0') + (behind ? decimal + behind : '');
  }
  return scientific(number, decimal);
}

function scientific(number: Decimal, decimal: string): string {
  let power = number.point - 1;
  let { whole, part } = rounded({ digits: number.digits, point: 1 }, 5);
  if (whole === '10') { whole = '1'; power++; }
  part = part.replace(/0+$/, '');
  return `${whole}${part ? decimal + part : ''}E${power < 0 ? '-' : '+'}${String(Math.abs(power)).padStart(2, '0')}`;
}
