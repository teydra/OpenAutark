// The word `gone` on the public relays (29.12.2026): a signed removal, leave or goodbye reaches the devices it concerns without a
// server between them, also one that was off when it was signed. Who knows of a removal says so to every PC still in the list until
// that one confirmed it, for KEEP_MS: the PC that signed it may never meet all of them. The removed PC hears it from the one that
// signed it, and from any other one when it knocks.
//   const gone = new GoneWords({ company, removed, db, numbers, clock });
//   gone.out();                            // the keys of the removed PCs, for devices/rendezvous/meet.ts
//   gone.due(key);                         // what the device with this key still has to hear from here
//   await gone.read(key, word, answered);  // the word came from the listed device with this key; throws: it is not kept here
// Owns: who confirmed a removal (kv 'removal.told'), and what a `gone` that comes does. Never: which removal counts (state.ts,
// leave.ts, gone.ts), or when a word is said again (devices/rendezvous/until-got.ts).

import { createHash } from 'node:crypto';
import type { Clock } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Due } from '../devices/rendezvous/until-got.ts';
import { removedHere } from '../devices/removed-here.ts';
import type { Numbers } from '../numbers/types.ts';
import { KvRepo } from '../store/kv.ts';
import type { Plain, Word } from '../../shared/link/find/messages.ts';
import type { Removal } from '../../shared/company/index.ts';
import { inQuestion, removalsOf } from './heard.ts';
import type { Company } from './index.ts';
import type { Removed } from './removed.ts';

/** `<doc>|<key>`: the device with that key confirmed that removal. */
const TOLD = 'removal.told';
export type GoneWord = Extract<Word, { w: 'gone' }>;

export interface GoneWordsDeps {
  company: Company;
  removed: Pick<Removed, 'lately' | 'wordOf'>;
  db: Db;
  numbers(): Numbers | undefined;
  clock: Clock;
}

/** The same for one signed entry on every PC and after every start. */
export const docOf = (entry: { at: number; sig: string }): string => createHash('sha256').update(`${entry.at}|${entry.sig}`).digest('hex').slice(0, 16);

export class GoneWords {
  private readonly deps: GoneWordsDeps;
  private readonly kv: KvRepo;
  constructor(deps: GoneWordsDeps) { this.deps = deps; this.kv = new KvRepo(deps.db); }

  onChange(run: () => void): () => void { return this.deps.company.onChange(run); }
  /** The keys of the removed PCs whose knock is answered. */
  out(): string[] {
    const lately = this.deps.removed.lately(), docs = new Set(lately.map(docOf));
    for (const { key } of this.kv.list(TOLD)) if (!docs.has(key.split('|')[0]!)) this.kv.delete(TOLD, key);
    const pcs = new Set(this.deps.numbers()?.devices({ withRemoved: true }).filter((entry) => entry.kind === 'pc').map((entry) => entry.key));
    return lately.map((one) => one.key).filter((key) => pcs.has(key));
  }
  /** What the removed device with this key is answered. */
  about(key: string): Due | undefined {
    const removal = this.deps.removed.lately().find((one) => one.key === key);
    return removal && this.say(removal, key);
  }
  /** What the device with this key still has to hear from here: not its own word, nor what it said here itself. */
  due(key: string): Due[] {
    const { company, removed } = this.deps;
    return removed.lately().filter((one) => (one.key === key ? one.by === company.selfKey : one.by !== key) && !this.kv.has(TOLD, `${docOf(one)}|${key}`)).map((one) => this.say(one, key));
  }
  private say(removal: Removal, to: string): Due {
    const { removed: [entry], vouched, words } = this.deps.removed.wordOf(removal), doc = docOf(removal);
    return {
      doc, word: { w: 'gone', entry: { ...entry! }, ...(vouched ? { vouched: vouched.map((one) => ({ ...one })) } : {}), words: words.map((one) => ({ ...one })) },
      told: () => this.told(doc, to),
    };
  }
  private told(doc: string, to: string): void { this.kv.set(TOLD, `${doc}|${to}`, true, this.deps.clock.now()); }

  /** `answered`: ends once the confirmation went out; a leave that ends this company here is acted on after it. */
  async read(from: string, { entry, vouched, words, rows, told }: GoneWord, answered?: Promise<void>): Promise<void> {
    const kept = 'user' in entry || 'ref' in entry ? await this.deps.company.takeCarried(entry, rows, told, answered) : await this.removal(from, entry, { vouched, words });
    if (!kept) throw new Error('this does not count here');
  }
  private async removal(from: string, entry: Plain, beside: { vouched: Plain[] | undefined; words: Plain[] | undefined }): Promise<boolean> {
    const { company, db } = this.deps;
    const said = entry as unknown as Removal;
    if (typeof said.at !== 'number' || typeof said.sig !== 'string') return false;
    this.told(docOf(said), from); // before it is taken: that tells the others at once
    await company.hear({ removed: [entry], ...beside }, from);
    return entry.key === company.selfKey ? removedHere(db) !== undefined
      : inQuestion(this.deps.numbers()).has(entry.key as string) || removalsOf(db).some((one) => one.key === entry.key);
  }
}
