// A new random password (secrets.generate, browser sign-ups). Moved out of service.ts (its line limit, 06.12.2026).
// Owns: the alphabet and the draw. Never: Math.random, or a value that leaves this function except to the vault.

import { randomInt } from 'node:crypto';

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const SYMBOLS = '!#$%&*+-=?@_~';

/** A random password with upper, lower and digit (and a symbol when asked) – crypto.randomInt only. */
export function generatePassword(length = 20, symbols = true): string {
  const size = Math.max(12, Math.min(64, Math.floor(length)));
  const pools = [UPPER, LOWER, DIGITS, ...(symbols ? [SYMBOLS] : [])];
  const all = pools.join('');
  const chars = pools.map((pool) => pool[randomInt(pool.length)]);
  while (chars.length < size) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
