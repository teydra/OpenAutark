// The code a new device shows, typed on the device that lets it in (requests.ts decide and onWait; join.ts wait has the other
// side). The first four digits are the exchange's own code: each side works it out from both devices' keys, so they are equal
// only when these two talk to each other. A new device that knew no company key (nine typed digits) shows four more, made by
// itself and told to nobody: this side answers with a MAC over the ones typed, and the new device goes on only when it is
// right. So each of the two hears from its person, and from nobody else, that it is the other one.
// Wrong last four are typed again: the new device says so (`again`) and the row shows once more. For the person it is one count, kept
// here: three wrong codes per request, first or last four. The new device keeps its own count of the wrong answers, three as well,
// and believes no number of the other side. Each answer belongs to one try, so a lost or repeated message costs none.
// Owns: reading, counting and answering the typed code, and its sentences. Never: accepts or ends a request itself.

import { WorkforceError } from '../../shared/errors.ts';
import { codeDigits } from '../../shared/model/remote.ts';
import { sas } from '../../shared/link/index.ts';
import type { Outgoing } from './join-parts.ts';
import type { PairRequest } from './request-types.ts';

/** Wrong codes one request takes, whoever types them. */
export const CODE_TRIES = 3;
export const WRONG_CODES = 'The code was typed wrong three times. Ask again.';
/** An older device of the company decides for this one and sends no code. */
export const typeItThereText = (holder: string): string => `Type the code on ${holder}, or update this device.`;
export const typeItText = (device: string): string => `Type the code ${device} shows.`;
/** The new device's reason when the digits it made itself were not the ones typed. What the other device did then, it cannot know. */
export const LAST_DIGITS_WRONG =
  'The other device did not have the right code, so nothing was added here. Look in Settings › Devices on your other device and remove any device you do not know. Then ask again, best with the QR code.';
/** The new device's reason when it shows four digits and eight were typed. */
export const ONLY_FOUR = 'More digits were typed than this device shows. Ask again and type only its 4 digits.';

/** The digits typed for `request`. A missing code or a wrong length is refused and costs no try. */
export function typedFor(request: PairRequest, typed: string | undefined, holder: string, relayed: boolean): string {
  if (typed === undefined) throw new WorkforceError('conflict', relayed ? typeItThereText(holder) : typeItText(request.label));
  const digits = codeDigits(typed);
  if (request.digits === 8 && digits.length !== 8) throw new WorkforceError('bad_request', `${request.label} shows 8 digits. Type all of them.`);
  if (digits.length !== 4 && digits.length !== 8) throw new WorkforceError('bad_request', `Type the 4 or 8 digits ${request.label} shows.`);
  return digits;
}

/** Goes on only when the first four are the exchange's own, and keeps the last four for typedAnswer. Else it counts and throws; `wrong` hears the tries left and ends the request at none. */
export function compareTyped(request: PairRequest, digits: string, wrong: (left: number) => void): void {
  if (digits.slice(0, 4) === request.code) {
    request.lastTyped = digits.slice(4) || undefined;
    if (request.lastTyped) request.tries = (request.tries ?? 0) + 1;
    return;
  }
  const left = CODE_TRIES - (request.wrong = (request.wrong ?? 0) + 1);
  wrong(left);
  if (left > 0) throw new WorkforceError('forbidden', `That is not the code ${request.label} shows. ${left === 1 ? '1 try' : `${left} tries`} left.`);
  throw new WorkforceError('forbidden', `That was the third wrong code, so ${request.label} was declined. Ask again there.`);
}

/** The answer over the last four of try `n`; from the second on the number is in it. */
const typedMac = (key: Uint8Array, session: string, last: string, n: number) => sas.mac(key, 'remote-typed', session, last, ...(n > 1 ? [n] : []));
/** The new device's word that the last four of try `n` were wrong. */
export const againMac = (key: Uint8Array, session: string, n: number) => sas.mac(key, 'remote-again', session, n);

/** What a new device with eight digits gets after Accept, in place of the grant, until it says that the last four were right. */
export const typedAnswer = async (request: PairRequest) =>
  ({ ok: true as const, status: 'typed', try: request.tries!, typed: await typedMac(request.key!, request.session, request.lastTyped!, request.tries!) });

/** Does `again` say that the last four of the try just answered were wrong? One about another try, or after the proof, says nothing. */
export async function foundWrong(request: PairRequest, again: unknown): Promise<boolean> {
  const n = request.tries;
  return n !== undefined && sas.macOk(await againMac(request.key!, request.session, n), again)
    && request.tries === n && request.stage === 'accepted' && request.lastTyped !== undefined && !request.proved;
}

/**
 * The new device on an answer while its last four are unproven: they were `right`; they were wrong and are typed `again`; the
 * request `ends` (the third wrong answer, a wrong one from a device that numbers no tries, or no such answer at all); or the
 * answer is about another try and says nothing (`old`).
 */
export async function judgeTyped(out: Outgoing, reply: Record<string, unknown>): Promise<'right' | 'again' | 'ends' | 'old'> {
  if (reply.status !== 'typed') return 'ends';
  const n = (out.wrong ?? 0) + 1;
  if (reply.try !== undefined && reply.try !== n) return 'old';
  if (sas.macOk(await typedMac(out.key, out.session, out.mine!, n), reply.typed)) return 'right';
  out.wrong = n;
  return reply.try !== undefined && n < CODE_TRIES ? 'again' : 'ends';
}

/** The third wrong code ended it: the row it was typed in is gone, so this tells the person. */
export const thirdWrong = (device: string) => ({ title: `${device} was declined`, body: 'The code was typed wrong three times. Ask again there.' });
/** The new device ended it after the Accept: the last four were not its own, or the person there cancelled. */
export const endedThere = (device: string) => ({ title: `${device} was not added`, body: 'It ended the request before it was added. If the last 4 digits were typed wrong, ask again there.' });
/** It was accepted with eight digits and never said that the last four were right. */
export const noMoreWord = (device: string) => ({ title: `${device} was not added`, body: 'It did not answer any more. Ask again there.' });
/** It got the company's answer and gave up: stored here, not in there. */
export const notFinished = (device: string) => ({ title: `${device} did not finish joining`, body: 'It is stored here already. If you do not need it, remove it in Settings › Devices.' });
