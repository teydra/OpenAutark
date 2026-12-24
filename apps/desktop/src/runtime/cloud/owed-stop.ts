// 2.1.204: a "Stop all" is one word for every cloud job, but each job keeps its stop in a row of its own, and such a save can
// fail (a full disk, a locked database). Until every job given before that word has its stop, the word stays here and is tried
// again, also after a Resume: what waited here at that moment goes out no more, what runs on its machine is watched meanwhile.
// Owns: that word and whom it still holds, in memory; after a restart compose/cloud.ts gives it again. Never: sends or saves.

import { againIn } from '../../shared/flow/again.ts';
import type { CloudJob } from '../../shared/model/cloud-machine.ts';
import type { Logger } from '../contracts.ts';

/** Between two tries while the jobs it holds only wait. */
const PACE = { first: 10_000, max: 120_000 };

export class OwedStop {
  private readonly host: { open(): CloudJob[]; halt(job: CloudJob, why: string): void; log(): Pick<Logger, 'warn'> };
  private word?: { why: string; later: Set<string>; tries: number };
  constructor(host: OwedStop['host']) { this.host = host; }

  /** Every job given so far stops. Throws the first failure once each had its turn; the word is owed then. */
  all(why: string): void {
    this.word = { why, later: new Set(), tries: 0 };
    this.keep();
  }

  /** A job given after that word goes on. */
  given(id: string): void { this.word?.later.add(id); }

  /** Whether this job is to stop and could not be told so yet: nothing of it may go out. */
  has(job: CloudJob): boolean { return !!this.word && !job.stopping && !this.word.later.has(job.id); }

  /** Tries again what is owed. */
  retry(): void {
    if (!this.word) return;
    try { this.keep(); } catch (error) { this.host.log().warn('cloud jobs not stopped yet', { error: String(error) }); }
  }

  /** How long a job that waits here stands still before the next try. */
  pause(): number { return againIn(Math.max(1, this.word?.tries ?? 1), PACE); }

  private keep(): void {
    const { word } = this;
    if (!word) return;
    word.tries += 1;
    const failed: unknown[] = [];
    for (const job of this.host.open()) {
      if (this.has(job)) try { this.host.halt(job, word.why); } catch (error) { failed.push(error); }
    }
    if (failed.length) throw failed[0];
    if (this.word === word) this.word = undefined;
  }
}
