// The plain words of a refusal the model reads (what a held, declined or waiting step answers with), and the first line
// of the result of a step that was held and then ran. Split from service.ts,
// whose own limit is 450 lines; service.ts exports them again, so callers keep their imports.
// Owns: these texts. Never: decides, holds or waits (service.ts).

import type { SecuritySwitch } from '../../shared/model/security-settings.ts';
import { SECURITY_LABELS } from '../../shared/model/security-settings.ts';
import { answerWords } from '../../shared/text/permission-words.ts';
import type { StoredRequest } from './approvals.ts';

/**
 * The first words of every refusal the model reads (Andrea Griffiths' test 25.11.2026: after a declined command the agent
 * still reported "done"): nothing of the step ran, whatever the engine's own wording around it says.
 */
export const BLOCKED = 'BLOCKED – not executed.';

/**
 * A step Secure mode holds: the reason, with where to change it – the one text every held, declined and waiting answer uses
 * (service.ts reasonFor). 09.12.2026 (a tester's real Codex run: 0 of 4 held answers named Secure mode, and one translated
 * the path into an invented "Einstellungen › Sicherheit"): the answer says "Secure mode" in those words and the labels stay
 * the app's English ones, whatever language the answer is in. 11.12.2026 (a tester's real Haiku run): the answer text itself
 * carries the place – only the request card did, so the agent never named it – and after "No" it carries the reason too; "for good"
 * keeps an open request the way for this one step (09.12.2026 a first-day user was sent to Settings while the ask stood open).
 */
export function secureReasonText(capability: SecuritySwitch, name: string): string {
  return `Why: Secure mode holds "${SECURITY_LABELS[capability]}" until ${name} allows it, not a limit of mine; Trust AI mode does not close it. Unless this chat already says so, my answer tells ${name} once, in plain words, that Secure mode is why (the words "Secure mode"), with where to change it for good: Settings › Security (Trust AI, or this one switch). Those names stay in English, exactly as the app shows them, also when I write in another language.`;
}

/** The same reason a second time in a chat in this turn: a short reference, not the sentence again (the person was told above). */
export function secureAgainText(capability: SecuritySwitch): string {
  return `Held by Secure mode again ("${SECURITY_LABELS[capability]}") – same as above.`;
}

/** What every refusal ends with: a step that did not run is never reported as done. */
export function neverReportDone(name: string): string {
  return `Nothing of this step happened. I must not report it, or the work that needed it, as done: my answer tells ${name} plainly that it was blocked and what is still missing because of it.`;
}

/** The person declined the step (at once or after the call gave up waiting). */
export function declinedText(summary: string, name: string, secureReason?: string): string {
  return `${BLOCKED} ${name} declined "${summary}". ${secureReason ? `${secureReason} ` : ''}${neverReportDone(name)} Then I go on with what is still open, without working around it.`;
}

/**
 * The call gave up waiting. A job-kind request stays only while this turn runs (10.12.2026: old asks no longer wait under
 * "Needs you" for a job that is over); any other stays after it (16.12.2026, approvals.ts header): a tap in the morning wakes
 * me and the same step goes through.
 */
export function waitingText(request: StoredRequest, name: string, pc: string, secureReason?: string): string {
  const once = answerWords(request, 'once');
  const stays = !request.job && !request.noLateGrant;
  const after = stays
    ? `The request stays in ${name}'s to-dos, also after my turn – when they tap "${once}", I'm woken and the same step goes through.`
    : `The request stays in ${name}'s to-dos while I keep working in this turn – if they tap "${once}" meanwhile, I'm woken and the same step goes through – and it ends with my turn.`;
  const line = stays ? `that it goes on once ${name} taps "${once}" in their to-dos` : `that I do it when ${name} says yes (the app then asks once more)`;
  const closed = request.click ? `Paid use is off and only ${name} switches it on` : `${SECURITY_LABELS[request.capability]} is closed on ${pc}`;
  return `${BLOCKED} ${secureReason ? `${secureReason} ` : ''}${closed}, so the app asked ${name} for "${request.summary}". ${name} has not answered yet. ${after} This step did not run and I never report it as done. I work on what is open; if my answer still needs this step, it says in one plain line what I could not do and ${line}.`;
}

/**
 * The first line of the result of a step that was held and then allowed (09.12.2026, task 24.1.16: after "Allow once" the
 * agent told the person the command "ran straight away and never waited" – its result had said nothing of the wait). The
 * fact sits here, at its source; no prompt rule has to say it.
 */
export function waitedText(name: string, how: string): string {
  return `This step waited for ${name}'s permission and ran after ${how}.`;
}

/** The same step asked again after a late answer (the call had given up waiting, the "once" waited for the retry). */
export function heldEarlierText(name: string): string {
  return `This step was held for ${name}'s permission earlier; ${name} clicked "Allow once", so it ran now.`;
}
