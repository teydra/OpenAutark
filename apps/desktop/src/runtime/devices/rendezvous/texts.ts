// Texts for a device that no link reaches (29.12.2026): they wait here, on this PC, and go out sealed over the public relays as the
// word `text`, the oldest first and one at a time per device, until that device confirmed it. `msg.kind` says who reads it there:
//   texts.send(key, id, { kind: 'friend', ... });    // false: too long for the relays, it has to wait for a link
//   texts.onSent((key, id) => ...);                  // that device has it
//   texts.reads('friend', async (from, msg) => { ...; return 'stored'; });
//   texts.forget(key);                               // nothing that still waits for this device goes out
// A reader may get the same text twice (its confirmation was lost), so it stores by the id in `msg`. 'refused': this one never counts
// here, it is not offered again. If it throws, the text is not stored now: it comes again, and those after it wait behind it.
// Whoever has a way to a device (rendezvous/meet.ts) asks due(key) for what to say and gives take(key, word) what came.
// Owns: the texts that wait (kv 'text.out'), their order, who reads which kind. Never: which devices have a way, or when a word is
// said again (until-got.ts), or whether a sender may write (the reader's).

import { createHash } from 'node:crypto';
import { writeWord, type Plain, type Word } from '../../../shared/link/find/messages.ts';
import type { Clock, Logger } from '../../contracts.ts';
import type { Db } from '../../db/database.ts';
import { KvRepo } from '../../store/kv.ts';
import type { Due } from './until-got.ts';

/** `<device key>|<place>`: a text that waits for that device. */
const OUT = 'text.out';
const PLACE = 15;

export type Msg = Plain & { kind: string };
export type TextWord = Extract<Word, { w: 'text' }>;
/** 'refused': it does not count here and never will. */
export type Read = 'stored' | 'refused';
export type Reader = (from: string, msg: Msg) => Read | Promise<Read>;
interface Waiting { id: string; msg: Msg }

export interface TextsDeps { db: Db; clock: Clock; log: Logger }

const wordOf = (msg: Msg): TextWord => ({ w: 'text', msg });
/** The same however often one text is said, also after a restart. */
const docOf = (id: string): string => createHash('sha256').update(`text|${id}`).digest('hex').slice(0, 16);

export class Texts {
  private readonly deps: TextsDeps;
  private readonly kv: KvRepo;
  private readonly readers = new Map<string, Reader>();
  private readonly changed = new Set<() => void>();
  private readonly sent = new Set<(to: string, id: string) => void>();
  constructor(deps: TextsDeps) { this.deps = deps; this.kv = new KvRepo(deps.db); }

  /** Keeps a text until the device with this key has it. The same `id` again, while it waits, changes nothing. */
  send(to: string, id: string, msg: Msg): boolean {
    try { writeWord(wordOf(msg)); } catch { return false; }
    const waiting = this.list(to);
    if (waiting.some(({ value }) => value.id === id)) return true;
    const now = this.deps.clock.now(), last = Number(waiting.at(-1)?.key.split('|')[1] ?? 0);
    this.kv.set(OUT, `${to}|${String(Math.max(now, last + 1)).padStart(PLACE, '0')}`, { id, msg } satisfies Waiting, now);
    this.tell();
    return true;
  }
  /** The ids that wait for this device, the oldest first. */
  waiting(to: string): string[] { return this.list(to).map(({ value }) => value.id); }
  /** What waits for this device goes nowhere; `which`: only those. */
  forget(to: string, which: (msg: Msg, id: string) => boolean = () => true): void {
    for (const { key, value } of this.list(to)) if (which(value.msg, value.id)) this.kv.delete(OUT, key);
    this.tell(); // the next one may be due now
  }
  onSent(run: (to: string, id: string) => void): () => void { this.sent.add(run); return () => { this.sent.delete(run); }; }
  /** Something else may be due now. */
  onChange(run: () => void): () => void { this.changed.add(run); return () => { this.changed.delete(run); }; }
  /** Who reads this kind; it has to stand before the first way opens. */
  reads(kind: string, reader: Reader): void { this.readers.set(kind, reader); }

  /** The oldest text for this device: the next one is due once this one was confirmed. */
  due(to: string): Due[] {
    const first = this.list(to)[0];
    if (!first) return [];
    const { key, value: { id, msg } } = first;
    return [{ doc: docOf(id), word: wordOf(msg), told: () => {
      if (!this.kv.delete(OUT, key)) return;
      for (const run of [...this.sent]) run(to, id);
      this.tell();
    } }];
  }
  /** A text came from the device with this key. Throws: it is not stored now and comes again. */
  async take(from: string, { msg }: TextWord): Promise<void> {
    const reader = typeof msg.kind === 'string' ? this.readers.get(msg.kind) : undefined;
    // A newer app may say what this one cannot read: sending it again would not help.
    const read = reader ? await reader(from, msg as Msg) : 'refused';
    if (read === 'refused') this.deps.log.info('a text over the relays did not count here', { kind: String(msg.kind).slice(0, 20), known: Boolean(reader) });
  }

  private list(to: string): Array<{ key: string; value: Waiting }> { return this.kv.list<Waiting>(OUT, `${to}|`); }
  private tell(): void { for (const run of [...this.changed]) run(); }
}
