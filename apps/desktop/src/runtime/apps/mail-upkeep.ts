// Mailbox upkeep of the connectors service: a connected mailbox is held open so its IDLE watcher reports
// new mail; a server that cannot be reached is tried again after againIn(tries, PACE.work) – 1 min, doubling up to 30 min; a
// mailbox's servers are its entry's, else looked up once from its address (autoconfig).
// Einfach-Runde 29.11.2026: one waiting rule (shared/flow/again.ts).
// R64 (04.12.2026: one refused login left a mailbox in 'signin' for good while the same password worked): a refused
// login – when holding it or in an agent's call – is tried again LOGIN_RETRIES times (1, 2, 4 min) before the connector
// says 'signin' with the server's reason; a success on the way forgets the refusals. Review: the mailbox's login series
// (mail/login-series.ts) caps the refused login commands at 4 – its LoginsSpent ends the tries at once.
// Owns: holding, the retry timers, the servers cache, the new-mail notice. Never: sets a connector's
// status itself (needsSignIn does), connects outside connections.use, logs a password or the server's text, or polls.

import { WorkforceError } from '../../shared/errors.ts';
import type { MailServer } from '../../shared/model/apps.ts';
import type { Logger } from '../contracts.ts';
import type { Timers } from '../../shared/flow/timers.ts';
import type { AppConnections, NewMailInfo } from './connections.ts';
import type { MailAutoconfig } from './deps.ts';
import { clip } from './texts.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';
import { McpAuthRequired, McpTransportError, ReconnectNeeded, type Connector } from './types.ts';
import { LoginsSpent } from './mail/login-series.ts';

type Servers = { imap: MailServer; smtp: MailServer; user?: string };

/** How often a refused mailbox login is tried again before the connector says 'signin'. */
export const LOGIN_RETRIES = 3;

export interface MailUpkeepDeps {
  timers: Timers;
  connections: Pick<AppConnections, 'use' | 'close'>;
  stopped(): boolean;
  /** The connector while it is on and connected. */
  connected(id: string): Connector | undefined;
  /** The mailbox refused its login `tries` times: the connector says 'signin' with `reason`. */
  needsSignIn(id: string, reason: string, tries: number): void;
  /** Keeps a background promise until it ends (the service's idle()). */
  track(work: Promise<unknown>): void;
  autoconfig?: (address: string) => Promise<MailAutoconfig | undefined>;
  onNewMail?: (appId: string, info: NewMailInfo) => void;
  log?: Logger;
}

/** One mailbox's open try again: `tries` an unreachable server, `refusals` a refused login. */
interface Retry { handle?: unknown; tries: number; refusals: number }

export class MailUpkeep {
  private readonly d: MailUpkeepDeps;
  private readonly retries = new Map<string, Retry>();
  private readonly found = new Map<string, Servers>();

  constructor(deps: MailUpkeepDeps) { this.d = deps; }

  /** New mail in a connected mailbox wakes its agent. */
  notice(id: string, info: NewMailInfo): void {
    if (this.d.stopped() || this.d.connected(id)?.transport !== 'mail') return;
    this.d.onNewMail?.(id, info);
  }

  /** Opens a connected mailbox so its IDLE watcher reports new mail; an unreachable server is tried again by timer. */
  hold(id: string): void {
    const pending = this.retries.get(id);
    if (pending?.handle !== undefined) { this.d.timers.clear(pending.handle); pending.handle = undefined; }
    const connector = this.d.connected(id);
    if (this.d.stopped() || connector?.transport !== 'mail' || !this.d.onNewMail) return;
    this.open(id, connector);
  }

  /**
   * The mailbox refused a login (here or in an agent's call): tried again after 1, 2, 4 min; after LOGIN_RETRIES
   * tries again – or once its login series spent its budget (LoginsSpent) – the connector says 'signin'. A try again
   * already set stays the one.
   */
  refused(id: string, error: Error): void {
    if (this.d.stopped() || this.d.connected(id)?.transport !== 'mail') return;
    const entry = this.retries.get(id) ?? { tries: 0, refusals: 0 };
    const spent = error instanceof LoginsSpent; // the series' budget of refused logins is used up: no try again helps
    if (entry.handle !== undefined && !spent) return;
    entry.refusals += 1;
    if (spent || entry.refusals > LOGIN_RETRIES) {
      if (entry.handle !== undefined) this.d.timers.clear(entry.handle);
      this.retries.delete(id);
      this.d.log?.warn('mailbox login refused, needs a sign-in', { appId: id, tries: entry.refusals });
      this.d.needsSignIn(id, clip(error.message), entry.refusals);
      return;
    }
    this.d.log?.warn('mailbox login refused, trying again', { appId: id, tries: entry.refusals });
    entry.handle = this.d.timers.set(() => { entry.handle = undefined; this.probe(id); }, againIn(entry.refusals, PACE.work));
    this.retries.set(id, entry);
  }

  /** The connector left or was changed: its retry ends. */
  forget(id: string): void {
    const retry = this.retries.get(id);
    if (retry?.handle !== undefined) this.d.timers.clear(retry.handle);
    this.retries.delete(id);
  }

  stop(): void {
    for (const id of [...this.retries.keys()]) this.forget(id);
  }

  /** A mailbox's servers: its entry's, else looked up once from the address. */
  async serversOf(connector: Connector): Promise<Servers> {
    const mail = connector.mail;
    if (!mail) throw new WorkforceError('bad_request', 'The mailbox has no address.');
    if (mail.imap && mail.smtp) return { imap: mail.imap, smtp: mail.smtp };
    let servers = this.found.get(mail.address);
    if (!servers) {
      const looked = await this.d.autoconfig?.(mail.address);
      if (looked && 'unsupported' in looked) throw new WorkforceError('bad_request', clip(looked.unsupported));
      if (!looked) throw new WorkforceError('not_found', `The mail servers of ${mail.address} were not found – put "imap" and "smtp" into mail.json.`);
      servers = looked;
      this.found.set(mail.address, servers);
    }
    return { imap: mail.imap ?? servers.imap, smtp: mail.smtp ?? servers.smtp, ...(servers.user ? { user: servers.user } : {}) };
  }

  /** A refused login's try again: a fresh login, whether or not new mail is watched. */
  private probe(id: string): void {
    const connector = this.d.connected(id);
    if (this.d.stopped() || connector?.transport !== 'mail') return;
    this.open(id, connector);
  }

  private open(id: string, connector: Connector): void {
    this.d.track(this.d.connections.use(connector, async () => undefined).then(() => { this.retries.delete(id); }, async (error: unknown) => {
      await this.d.connections.close(id);
      if (error instanceof ReconnectNeeded || error instanceof McpAuthRequired) {
        if (this.d.connected(id) === connector) this.refused(id, error);
        return;
      }
      if (error instanceof McpTransportError) this.retry(id);
      this.d.log?.warn('mailbox was not opened', { appId: id, error: error instanceof Error ? error.name : 'error' });
    }));
  }

  private retry(id: string): void {
    if (this.d.stopped()) return;
    const entry = this.retries.get(id) ?? { tries: 0, refusals: 0 };
    if (entry.handle !== undefined) this.d.timers.clear(entry.handle);
    entry.tries += 1;
    entry.handle = this.d.timers.set(() => { entry.handle = undefined; this.hold(id); }, againIn(entry.tries, PACE.work));
    this.retries.set(id, entry);
  }
}
