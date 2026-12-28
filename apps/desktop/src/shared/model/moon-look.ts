// Moonwalk: from what the eyes read in the page (moon-eyes.ts) to the look the loop gets: every thing with a number that
// stays its own on every page, the lines, the head, and the words for why a thing could not be used.
// Owns: the numbers, the tokens, and that nothing hidden leaves this side: a typed secret (moon-veil.ts) and what the
// page's own password, card and code fields hold (HiddenFields). Never: talks to the page.

import { holdsCode } from '../secrets/code-boxes.ts';
import type { MoonHidden, MoonThing, MoonView } from './moon-call.ts';
import type { MoonVeil } from './moon-veil.ts';

declare const URL: { new (input: string): { protocol: string; origin: string; host: string; pathname: string; search: string; hash: string }; canParse(input: string): boolean };

export interface EyesItem {
  kind: string; name: string; label?: string; about: string; state: string; how?: string; to?: string; enter?: unknown;
  /** Tells it from its like in its number, and is never shown: "Add" beside Tea keeps its number, "Add" beside Coffee never gets it. */
  place?: string;
  /** What a press on it, or Enter in it, does at the least, by the words only its reader knows (runtime/phone/moon-guard.ts). */
  floor?: 'final' | 'money' | null;
}
/** What `__moon.read()` returns. */
export interface EyesRead {
  binding?: MoonView['binding'];
  title: string;
  url: string;
  front?: boolean;
  focus: number;
  lines: (string | number)[][];
  items: EyesItem[];
  /** What the hidden fields hold (for HiddenFields only), and rows of small boxes that may hold a code this job typed. */
  codes?: { values: (string | string[])[]; loose: { items: number[]; boxes: string[]; sure: boolean }[] };
}

/** An open dialog as the DevTools line tells it. */
export interface PageDialog { id?: number; type: string; text: string; value?: string }

/** Every text in an answer of the page, however deep it lies. */
export function deep(value: unknown, safe: (text: string) => string): unknown {
  if (typeof value === 'string') return safe(value);
  if (Array.isArray(value)) return value.map((part) => deep(part, safe));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, deep(part, safe)]));
  return value;
}

/** The state of a field whose text is never shown (moon-eyes.ts says the same for a password field). */
export const HIDDEN_STATE = 'filled, hidden';

/** A dialog holds the page: only it can be answered, so it is the whole look. */
function dialogRead(dialog: PageDialog, url: string): EyesRead {
  const item = (kind: string, name: string, state = ''): EyesItem => ({ kind, name, about: 'dialog', state });
  const row = dialog.type === 'alert' ? [0] : dialog.type === 'prompt' ? [2, ' ', 0, ' ', 1] : [0, ' ', 1];
  return { title: 'a window of the page asks', url, focus: -1, lines: [[`# ${dialog.text}`], row], items: [item('', 'OK'), item('', 'Cancel'), item('field', 'Answer', `"${dialog.value ?? ''}"`)] };
}

/** What a page function answers when a thing can't be used as asked. */
export interface Refusal { gone?: boolean; changed?: boolean; many?: string[]; wrong?: string; off?: boolean; over?: string; all?: string[]; missing?: boolean }

/** Words of a page or of a model, in marks they cannot end themselves: nothing in them reads as a sentence of the program. */
export const quote = (words = ''): string => `"${words.replace(/["“”„‟＂]/g, '\'').replace(/\s+/g, ' ').trim()}"`;

export function whyNot(p: Refusal, n: number, name: string): string | null {
  const thing = `${n} ${quote(name)}`;
  if (p.gone) return `${n} is not on the page any more`;
  if (p.changed) return `${thing} is not on the page any more, something else stands in its place`;
  if (p.many) return `${thing} has several entries with these words: ${p.many.join(' / ')}`;
  if (p.wrong) return `${thing} does not take this, it goes in like ${p.wrong}`;
  if (p.off) return `${thing} can't be used now`;
  if (p.over !== undefined) return `${quote(p.over)} lies over ${thing}`;
  if (p.all) return `${thing} has no entry with these words, it has: ${p.all.join(' / ')}`;
  if (p.missing) return `${thing} has nothing with these words`;
  return null;
}

