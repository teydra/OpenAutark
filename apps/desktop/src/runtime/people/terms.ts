// Who of the company accepted the terms (shared/model/terms.ts): one record per person – version and time – under their id
// in the company (`human` is the CEO on every device, as in the users list). This PC's own person has theirs in the file
// beside the companies (root/terms.ts), so it counts for all of them and what was accepted before the records existed still
// does; everyone else's stand in kv. A record travels with its person: to their other PCs and the CEOs' PCs by the sync
// (sync kind 'terms'), to a PC that joins as theirs in the answer to its request (remote/grant.ts); a phone asks by call.
// Owns: the records and which of two counts. Never: who may accept (rpc/handlers/terms.ts) or a question.

import type { RuntimeServices } from '../contracts.ts';
import type { TermsRecord } from '../../shared/model/terms.ts';
import { storedTerms, storeTerms } from '../root/terms.ts';
import { KvRepo } from '../store/kv.ts';
import '../contracts/numbers.ts'; // services.numbers (module augmentation)

const NS = 'terms';
const CEO = 'human';
const listeners = new WeakMap<object, Set<(ref: string) => void>>();

/** A record set here (the sync kind sends it); returns the off switch. */
export function onTerms(db: object, listener: (ref: string) => void): () => void {
  let set = listeners.get(db);
  if (!set) listeners.set(db, (set = new Set()));
  set.add(listener);
  return () => { set!.delete(listener); };
}

/** Whether `a` counts over `b`: the newer terms, and of the same ones the first acceptance. */
export const termsCount = (a: TermsRecord, b: TermsRecord): boolean => a.version > b.version || (a.version === b.version && a.at < b.at);

export class PersonTerms {
  private readonly s: Pick<RuntimeServices, 'db' | 'host' | 'numbers'>;
  constructor(s: Pick<RuntimeServices, 'db' | 'host' | 'numbers'>) { this.s = s; }

  /** This PC's own person. */
  self(): string {
    const { numbers } = this.s;
    const me = numbers?.self();
    return (me && numbers?.user(me.user)?.ref) ?? CEO;
  }

  of(ref: string): TermsRecord | undefined {
    if (ref !== this.self()) return new KvRepo(this.s.db).get<TermsRecord>(NS, ref);
    const app = this.s.host?.app; // absent in a slim start: nothing is known
    return app && storedTerms(app);
  }

  /** Everyone with a record here. */
  keys(): string[] {
    const self = this.self();
    const others = new KvRepo(this.s.db).list(NS).map(({ key }) => key).filter((ref) => ref !== self);
    return this.of(self) ? [self, ...others] : others;
  }

  /** Keeps `record` unless the one here counts more (false); `quiet`: it came by the sync, which sends it on itself. */
  take(ref: string, record: TermsRecord, quiet = false): boolean {
    const here = this.of(ref);
    if (here && !termsCount(record, here)) return here.version === record.version && here.at === record.at;
    if (ref !== this.self()) new KvRepo(this.s.db).set(NS, ref, { version: record.version, at: record.at }, record.at);
    else if (this.s.host?.app) storeTerms(this.s.host.app, record);
    if (!quiet) for (const listener of listeners.get(this.s.db) ?? []) listener(ref);
    return true;
  }
}
