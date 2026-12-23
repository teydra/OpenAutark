// What the answering side of a handshake may say in the welcome's place, right before it closes with REFUSED_CLOSE
// (23.12.2026): one JSON text with its own `t`, so the refused device learns why instead of dialing again for good. The
// peer has proved nothing yet at that point (its hello carries no signature): only what anyone may read goes into it, and
// what it says counts by its own signature alone.
// Owns: that text's frame and the error the dialing side gets. Never: who is refused, what the text says or whether it is
// believed (runtime/company/removed.ts).

import { utf8 } from '../bytes.ts';

/** A handshake text's limit (dial.ts nextText). */
const MAX_TEXT = 4096;

/** The other side refused this device and said why (`said`: unchecked, as it came). */
export class RefusedError extends Error {
  readonly said: Record<string, unknown>;
  constructor(said: Record<string, unknown>) {
    super('The other device refused this one.');
    this.said = said;
  }
}

/** The text for the refused device; undefined when it would not fit into a handshake text. */
export function refusalText(said: object): string | undefined {
  const text = JSON.stringify({ ...said, t: 'removed' });
  return utf8(text).length <= MAX_TEXT ? text : undefined;
}

/** What a text in the welcome's place says when it is a refusal; undefined for a welcome. */
export function refusalOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && (value as { t?: unknown }).t === 'removed' ? value as Record<string, unknown> : undefined;
}
