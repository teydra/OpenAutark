// Moonwalk's logins: which stored login a site gets, and the plain sign-in form that needs no model.
// Owns: the choice by name, and the fields and the button of such a form. Never: sees a value (MoonLogins gives it to the
// hands), and never lets a login without a site onto one that the job itself did not name.

import { isHidden } from './job-text.ts';
import type { MoonAsk, MoonBill, MoonLogins, MoonLook, MoonPage } from './types.ts';

const CHOOSE = 'You choose which stored login fits a site. Answer with its name only, or with "none" when no one clearly fits. At most one.';

/** What the choice of a login stands on. `named`: the sites which the job itself named. */
export interface LoginsOf {
  logins: MoonLogins | null;
  named: ReadonlySet<string>;
  job: string;
  ask: MoonAsk;
  bill: MoonBill[];
  /** One choice per site, also while it still runs. */
  chosen: Map<string, Promise<string[]>>;
}

/**
 * Which of the logins without a site is meant for this one: names and a few words go to the model, never a value, and nothing
 * that the page itself says.
 */
async function pick(logins: MoonLogins, host: string, { job, ask, bill }: LoginsOf): Promise<string[]> {
  const names = logins.open();
  if (!names.length) return [];
  const list = names.map((s) => `${s.name}: ${s.about}`).join('\n');
  const content = `SITE: ${host}\nJOB: ${job}\n\nLOGINS\n${list}`;
  const text = await ask({ role: 'pick-login', system: CHOOSE, messages: [{ role: 'user', content }], max: 30 }, bill);
  const got = names.find((s) => s.name === text.replace(/[^\w-]/g, ''));
  if (!got) return [];
  logins.allow(got.name, host);
  return [got.name];
}

/**
 * The names of the logins for a site: those noted for it, else the one picked out of those without a site, and that only on a
 * site the job itself named. Looked up once per site.
 */
export function loginsFor(host: string, of: LoginsOf): Promise<string[]> {
  if (!of.logins || !host) return Promise.resolve([]);
  const noted = of.logins.noted(host);
  if (noted.length || !of.named.has(host)) return Promise.resolve(noted);
  const known = of.chosen.get(host);
  if (known) return known;
  const picked = pick(of.logins, host, of).catch(() => []);
  of.chosen.set(host, picked);
  return picked;
}

// ---- the plain sign-in form ----

/** Fields for a secret that are no sign-in: a new password, a second one, a code, a card. */
const OTHER_SECRET = /(?<!\p{L})(?:new|choose|create|confirm|repeat|again|cvc|cvv|code|pin|card|neues?|wählen|wiederholen|bestätigen|karte\p{L}*)(?!\p{L})/iu;
const SAYS_SIGN_IN = /(?:sign|log)[ -]?in|log ?on|anmeld|einlogg/i;
const SIGN_IN = /^(?:sign|log) ?in(?!\p{L})|^log ?on(?!\p{L})|^(?:jetzt )?(?:anmelden|einloggen)$/iu;
const GOES_ON = /^(?:continue|weiter|next)$/i;

/** The one empty field for a password, null when there is none, more than one, or one that is no plain sign-in. */
export function passwordField(page: MoonPage): number | null {
  if (page.ask) return null;
  const secret = page.order.filter((n) => isHidden(page, n));
  if (secret.length !== 1 || page.state[secret[0]] !== 'empty, secret') return null;
  return OTHER_SECRET.test(page.names[secret[0]] ?? '') ? null : secret[0];
}

/** The name field before that password and the button after it, null unless both are plain. */
export function signInForm(page: MoonPage, last: MoonLook, pass: number): { user: number; go: number } | null {
  const at = page.order.indexOf(pass);
  const name = (n: number): string => page.names[n] ?? '';
  const free = page.order.slice(0, at).filter((n) => page.kinds[n] === 'field' && (page.state[n] === '""' || page.state[n] === 'empty') && !/search|such/i.test(name(n)));
  const says = [last.head, ...last.lines.filter((l) => l.startsWith('# '))].some((l) => SAYS_SIGN_IN.test(l));
  const go = page.order.slice(at).find((n) => page.kinds[n] === '' && (SIGN_IN.test(name(n)) || (says && GOES_ON.test(name(n)))));
  return free.length === 1 && go !== undefined ? { user: free[0], go } : null;
}
