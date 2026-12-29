// The terms on a phone or in a browser (2.1.118): asked once per person, on whichever device comes first. The page asks the
// PC it is linked to whose phone this is and which terms that person accepted, with the first call of every connection, so
// the answer is here before the company is. It asks only when a PC says that nobody accepted: without a PC, or with one
// that cannot tell, it neither asks nor blocks. The answer stays on this phone ('wf.terms' in localStorage): the next start
// covers at once instead of showing the company first, and an Accept made while the PC is away goes to it with the next
// connection. A phone that began without a company asked for them there: the app keeps that answer, and the first company
// hears of it instead of asking again.
// Owns: that mark and when a phone asks. Never: the card (onboarding/TermsCard.tsx), or accepting for anyone but the person
// whose phone this is (the PC decides who that is: rpc/handlers/terms.ts).

import type { TermsState } from '../../shared/model/terms.ts';
import { TERMS_VERSION } from '../../shared/model/terms.ts';
import type { MarkStorage } from '../lib/refusal.ts';
import { rpc } from '../lib/rpc.ts';
import { termsAsked, WINDOW_FRONT, type TermsFront } from '../onboarding/terms-asked.ts';
import { phoneStatus } from './phone-companies.ts';

export const TERMS_KEY = 'wf.terms';

/** Whose phone the PC said this is, and the terms they accepted (0: none yet). */
interface TermsMark { person: string; version: number }

export interface PhoneTermsDeps {
  state(): Promise<TermsState>;
  accept(version: number): Promise<unknown>;
  /** Each connection to a PC. */
  onOpen(fn: () => void): () => void;
  front: TermsFront;
  storage: MarkStorage | null;
  /** The terms accepted on this phone before it had a company (0: none). */
  here?(): number;
}

function readMark(storage: MarkStorage | null): TermsMark | undefined {
  try {
    const { person, version } = JSON.parse(storage?.getItem(TERMS_KEY) ?? '{}') as Partial<TermsMark>;
    return typeof person === 'string' && Number.isSafeInteger(version) ? { person, version: version! } : undefined;
  } catch { return undefined; }
}

export function phoneTerms(deps: PhoneTermsDeps): { accept(): void; stop(): void } {
  let mark = readMark(deps.storage);
  const show = () => { termsAsked.value = mark !== undefined && mark.version < TERMS_VERSION; };
  const keep = (next: TermsMark) => {
    mark = next;
    try { deps.storage?.setItem(TERMS_KEY, JSON.stringify(next)); } catch { /* storage blocked: this page only */ }
    show();
  };
  const read = async (): Promise<void> => {
    const { person, version = 0 } = await deps.state();
    if (person === undefined) return; // this PC cannot tell
    if (mark?.person === person && mark.version > version) await deps.accept(mark.version); // accepted here while no PC heard it
    else {
      const here = mark === undefined || mark.person === person ? deps.here?.() ?? 0 : 0; // another person's Accept is not theirs
      keep({ person, version: Math.max(version, here) });
      if (here > version) await deps.accept(here);
    }
  };
  const check = () => { read().catch(() => undefined); }; // an older PC, or the link went: the next connection asks again
  show();
  const stops = [deps.onOpen(check), deps.front.on(() => { if (termsAsked.peek()) check(); })];
  return {
    accept: () => { if (mark) { keep({ ...mark, version: TERMS_VERSION }); deps.accept(TERMS_VERSION).catch(() => undefined); } },
    stop: () => { for (const stop of stops) stop(); },
  };
}

let phone: ReturnType<typeof phoneTerms> | undefined;

/** Called once at the start of a phone's page, before anything else asks the PC (main.tsx). */
export function startPhoneTerms(): void {
  let storage: MarkStorage | null = null;
  try { storage = localStorage; } catch { /* blocked */ }
  phone = phoneTerms({
    state: () => rpc.call('terms.state', undefined), accept: (version) => rpc.call('terms.accept', { version }),
    onOpen: rpc.onOpen, front: WINDOW_FRONT, storage, here: () => phoneStatus.peek()?.termsAccepted ?? 0,
  });
}

/** The person's Accept on this phone: it holds at once, also while the PC is away. */
export const acceptOnPhone = (): void => phone?.accept();
