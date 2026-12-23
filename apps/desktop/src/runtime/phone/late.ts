// What the phone steps say when a step got no answer, its phone went offline meanwhile (task_cjh2j9p3, task_fcse84jh) or was
// offline before (3.1.40). Owns: those lines. Never: sends a step.

import { WorkforceError } from '../../shared/errors.ts';

/** After a step was sent and no answer came (task_cjh2j9p3, 0.3.28): the PC cannot tell whether the phone ran it, so an
 *  acting step says it may have run and to look before repeating it – a second tap or a second typed text is real. */
const MAY_HAVE_RUN = 'The step was sent, so it may have run: look at the phone with phone.ui_tree or phone.screenshot before repeating it.';

/** What I read when a step got no answer in `ms` (task_fcse84jh, S9 01.12.2026: the link dropped while the app was in
 *  front and the screen on, yet the line guessed "closed by the system, or the screen locked"): a socket of that phone
 *  that ended while the step waited is named as the likely cause; without one, the connection comes first among the guesses.
 *  `acts` (default): the step changes the phone (tap, type, open …) – it was sent, so it may have run (task_cjh2j9p3). */
export function phoneLate(ms: number, dropped: boolean, acts = true): string {
  const s = Math.round(ms / 1000);
  const why = dropped
    ? `The phone did not answer within ${s} s: its connection to this PC dropped while the step waited.`
    : `The phone did not answer within ${s} s: its connection may have dropped, or the system closed the app, or the screen is locked.`;
  return acts
    ? `${why} ${MAY_HAVE_RUN} phone.status shows whether it is connected.`
    : `${why} phone.status shows whether it is connected; then I read it again.`;
}

/** What I read when the phone's last socket ended while a step of it waited (task_cjh2j9p3). */
export function phoneGone(acts = true): string {
  return acts
    ? `The phone went offline before it answered this step. ${MAY_HAVE_RUN} phone.status shows when it is back.`
    : 'The phone went offline before it answered this step. phone.status shows when it is back; then I read it again.';
}

/** The refusal of a step whose phone (`serial`, else any) is not attached now. "without a device": naming the phone there asks
 *  that phone itself and ends in this line again. */
export function phoneAway(serial?: string): WorkforceError {
  return new WorkforceError(serial ? 'not_found' : 'unavailable', `${serial ? `Phone ${serial} is not` : 'No phone is'} connected through the Autark app right now; phone.status without a device says since when and what brings it back. The step was not sent.`);
}
