// The plain words of a refusal the model reads (what a held, declined or waiting step answers with). Split from service.ts,
// whose own limit is 450 lines; service.ts exports them again, so callers keep their imports.
// Owns: these texts. Never: decides, holds or waits (service.ts).

import type { SecuritySwitch } from '../../shared/model/security-settings.ts';
import { SECURITY_LABELS } from '../../shared/model/security-settings.ts';
import { answerWords, type PermissionLang } from '../../shared/text/permission-words.ts';
import type { StoredRequest } from './approvals.ts';

/**
 * The first words of every refusal the model reads (Andrea Griffiths' test 25.11.2026: after a declined command the agent
 * still reported "done"): nothing of the step ran, whatever the engine's own wording around it says.
 */
export const BLOCKED = 'BLOCKED – not executed.';

/**
 * A step Secure mode holds: the reason, and – unless the chat already says so – that the person hears it once (the chat is
 * the memory). 09.12.2026 (a tester's real Codex run: 0 of 4 held answers named Secure mode, and one translated the path
 * into an invented "Einstellungen › Sicherheit"): the answer says "Secure mode" in those words and the labels stay the app's
 * English ones, whatever language the answer is in. A refused step (`asked` false: nothing waits) comes with where to
 * switch; one whose request waits does not: the request card itself carries the reason and the way (tasks/approval-todo.ts
 * approvalNotes), and the answer tells the person to open that request (waitingText; 09.12.2026 a first-day user was sent to
 * Settings while the ask stood open).
 */
export function secureReasonText(capability: SecuritySwitch, name: string, asked = false): string {
  const trust = asked ? 'in Trust AI mode the team does this kind of step alone' : 'Trust AI mode does not close it';
  const rest = asked
    ? 'that Secure mode is why (the words "Secure mode", also when I write in another language)'
    : 'that Secure mode is why (the words "Secure mode"), with where to change it: Settings › Security (Trust AI, or this one switch). Those names stay in English, exactly as the app shows them, also when I write in another language';
  return `Why: Secure mode holds "${SECURITY_LABELS[capability]}" until ${name} allows it, not a limit of mine; ${trust}. Unless this chat already says so, my answer tells ${name} once, in plain words, ${rest}.`;
}

/** What every refusal ends with: a step that did not run is never reported as done. */
export function neverReportDone(name: string): string {
  return `Nothing of this step happened. I must not report it, or the work that needed it, as done: my answer tells ${name} plainly that it was blocked and what is still missing because of it.`;
}

/** The person declined the step (at once or after the call gave up waiting). */
export function declinedText(summary: string, name: string): string {
  return `${BLOCKED} ${name} declined "${summary}". ${neverReportDone(name)} Then I go on with what is still open, without working around it.`;
}

/**
 * The call gave up waiting. The request stays only while this turn runs (an answer meanwhile wakes me and the step goes
 * through); when my turn ends it ends too (10.12.2026: old asks no longer wait under "Needs you" for a job that is over).
 */
export function waitingText(request: StoredRequest, name: string, pc: string, lang: PermissionLang, secureReason?: string): string {
  return `${BLOCKED} ${secureReason ? `${secureReason} ` : ''}${SECURITY_LABELS[request.capability]} is closed on ${pc}, so the app asked ${name} for "${request.summary}". ${name} has not answered yet. The request stays in ${name}'s to-dos while I keep working in this turn – if they tap "${answerWords(request, 'once', lang)}" meanwhile, I'm woken and the same step goes through – and it ends with my turn. This step did not run and I never report it as done. I work on what is open; if my answer still needs this step, it says in one plain line what I could not do and that I do it when ${name} says yes (the app then asks once more).`;
}