export class MoonLooks {
  /** Kind, name, place and which of its like → its number. It lives as long as the job, so a thing keeps its number across pages. */
  private readonly numbers = new Map<string, number>();
  private next = 100;
  private count = 0;
  private things = new Map<number, MoonThing>();
  private readonly veil: MoonVeil;

  constructor(veil: MoonVeil) { this.veil = veil; }

  /** The look the numbers now stand for. */
  get id(): number { return this.count; }
  /** The address of the last look as the page gave it; it stays on this side. */
  here = '';
  /** The last look was a dialog, so its numbers are OK, Cancel and Answer. */
  ask = false;
  thing(n: number): MoonThing | undefined { return this.things.get(n); }
  all(): Iterable<MoonThing> { return this.things.values(); }

  /** Everything that leaves this side goes through here. */
  clean(text: string, hidden: MoonHidden): string { return hidden.redact(this.veil.safe(text)); }

  view(read: EyesRead | null, dialog: PageDialog | null, hidden: MoonHidden, more: { pending: boolean; held?: string | undefined }): MoonView {
    if (read?.codes) this.keep(read, read.codes, hidden);
    const d = dialog ? dialogRead(dialog, this.here) : read!;
    const safe = (text: string | undefined): string => this.clean(text ?? '', hidden);
    const seen = new Map<string, number>();
    const things = d.items.map((item, i): MoonThing => {
      const base = `${item.kind}|${item.name}|${item.about}${item.place ? `|${item.place}` : ''}`; // the words as they are: two that differ only in a hidden value stay two
      const nth = (seen.get(base) ?? 0) + 1;
      seen.set(base, nth);
      const name = safe(item.name);
      const label = safe(item.label);
      return {
        n: this.number(`${base}|${nth}`), i, kind: item.kind, state: safe(item.state), name, ...(label ? { label } : {}),
        what: item.about ? `${name} in "${safe(item.about)}"` : name,
        how: safe(item.how), to: safe(item.to), enter: deep(item.enter ?? null, safe), ...(item.floor ? { floor: item.floor } : {}),
      };
    });
    this.things = new Map(things.map((thing) => [thing.n, thing]));
    this.count += 1;
    this.here = d.url;
    this.ask = !!dialog;
    const token = (i: number): string => {
      const { n, kind, name, state } = things[i]!;
      return `[${kind ? `${kind} ` : ''}${n}${name ? ` ${name}` : ''}${state ? ` ${state}` : ''}]`;
    };
    const lines = d.lines.map((line) => line.map((part) => (typeof part === 'number' ? token(part) : part)).join('').replace(/ +/g, ' ').replace(/^[ |]+|[ |]+$/g, '')).filter(Boolean);
    const at = URL.canParse(d.url) ? new URL(d.url) : null;
    const head = `PAGE "${d.title}" ${at ? at.host + at.pathname + at.search : d.url}${d.front ? '\nA window lies in front of the page, only it can be used:' : ''}`;
    // The site stays as it is, so that an address typed as a path still finds its page; a site is never a secret.
    const raw = at && /^https?:$/.test(at.protocol) ? at.origin + safe(at.pathname + at.search + at.hash) : safe(d.url);
    return {
      ...(d.binding ? { binding: d.binding } : {}),
      id: this.count, head: safe(head) + (more.held ? `\n${safe(more.held)}` : ''), lines: lines.map(safe), url: safe(d.url), raw,
      focus: things[d.focus]?.n ?? null, ask: !!dialog, pending: more.pending, things,
      dialog: dialog ? { ...(dialog.id !== undefined ? { id: dialog.id } : {}), type: dialog.type, text: safe(dialog.text), ...(dialog.value !== undefined ? { value: safe(dialog.value) } : {}) } : null,
    };
  }

  /** The page's hidden fields are learned before a line is written, and boxes that hold a code this job typed are closed. */
  private keep(read: EyesRead, codes: NonNullable<EyesRead['codes']>, hidden: MoonHidden): void {
    hidden.learn(codes.values);
    for (const run of codes.loose) if (holdsCode(run.boxes, run.sure, hidden.known())) for (const i of run.items) if (read.items[i]) read.items[i]!.state = HIDDEN_STATE;
  }

  private number(key: string): number {
    const known = this.numbers.get(key);
    if (known !== undefined) return known;
    const n = this.next;
    this.numbers.set(key, n);
    this.next = n + 1 === 900 ? 1000 : n + 1;
    return n;
  }
}
