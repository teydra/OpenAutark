// Why the way of a cloud job (cloud/jobs.ts, hand-over.ts, calls.ts) breaks off: each reason is an error of its own, because it can come out of any wait.
// Owns: these reasons. Never: what follows from one – that is the loop's (jobs.ts one, toItsEnd).

import type { JobWhy } from '../../shared/model/cloud-machine.ts';

/** The app closes, or the machine is gone from here: the loop ends without a word. */
export class Closed extends Error {}
/** The machine left a message unanswered, twice; or it could not be sent, while looks got through and found no answer: then with the reason. */
export class Silent extends Error {}
/** The job is to stop: nothing more goes out for it but the cancel. */
export class Halted extends Error {}
/** A waiting job is no longer this machine's: another one takes it. */
export class Moved extends Error {}
/** The plan was switched off while a job is handed over: nothing more goes out, but what did may have arrived. */
export class SwitchedOff extends Error {}
/** A job's row could not be kept here. It says nothing about the job: its loop takes it up again after a while. */
export class Unkept extends Error {}
/** The machine, or its silence about the job's own files, says that this job is over. */
export class JobOver extends Error {
  readonly why: JobWhy; readonly detail?: string;
  constructor(why: JobWhy, detail?: string) { super(why); this.why = why; this.detail = detail; }
}

export const ignoreSilence = (error: unknown): undefined => { if (!(error instanceof Silent)) throw error; return undefined; };
