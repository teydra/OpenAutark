// What sign-in.ts keeps of one running sign-in or sign-out, and what of it its caller sees.
// Owns: that shape and the two questions about it. Never: starts or ends a process, or logs a page or a code.

import type { Account } from '../../shared/model/providers.ts';
import type { ReturnPoint } from '../../shared/model/sign-in-return.ts';
import type { Lease } from '../system/supervisor.ts';
import type { SignInStart, Way } from './sign-in-flows.ts';
import { holdsCode } from './sign-in-url.ts';

export type Action = 'login' | 'logout';

/**
 * A running sign-in or sign-out process; `url`/`printed`: a headless sign-in's page and when it printed it (or ended);
 * `way`: how it runs, `asked`: how it was asked for (a CLI without `returns` runs with a code); `device`: who asked last;
 * `inside`: that is the phone this runtime runs in – its browser reaches the CLI's own listener, so the app must not listen there;
 * `code`/`paste` (B-091): an away sign-in's one-time code, its page's code goes to stdin; `point` (2.1.110): where its page
 * returns to, `handed`: the page's answer went to the CLI – once –, `taken`: the CLI said whether it is signed in, `refusal`: why not;
 * `ended`: the process ended and its account check is done; `wait`: starts a headless sign-in's stop timer over;
 * `device`: who asked for it last; `devices`: every one that took part (undefined: this PC); `left`: those of them whose
 * person closed the sheet; `pasted`: a code was written to it;
 * `stopped`: why this app ended it ('cancelled', or the stop timer's words).
 */
export interface Running { lease: Lease; action: Action; url?: string; printed?: Promise<void>; way: Way; asked?: Way; device?: string; devices: Set<string | undefined>; left?: Set<string | undefined>; inside?: boolean; code?: string; paste?: true; pasted?: true; point?: ReturnPoint; handed?: Promise<void>; taken?: boolean; refusal?(): string | undefined; ended?: Promise<Account['state'] | undefined>; wait?: () => void; stopped?: string }
export type Shown = Omit<SignInStart, 'started' | 'url'> & { url: string };
/** Whether all the person needs is there: the page, and its code unless the page holds that or hands one out. */
export const complete = ({ url, code, paste, way }: Running): boolean => url !== undefined && (way !== 'code' || paste === true || code !== undefined || holdsCode(url));
/** The running sign-in as its caller sees it (nothing before its page came). */
export const shownOf = ({ url, code, paste, way, inside }: Running): Shown | undefined => {
  if (!url) return undefined;
  if (way === 'returns') return { url, ...(inside ? { confirm: true } : { returns: true }) };
  if (way === 'code' && holdsCode(url)) return { url, confirm: true };
  return { url, ...(code ? { code } : {}), ...(paste ? { paste } : {}) };
};
