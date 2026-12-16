// R64 review: one mailbox's login series. Every IMAP login of a mailbox – its tool connection (mailbox.ts), the
// upkeep's tries again and the new-mail watcher (idle.ts) – goes through it, one at a time, so a wrong password costs
// at most LOGIN_BUDGET refused login commands (AUTHENTICATE PLAIN and LOGIN counted apart) before Autark stops trying:
// many providers lock a mailbox or block the address after about five failures. The LOGIN fallback is tried only on
// a series' first refusal; once a method worked, only that one is used. A login that works ends the series. After the
// budget, only apps.reconnect gets one more command (grant), at most once per GRANT_GAP_MS; a changed mail.json entry
// is a new series (connections.ts keys it by the connector's fingerprint).
// Owns: the count, the remembered method, the one-at-a-time order. Never: keeps or logs the password, or logs in by itself.

import { ReconnectNeeded, type MailTarget } from '../types.ts';
import type { ImapClient, LoginMethod, LoginPlan } from './imap.ts';

/** Refused login commands one series may cost. */
export const LOGIN_BUDGET = 4;
/** How often apps.reconnect may try once more after the budget is spent. */
export const GRANT_GAP_MS = 10 * 60_000;

/** The budget is spent: no login reaches the server until mail.json changes or apps.reconnect is granted one more. */
export class LoginsSpent extends ReconnectNeeded {
  constructor(message: string) { super(message); this.name = 'LoginsSpent'; }
}

export class LoginSeries {
  private failed = 0;
  private refusals = 0;
  private worked: LoginMethod | undefined;
  private reason = '';
  private granted = Number.NEGATIVE_INFINITY;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;

  constructor(now: () => number = Date.now) { this.now = now; }

  /** Refused login commands so far in this series. */
  get refused(): number { return this.failed; }

  /** One login on `client`, after the one before it ended; credentials are asked only when it may go out. */
  login(client: ImapClient, credentials: MailTarget['login']): Promise<void> {
    const run = this.queue.then(() => this.once(client, credentials));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** apps.reconnect once the budget is spent: one more login command (no fallback), at most once per GRANT_GAP_MS. */
  grant(): void {
    if (this.failed < LOGIN_BUDGET || this.now() - this.granted < GRANT_GAP_MS) return;
    this.granted = this.now();
    this.failed = LOGIN_BUDGET - 1;
  }

  private async once(client: ImapClient, credentials: MailTarget['login']): Promise<void> {
    if (this.failed >= LOGIN_BUDGET) throw new LoginsSpent(this.stopText());
    const { user, password, bearer } = await credentials();
    const plan: LoginPlan = bearer ? { method: 'xoauth2', onRefused: () => { this.failed += 1; } } : {
      ...(this.worked ? { method: this.worked } : {}),
      fallback: !this.worked && this.refusals === 0 && LOGIN_BUDGET - this.failed >= 2,
      onRefused: () => { this.failed += 1; },
    };
    try {
      // A refused sign-in token (expired early, revoked access token) is fetched fresh once and tried once more.
      this.worked = await client.login(user, password, plan).catch(async (error: unknown) => {
        if (!bearer || !(error instanceof ReconnectNeeded) || this.failed >= LOGIN_BUDGET || !client.isOpen) throw error;
        return client.login(user, (await credentials(true)).password, plan);
      });
      this.failed = 0;
      this.refusals = 0;
    } catch (error) {
      if (!(error instanceof ReconnectNeeded)) throw error;
      this.refusals += 1;
      this.reason = error.message;
      if (this.failed >= LOGIN_BUDGET) throw new LoginsSpent(this.stopText());
      throw error;
    }
  }

  private stopText(): string {
    const next = this.granted + GRANT_GAP_MS;
    const when = next > this.now() ? ` from ${new Date(next).toTimeString().slice(0, 5)}` : '';
    const why = this.reason.replace(/[.\s]+$/, '') || 'The mail server refused the login';
    return `${why}. Autark stopped after ${LOGIN_BUDGET} refused logins so the provider does not lock the mailbox; apps.reconnect tries once more${when}.`;
  }
}

/** Logs `client` in through the mailbox's series (a target without one – tests – gets a series of its own). */
export function logIn(client: ImapClient, target: MailTarget): Promise<void> {
  return (target.series ?? new LoginSeries()).login(client, (fresh) => target.login(fresh));
}
