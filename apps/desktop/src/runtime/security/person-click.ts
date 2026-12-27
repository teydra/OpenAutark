// What only the person's own click opens, whatever the mode and its switches say (22.12.2026, task 3.1.44). One thing so far:
// paid use (`routing.allowPaidFallback`). While it is off, that "off" is the person's no to spending – the lock of
// accounts/paid-lock.ts –, so no agent switches it on: not by `wf settings.update`, not by settings.change, not in Trust AI
// mode, where every other setting is an agent's to change. The click stays easy: the agent's call becomes a request with
// "Allow paid use" and "No" (tasks/approval-todo.ts), and that click switches it on by itself – there is no "Always", and
// neither Trust AI mode nor an open switch answers it. The request says exactly what the call does, so the call holds
// nothing else (rpc-needs.ts settingsNeed 'mixed'). Off is every agent's to say, and with paid use on nothing here applies.
// The credits mark of a key, the other way round the lock, is refused where it is set (rpc/handlers/providers.ts).
// 23.12.2026: an agent in Trust AI mode uses Autark's own app on its second screen (docs/PHONE_SECOND_SCREEN.md), and its taps look
// like a finger to the app. So a yes to paid use counts only from the app on the phone's own screen; the app marks the others (`aside`).
// 26.12.2026: on the phone's own screen an agent and the person take turns. After the agent's step a finger on the glass counts at once.
// During the step, or for ten seconds afterwards without a clear touch (TalkBack, a mouse, a mirrored phone), the app may ask for another
// tap (`agentTap`; the phone's app knows it, LastTap.java, and for a press over ADB the PC that sent it).
// Owns: the click's rule, its words for the agent and what it does. Never: makes, holds or ends a request (service.ts).

import type { ClientScope } from '../../shared/api/protocol.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { ApprovalAnswer } from '../../shared/model/security-settings.ts';
import { paidAllowed } from '../accounts/paid-lock.ts';
import type { SettingsService } from '../contracts.ts';
import type { ClickNeed } from './rpc-needs.ts';

/** The one call that asks for it. */
const PAID_CALL = 'settings.update {"routing":{"allowPaidFallback":true}}';

/** What the request calls the step. */
export const PAID_STEP = 'Switch on paid use';

/** What the agent hears once it is done, by the click or another way. */
export const PAID_ON = 'I do not send the setting again; I go on with what waited for it, unless that is done or no longer needed.';

/** What a yes from the app on another display hears; the person reads it as well as an agent. */
export const ASIDE_CLICK = 'Paid use is switched on by the person\'s own tap: in Autark on the phone\'s own screen, or on a PC. Nothing was changed.';

/** True for a call of the phone's app while it was on another display than the phone's own (shared/api/protocol.ts). */
export const asideScope = (scope: ClientScope | undefined): boolean => (scope?.kind === 'device' || scope?.kind === 'person') && scope.aside === true;

/** What a yes hears that came right after an agent's step on the same screen; the person reads it, and it says what to do. */
export const AGENT_TAP = 'Autark could not tell whether you or an agent tapped. Nothing was changed. Try again 10 seconds after the agent stops, or use your PC.';

/** AGENT_TAP for a call of the phone's app right after an agent's step there (shared/api/protocol.ts `agentTap`); undefined beside the phone's own screen, where a second tap would not help. */
export const tapAgain = (scope: ClientScope | undefined): string | undefined =>
  (scope?.kind === 'device' || scope?.kind === 'person') && scope.agentTap === true && !asideScope(scope) ? AGENT_TAP : undefined;

/** Why a tap in the phone's app is not taken as the person's own click; undefined when it is, and for every other caller. */
export const tapRefusal = (scope: ClientScope | undefined): string | undefined => asideScope(scope) ? ASIDE_CLICK : tapAgain(scope);

/** What a declared click still needs now: nothing once paid use is on. */
export function clickDue(click: ClickNeed | undefined, settings: Pick<SettingsService, 'get'> | undefined): ClickNeed | undefined {
  return click && !paidAllowed(settings) ? click : undefined;
}

/** Why a call cannot become the person's one click; undefined when it can. `asks`: there is an agent the app can ask them for. */
export function clickRefusal(click: ClickNeed, asks: boolean, name: string): string | undefined {
  if (click === 'mixed') return `Paid use is off, and only ${name} switches it on, by a question of its own: I send ${PAID_CALL} with nothing else in it, the app puts it to ${name} for one click, and the rest goes in a second call. This call changed nothing.`;
  if (!asks) return `Paid use is off, and only ${name} switches it on. This call names no agent, so there is nobody the app could ask ${name} for. When an agent makes it from its own turn (${PAID_CALL}), the app asks ${name}, and their click "Allow paid use" does it.`;
  return undefined;
}

/** Throws unless this answer may settle a request for the person's click: "once" or "No", a yes only from the person themselves. */
export function checkClickAnswer(answer: ApprovalAnswer, scope: ClientScope | undefined, isPerson: (scope: ClientScope) => boolean): void {
  if (answer === 'decline') return;
  if (answer !== 'once') throw new WorkforceError('bad_request', 'Paid use is switched on with "Allow paid use"; this request has no "Always".');
  const refused = tapRefusal(scope);
  if (refused) throw new WorkforceError('forbidden', refused);
  if (scope && !isPerson(scope)) throw new WorkforceError('forbidden', 'Paid use is switched on by the person whose Autark this is.');
}

/** The click itself. */
export function allowPaidUse(settings: Pick<SettingsService, 'update'>): void {
  settings.update({ routing: { allowPaidFallback: true } } as Parameters<SettingsService['update']>[0]);
}
