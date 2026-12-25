// What a request hears that is refused because this PC and another have not agreed whose they are (pull.ts agree): that they
// see it differently, or that the check did not come through – no answer, a lost link, a failed run. The first stays until a
// CEO settles it, the second is over with the next try; both are refused with the same code.
// Owns: these two sentences and which one holds. Never: whether two devices agree (pull.ts, lists.ts).

import { WorkforceError } from '../../../shared/errors.ts';

/** Why nothing is exchanged with a PC that sees this one's or its own person or role differently. */
export const UNAGREED = 'The two devices do not agree whose they are or who is a CEO. Nothing is exchanged until a CEO\'s device that both know is linked, or a CEO decides it again.';
const NOT_NOW = 'The two devices could not check just now whose they are. Try again in a moment.';

/** The refusal after a run that ended with `error`: only a refusal of one of the two is a disagreement. */
export function notAgreed(error: unknown): WorkforceError {
  return new WorkforceError('forbidden', error instanceof WorkforceError && error.code === 'forbidden' ? UNAGREED : NOT_NOW);
}
