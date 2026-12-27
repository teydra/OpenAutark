// The keys each plugin's program was given or saved while Autark runs, so that its log and the errors shown of it never repeat one.
// The secrets catalog masks what stands in it now, from 8 characters on. A program may still print the key it had before the
// person changed it, or a short one (the PIN of a device): this list knows both.
// Owns: those values, in memory alone. Never: writes one anywhere, or gives one out.

import { encodings } from '../secrets/redact.ts';

/** Shorter ones would blot out ordinary words and numbers. */
const MIN_CHARS = 4;
/** Per plugin, the newest: twice what one can have at a time, so a key it renews every hour takes no more and more room. */
const MAX_KEYS = 80;
const MARK = '‹secret:plugin-key›';

export class HandedKeys {
  /** By plugin: each key and the spellings it is looked for in. */
  private readonly keys = new Map<string, Map<string, string[]>>();

  add(id: string, value: unknown): void {
    if (typeof value !== 'string' || value.length < MIN_CHARS) return;
    const mine = this.keys.get(id) ?? new Map<string, string[]>();
    this.keys.set(id, mine);
    mine.delete(value); // the newest stand last
    mine.set(value, encodings(value, MIN_CHARS));
    if (mine.size > MAX_KEYS) mine.delete(mine.keys().next().value!);
  }

  mask(id: string, text: string): string {
    const forms = [...this.keys.get(id)?.values() ?? []].flat().sort((a, b) => b.length - a.length); // a key may hold another one
    return forms.reduce((out, form) => (out.includes(form) ? out.split(form).join(MARK) : out), text);
  }

  forget(id: string): void { this.keys.delete(id); }
}
