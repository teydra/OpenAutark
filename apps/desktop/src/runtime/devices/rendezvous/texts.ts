// Texts for a device that no link reaches (29.12.2026): they wait here, on this PC, and go out sealed over the public relays as the
// word `text`, the oldest first and one at a time per device, until that device confirmed it. `msg.kind` says who reads it there:
//   texts.send(key, id, { kind: 'friend', ... });    // false: too long for the relays, it has to wait for a link
//   texts.send(key, id, msg, { until });             // seconds since 1970: worth nothing later, so neither sent nor read after that
//   texts.onSent((key, id) => ...);                  // that device has it
//   texts.reads('friend', async (from, msg) => { ...; return 'kept'; });
//   texts.forget(key);                               // nothing that still waits for this device goes out
// A reader may get the same text twice (its confirmation was lost), so it stores by the id in `msg`. 'refused': this one never counts
// here, it is not offered again. 'later', or if it throws: it comes again, and those after it wait behind it. Texts with `until` have a
// row of their own, so that a ring does not wait behind older lines; `until` travels in `msg`.
// Whoever has a way to a device asks due(key) for what to say and gives take(key, word) what came: the ways of a company (meet.ts),
// those of a person's own devices (person/found-others.ts), and text-ways.ts for a device that never gets a link.
// Owns: the order of the texts that wait, how long they count, who reads which kind. Never: where they are kept (text-store.ts), which
// devices have a way, when a word is said again (until-got.ts), or whether a sender may write (the reader's).

import { createHash } from 'node:crypto';
import { writeWord, type Plain, type Word } from '../../../shared/link/find/messages.ts';
import type { Logger } from '../../contracts.ts';
import type { TextStore, Waiting } from './text-store.ts';
import type { Due } from './until-got.ts';

/** A text is kept under `<device key>|<place>`. */
const PLACE = 15;

export type Msg = Plain & { kind: string };
export type TextWord = Extract<Word, { w: 'text' }>;
/** 'later': it cannot be kept now. 'refused': it does not count here and never will. */
export type Read = 'kept' | 'later' | 'refused';
export type Reader = (from: string, msg: Msg) => Read | Promise<Read>;

export interface TextsDeps {
  store: TextStore;
  /** Seconds since 1970, right also where this device's clock is wrong (finding.ts). */
  seconds(): number;
  log: Pick<Logger, 'info'>;
}

const wordOf = (msg: Plain): TextWord => ({ w: 'text', msg });
/** The same however often one text is said, also after a restart. */
const docOf = (id: string): string => createHash('sha256').update(`text|${id}`).digest('hex').slice(0, 16);

export class Texts {
  private readonly deps: TextsDeps;
  private readonly readers = new Map<string, Reader>();
  private readonly changed = new Set<() => void>();
  private readonly sent = new Set<(to: string, id: string) => void>();
  constructor(deps: TextsDeps) { this.deps = deps; }

  /** Keeps a text until the device with this key has it. The same `id` again, while it waits, changes nothing. */
  send(to: string, id: string, said: Msg, { until }: { until?: number } = {}): boolean {
    const msg: Msg = until === undefined ? said : { ...said, until };
    try { writeWord(wordOf(msg)); } catch { return false; }
    const waiting = this.list(to);
    if (waiting.some(({ value }) => value.id === id)) return true;
    const last = Number(waiting.at(-1)?.key.split('|')[1] ?? 0);
    this.deps.store.set(`${to}|${String(Math.max(this.deps.seconds() * 1000, last + 1)).padStart(PLACE, '0')}`, { id, msg });
    this.tell();
    return true;
  }
  /** The ids that wait for this device, the oldest first. */
  waiting(to: string): string[] { return this.list(to).map(({ value }) => value.id); }
  /** What waits for this device goes nowhere; `which`: only those. */
  forget(to: string, which: (msg: Msg, id: string) => boolean = () => true): void {
    for (const { key, value } of this.list(to)) if (which(value.msg as Msg, value.id)) this.deps.store.delete(key);
    this.tell(); // the next one may be due now
  }
  onSent(run: (to: string, id: string) => void): () => void { this.sent.add(run); return () => { this.sent.delete(run); }; }
  /** Something else may be due now. */
  onChange(run: () => void): () => void { this.changed.add(run); return () => { this.changed.delete(run); }; }
  /** Who reads this kind; it has to stand before the first way opens. */
  reads(kind: string, reader: Reader): void { this.readers.set(kind, reader); }

  /** The oldest text for this device, and the oldest that counts only for a while: the next one is due once this one was confirmed. */
  due(to: string): Due[] {
    const all = this.list(to), lasting = all.find(({ value }) => value.msg.until === undefined), passing = all.find(({ value }) => value.msg.until !== undefined);
    return [passing, lasting].flatMap((one) => (one ? [this.dueOf(to, one.key, one.value)] : []));
  }
  private dueOf(to: string, key: string, { id, msg }: Waiting): Due {
    return { doc: docOf(id), word: wordOf(msg), told: () => {
      if (!this.deps.store.delete(key)) return;
      for (const run of [...this.sent]) run(to, id);
      this.tell();
    } };
  }
  /** A text came from the device with this key. Throws: it is not kept now and comes again. */
  async take(from: string, { msg }: TextWord): Promise<void> {
    if (this.over(msg)) return;
    const reader = typeof msg.kind === 'string' ? this.readers.get(msg.kind) : undefined;
    // A newer app may say what this one cannot read: sending it again would not help.
    const read = reader ? await reader(from, msg as Msg) : 'refused';
    if (read === 'later') throw new Error('this text cannot be kept now');
    if (read === 'refused') this.deps.log.info('a text over the relays did not count here', { kind: String(msg.kind).slice(0, 20), known: Boolean(reader) });
  }

  private over(msg: Plain): boolean { return msg.until !== undefined && !(Number(msg.until) >= this.deps.seconds()); }
  /** What waits, the oldest first; what counts no longer goes. */
  private list(to: string): Array<{ key: string; value: Waiting }> {
    const all = this.deps.store.list(`${to}|`), over = all.filter(({ value }) => this.over(value.msg));
    for (const { key } of over) this.deps.store.delete(key);
    return all.filter((one) => !over.includes(one));
  }
  private tell(): void { for (const run of [...this.changed]) run(); }
}
