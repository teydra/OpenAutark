// Where the time of a Moonwalk job goes, and which model pressed: one log line per answer, and one per press that needed no answer
// (job.ts `quickly`), so that a slow or wrong job can be read afterwards.
// Owns: which numbers of a step are logged. Never: a word of the screen, the job or the answer.

import type { Logger } from '../contracts.ts';
import type { MoonNote } from './job-page.ts';
import type { MoonBill, MoonPage } from './types.ts';

/** Takes the job's notes in order (job-state.ts `log`). A step ends with its answer's note, after the answer's commands ran:
 *  `thinking` the answer (`first`: until its first word), `doing` its commands with the wait for what they bring, `rest`
 *  everything else since the step before, above all reading the screen. An answer read while it is written overlaps `doing`. */
export function stepTimes(log: Pick<Logger, 'info'>, page: Pick<MoonPage, 'apps' | 'pc'>): (note: MoonNote & { t: number }) => void {
  const on = page.pc ? 'pc' : page.apps ? 'phone' : 'browser';
  let step = 0;
  let since = 0;
  let doing = 0;
  let commands = 0;
  let prepared = 0; // of them written for a page before it stood there (ahead.ts), by the model of the step they came with
  return (note) => {
    if (note.quickly) {
      log.info('moonwalk quick press', { on, model: note.model, asked: note.asked, sure: note.sure, went: false });
      return;
    }
    if (note.quick) {
      log.info('moonwalk quick press', { on, model: note.model, asked: note.asked, sure: note.sure, ms: note.ms, went: !note.why });
      since = note.t;
      return;
    }
    if (typeof note.line === 'string' && typeof note.ms === 'number') {
      doing += note.ms;
      commands += 1;
      if (note.line.trimStart().startsWith('>')) prepared += 1;
    }
    const call = note.call as MoonBill | undefined;
    if (!call) return;
    const whole = note.t - since;
    const thinking = Math.round(call.ms);
    log.info('moonwalk step', { on, step: ++step, model: call.model, ...(call.by ? { by: call.by } : {}), whole, thinking, first: Math.round(call.first), doing, commands, ...(prepared ? { prepared } : {}), rest: Math.max(0, whole - thinking - doing) });
    since = note.t;
    doing = 0;
    commands = 0;
    prepared = 0;
  };
}
