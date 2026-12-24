// 2.1.204: a "Stop all" is one word for every cloud job, but each job keeps its stop in a row of its own, and such a save can
// fail (a full disk, a locked database). Until every job given before that word has its stop, the word stays here and is tried
// again, also after a Resume: what waited here at that moment goes out no more, what runs on its machine is watched meanwhile.
// 6.1.22: it stands in a row of its own too, as soon as one can be written. The Resume takes the latch away that gave it again
// after a restart, and without that row a stopped job would go out then.
// Owns: that word and whom it still holds (kv cloud.jobs.owed). Never: sends, or saves a job.

import { againIn } from '../../shared/flow/again.ts';
import type { CloudJob } from '../../shared/model/cloud-machine.ts';
import type { Logger } from '../contracts.ts';
import type { KvRepo } from '../store/kv.ts';

/** Between two tries while the jobs it holds only wait. */
export const OWED_PACE = { first: 10_000, max: 120_000 };
const NS = 'cloud.jobs.owed';
const KEY = 'word';
type Row = { why: string; jobs: string[] };

export interface OwedHost {
  kv(): Pick<KvRepo, 'get' | 'set' | 'delete'>;
  now(): number;
  open(): CloudJob[];
  halt(job: CloudJob, why: string): void;
  log(): Pick<Logger, 'warn'>;
}

export class OwedStop {
  private readonly host: OwedHost;
  /** `held`: the jobs open at that word; none while they could not be read, then it holds every job. `kept`: its row stands. */
  private word?: { why: string; held?: Set<string>; tries: number; kept?: true };
  private loaded = false;
  /** Whether a row may stand; one that is left over names only jobs that ended, and does nothing. */
  private row = true;
  private keeping = false;
  constructor(host: OwedHost) { this.host = host; }

  /** Every job given so far stops. Throws the first failure once each had its turn; the word is owed then. */
  all(why: string): void {
    this.loaded = true; // an older word holds nothing that this one does not
    this.word = { why, tries: 0 };
    this.keep();
  }

  /** Right before a new job is saved: that word is not for it. Throws when nobody can tell which jobs it is for. */
  given(): void { this.load(); if (this.word) this.word.held ??= this.ids(); }

  /** Whether this job is to stop and could not be told so yet: nothing of it may go out. */
  has(job: CloudJob): boolean { this.load(); return !!this.word && !job.stopping && (this.word.held?.has(job.id) ?? true); }

  /** Whether anything is owed. */
  get owes(): boolean { return this.word !== undefined; }

  /** Tries again what is owed. */
  retry(): void {
    try { this.load(); this.keep(); } catch (error) { this.host.log().warn('cloud jobs not stopped yet', { error: String(error) }); }
  }

  /** How long a job that waits here stands still before the next try. */
  pause(): number { return againIn(Math.max(1, this.word?.tries ?? 1), OWED_PACE); }

  /** What Autark still owed when it ended. */
  private load(): void {
    if (this.loaded) return;
    const row = this.host.kv().get<Row>(NS, KEY);
    this.loaded = true;
    if (row) this.word = { why: row.why, held: new Set(row.jobs), tries: 0, kept: true };
  }

  private ids(): Set<string> { return new Set(this.host.open().filter((job) => !job.stopping).map((job) => job.id)); }

  private keep(): void {
    const { word } = this;
    if (!word || this.keeping) return; // a stop it keeps can let an idle machine go, whose drop asks again from inside
    this.keeping = true;
    try { this.halted(word); } finally { this.keeping = false; }
  }

  private halted(word: NonNullable<OwedStop['word']>): void {
    word.tries += 1;
    word.held ??= this.ids();
    const failed: unknown[] = [];
    for (const job of this.host.open()) {
      if (this.has(job)) try { this.host.halt(job, word.why); } catch (error) { failed.push(error); }
    }
    if (this.word !== word) return;
    if (failed.length) { this.write(word, word.held); throw failed[0]; }
    this.word = undefined;
    if (this.row) try { this.host.kv().delete(NS, KEY); this.row = false; } catch (error) { this.host.log().warn('owed stop of cloud jobs not removed', { error: String(error) }); }
  }

  private write(word: NonNullable<OwedStop['word']>, held: Set<string>): void {
    if (word.kept) return;
    try { this.host.kv().set(NS, KEY, { why: word.why, jobs: [...held] } satisfies Row, this.host.now()); this.row = true; word.kept = true; } catch (error) {
      this.host.log().warn('owed stop of cloud jobs not stored', { error: String(error) }); // the next try stores it
    }
  }
}
