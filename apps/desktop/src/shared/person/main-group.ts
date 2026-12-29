// Whether a point of Ed25519 lies in the main group, the one all ordinary keys and signatures lie in (My ID, 24.12.2026). Beside
// it there are points with a small part added (of order 2, 4 or 8). Whoever holds a private key can make a key or a signature with
// such a point, and the libraries do not agree on them: OpenSSL compares both sides as they are, BouncyCastle on Android times 8,
// where the small part is gone. So such a removal would hold on the phone and not on the PC (measured: 1,027 of 1,600 odd ones).
// keys.ts refuses these points before a library's answer counts; Android and iPhone do the same.
// Everything here is public, so nothing has to take the same time for every input.
// Owns: this one question. Never: keys, signatures, anything secret.

/** The prime both Ed25519 and X25519 count by. */
export const P = 2n ** 255n - 19n;
/** The order of the main group: that many times a point of it is the neutral one. */
export const ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;
const ORDER_BITS = ORDER.toString(2);

/** `base` to the `exponent`, by P. */
export function power(base: bigint, exponent: bigint): bigint {
  let out = 1n;
  for (let b = base, e = exponent; e > 0n; e >>= 1n, b = b * b % P) if (e & 1n) out = out * b % P;
  return out;
}
const D = (P - 121665n) * power(121666n, P - 2n) % P;
const ROOT_OF_MINUS_1 = power(2n, (P - 1n) / 4n);

/** The number in these bytes, little end first, as Ed25519 writes its numbers. */
export function numberIn(bytes: Uint8Array): bigint {
  let out = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) out = out << 8n | BigInt(bytes[i]);
  return out;
}

/** An x that goes with `y`; undefined: no point has this y. Its sign is left open: a point and its mirror image share the answer. */
function xOf(y: bigint): bigint | undefined {
  const over = (y * y + P - 1n) % P;
  const under = (D * y % P * y + 1n) % P;
  const under3 = under * under % P * under % P;
  const x = over * under3 % P * power(over * under3 % P * under3 % P * under % P, (P - 5n) / 8n) % P;
  const square = under * x % P * x % P;
  if (square === over) return x;
  return square === (P - over) % P ? x * ROOT_OF_MINUS_1 % P : undefined;
}

/** Whether these bytes are a point of the main group, 32 of them. The neutral point is one too: that it is no key, keys.ts says. */
export function inMainGroup(point: Uint8Array): boolean {
  if (point.length !== 32) return false;
  const y = numberIn(point) & ((1n << 255n) - 1n);
  const x = y < P ? xOf(y) : undefined;
  if (x === undefined) return false;
  // ORDER times the point, from the highest bit down, as X/Z and Y/Z with T = XY/Z (RFC 8032, 5.1.4).
  const [less, more, t2d] = [(y - x + P) % P, (y + x) % P, 2n * D * x % P * y % P];
  let [X, Y, Z] = [x, y, 1n];
  for (let i = 1; i < ORDER_BITS.length; i++) {
    const [a, b] = [X * X % P, Y * Y % P];
    const [e, g] = [(X + Y) * (X + Y) - a - b, b - a];
    const [f, h] = [g - 2n * Z * Z, a + b]; // F, and H with the other sign; both signs are taken back below
    let T = 0n;
    [X, Y, Z] = [e * f % P, -g * h % P, f * g % P];
    if (ORDER_BITS[i] === '1') {
      T = -e * h % P;
      const [m, n, c, d2] = [(Y - X) * less % P, (Y + X) * more % P, T * t2d % P, 2n * Z];
      const [e2, f2, g2, h2] = [n - m, d2 - c, d2 + c, n + m];
      [X, Y, Z] = [e2 * f2 % P, g2 * h2 % P, f2 * g2 % P];
    }
  }
  return X % P === 0n && (Y - Z) % P === 0n;
}
