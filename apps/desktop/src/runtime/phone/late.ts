// What the phone steps say when a step got no answer or its phone went offline (task_cjh2j9p3, task_fcse84jh).
// Owns: those two lines. Never: sends a step.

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
    ? `${why} ${MAY_HAVE_RUN} phone.devices shows whether it is connected.`
    : `${why} phone.devices shows whether it is connected; then I read it again.`;
}

/** What I read when the phone's last socket ended while a step of it waited (task_cjh2j9p3). */
export function phoneGone(acts = true): string {
  return acts
    ? `The phone went offline before it answered this step. ${MAY_HAVE_RUN} phone.devices shows when it is back.`
    : 'The phone went offline before it answered this step. phone.devices shows when it is back; then I read it again.';
}
