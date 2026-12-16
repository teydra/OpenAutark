// Token similarity for de-duplication: deterministic and cheap (no models).
// Owns: that rule. Never: I/O.

import { searchTokens } from './normalize.ts';

/** Jaccard similarity of the folded token sets (0..1). */
export function similarity(a: string, b: string): number {
  const left = new Set(searchTokens(a));
  const right = new Set(searchTokens(b));
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared++;
  return shared / (left.size + right.size - shared);
}

