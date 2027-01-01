// Where the time of a Moonwalk job goes, and which model pressed: one log line per answer, and one per press that needed no answer
// (job.ts `quickly`), so that a slow or wrong job can be read afterwards.
// Owns: which numbers and codes of a step are logged. Never: a word of the screen, the job or the answer.

import type { Logger } from '../contracts.ts';
import type { MoonNote } from './job-page.ts';
import { whyCode } from './job-why.ts';
import type { MoonBill, MoonPage } from './types.ts';

/** Takes the job's notes in order (job-state.ts `log`). A step ends with its answer's note, after the answer's commands ran:
 *  `thinking` the answer (`first`: until its first word), `doing` its commands with the wait for what they bring, `person`
 *  the wait for the person's words, `rest` everything else since the step before, above all reading the screen. An answer read while it is written overlaps `doing`.
 *  `help`: why the smarter model answered; `refused`: why commands of the answer did not go (codes of job-why.ts).
 *  `steps`: counted on where one job of the person is worked in several (person-late.ts). */
export function stepTimes(log: Pick<Logger, 'info'>, page: Pick<MoonPage, 'apps' | 'pc'>, steps = { count: 0 }): (note: MoonNote & { t: number }) => void {
  const on = page.pc ? 'pc' : page.apps ? 'phone' : 'browser';
  let since = 0;
  let doing = 0;
  let commands = 0;
  let person = 0;
  let passed = 0; // lines with the number of a thing that were taken for talk and pressed nothing (job-whole.ts)
  let prepared = 0; // of them written for a page before it stood there (ahead.ts), by the model of the step they came with
  const refused = new Set<string>();
  return (note) => {
    if (note.quickly) {
      log.info('moonwalk quick press', { on, model: note.model, asked: note.asked, sure: note.sure, went: false, why: note.model ? whyCode(String(note.quickly)) : 'error' });
      return;
    }
    if (note.quick) {
      log.info('moonwalk quick press', { on, model: note.model, asked: note.asked, sure: note.sure, ms: note.ms, went: !note.why, ...(note.why ? { why: whyCode(String(note.why)) } : {}) });
      since = note.t;
      return;
    }
    if (typeof note.person === 'number') person += note.person;
    if (note.passed) passed += 1;
    if (note.helpless) log.info('moonwalk no help', { on, why: note.code });
    if (typeof note.line === 'string' && note.why) refused.add(whyCode(String(note.why)));
    if (typeof note.line === 'string' && typeof note.ms === 'number') {
      doing += note.ms;
      commands += 1;
      if (note.line.trimStart().startsWith('>')) prepared += 1;
    }
    const call = note.call as MoonBill | undefined;
    if (!call) return;
    for (const why of note.failed as string[] | undefined ?? []) refused.add(whyCode(why));
    if (note.unheard) { // a quick press went before it was there; it ran out beside the next steps and took no time of its own
      log.info('moonwalk answer not needed', { on, model: call.model, thinking: Math.round(call.ms) });
      return;
    }
    const whole = note.t - since;
    const thinking = Math.round(call.ms);
    log.info('moonwalk step', { on, step: ++steps.count, model: call.model, ...(call.by ? { by: call.by } : {}), ...(note.help && call.by ? { help: whyCode(String(note.help)) } : {}), whole, thinking, first: Math.round(call.first), doing, commands, ...(prepared ? { prepared } : {}), ...(passed ? { passed } : {}), ...(person ? { person } : {}), rest: Math.max(0, whole - thinking - doing - person), ...(refused.size ? { refused: [...refused] } : {}) });
    since = note.t;
    doing = 0;
    commands = 0;
    person = 0;
    prepared = 0;
    passed = 0;
    refused.clear();
  };
}
