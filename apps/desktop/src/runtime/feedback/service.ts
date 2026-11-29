// Owns: what only the runtime of a window knows about feedback – whether this build can send (`status`: a receiver shipped in
// resources/feedback/receiver.json) and whether this PC holds the team's key, the window's own part of a report it seals itself
// (`context`: its words with the vault's values blacked out, the runtime log's last warnings, this company's folder), the
// team side on the PC holding the team's key (inbox.ts, setup.ts), and the feedback log line at start (B-085).
// Einfach-Runde 29.11.2026: feedback goes one way – each device writes its own row straight into the team's mailbox; an agent
// through its tool (report.ts). This service no longer creates, keeps, lists, sends, dismisses or resends reports: there is no
// runtime-kept report list and no timer (the page's outbox is the only place a report waits).
// Never: opens an issue form, publishes anything, claims delivery, polls, or logs a report's text.

import { openSync, readSync, closeSync, statSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import type { FeedbackApi } from '../rpc/extras.ts';
import type { FeedbackContext, FeedbackSetupResult, FeedbackStatus } from '../../shared/model/feedback-delivery.ts';
import { FIRST_FOLDER } from '../../shared/model/companies.ts';
import { redactText } from '../../shared/secrets/redact-text.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { DropReason } from './drop.ts';
import { FeedbackInbox } from './inbox.ts';
import { readReceiver, receiverPath, type ReceiverConfig } from './receiver.ts';
import { setupReceiver, type SetupInput } from './setup.ts';

/** Why a send may go by itself later; 'refused' and 'not_set_up' wait for a person. */
const PASSING: readonly DropReason[] = ['offline', 'timeout', 'server'];

/** This company's data folder on this PC: 'first' (the app's own folder) or its id ('company-2'); undefined without companies (tests, headless). */
export function companySlot(s: Pick<RuntimeServices, 'host' | 'paths'>): string | undefined {
  const info = s.host.app.companies;
  if (!info) return undefined;
  return path.resolve(s.paths.data) === path.resolve(info.first) ? FIRST_FOLDER : path.basename(s.paths.data);
}

/**
 * True when this company runs in Trust AI mode – the only mode with feedback.report; unreadable counts as not.
 */
export function feedbackOpen(services: Pick<RuntimeServices, 'security'>): boolean {
  try { return services.security?.current().mode === 'trust'; } catch { return false; }
}

/** A failed send that may go later (no connection, no answer in time, a server error). */
export function passing(error: unknown): boolean {
  return error instanceof WorkforceError && PASSING.includes(error.details?.reason as DropReason);
}

/** Delay of the start's one inbox fetch (receiving PCs only), so it does not compete with the start itself. */
export const START_FETCH_DELAY_MS = 15_000;

export interface FeedbackDeps {
  services: () => RuntimeServices;
  /** The receiver (tests); default resources/feedback/receiver.json. `null`: sending is not set up. */
  receiver?: ReceiverConfig | null;
  fetch?: typeof globalThis.fetch;
  /** Google's endpoints for the team inbox (tests). */
  firestore?: string;
  tokenUrl?: string;
}

export class FeedbackService implements FeedbackApi {
  private readonly deps: FeedbackDeps;
  /** The team inbox (owner only, RPC feedback.inbox*); empty on every PC without the team's key. */
  readonly inbox: FeedbackInbox;

  constructor(deps: FeedbackDeps) {
    this.deps = deps;
    this.inbox = new FeedbackInbox({ services: deps.services, fetch: deps.fetch, firestore: deps.firestore, tokenUrl: deps.tokenUrl });
  }

  /** Once at app start: one line whether this build can send; shortly after, on the team's PC, the inbox is fetched once (no timer after it). */
  start(): void {
    const s = this.deps.services();
    const receiver = this.receiver(s);
    if (receiver) s.log.info('feedback sending set up', { project: receiver.project });
    else s.log.warn('feedback sending not set up: this build sends no feedback', { receiverFile: receiverPath(s) });
    const timer = setTimeout(() => {
      if (!this.inbox.receiving()) return;
      this.inbox.fetch().catch((error: unknown) => this.deps.services().log.warn('feedback inbox fetch failed', { error: error instanceof Error ? error.message : String(error) }));
    }, START_FETCH_DELAY_MS);
    timer.unref?.();
  }

  /** wf feedback setup (owner only). */
  setup(input: SetupInput): Promise<FeedbackSetupResult> {
    return setupReceiver(this.deps.services(), input);
  }

  /** Whether sending is set up in this build (a receiver is shipped) and whether this PC holds the team key; never a network call. */
  status(): FeedbackStatus {
    return { sending: Boolean(this.receiver(this.deps.services())), receiving: this.inbox.receiving() };
  }

  /** Owner 24.11.2026: what only this runtime adds to a report the window seals itself; nothing is saved or sent. */
  context(text: string): FeedbackContext {
    const s = this.deps.services();
    const company = companySlot(s);
    const diagnostics = this.diagnostics(s);
    return { text: this.redact(s, text), ...(diagnostics ? { diagnostics } : {}), ...(company ? { company } : {}) };
  }

  /** The team's receiver this build sends to (undefined = sending is not set up). */
  private receiver(s: RuntimeServices): ReceiverConfig | undefined {
    return this.deps.receiver === undefined ? readReceiver(s) : this.deps.receiver ?? undefined;
  }

  private redact(s: RuntimeServices, value: string): string {
    let out = value;
    try { out = s.secrets.redact(out); } catch { /* pattern redaction still runs */ }
    return redactText(out);
  }

  /** Last warnings/errors of the runtime log (message + error text only), redacted. */
  private diagnostics(s: RuntimeServices): string | undefined {
    const file = path.join(s.paths.logs, 'runtime.log');
    let tail: string;
    try {
      const size = statSync(file).size;
      const length = Math.min(size, 64 * 1024);
      const buffer = Buffer.alloc(length);
      const fd = openSync(file, 'r');
      try { readSync(fd, buffer, 0, length, size - length); } finally { closeSync(fd); }
      tail = buffer.toString('utf8');
    } catch {
      return undefined;
    }
    const lines: string[] = [];
    for (const line of tail.split('\n')) {
      let entry: { t?: string; level?: string; msg?: string; data?: { error?: unknown } };
      try { entry = JSON.parse(line); } catch { continue; }
      if (entry.level !== 'warn' && entry.level !== 'error') continue;
      const error = typeof entry.data?.error === 'string' ? `: ${entry.data.error.slice(0, 160)}` : '';
      lines.push(`${entry.t ?? ''} ${entry.level} ${String(entry.msg ?? '').slice(0, 120)}${error}`);
    }
    if (!lines.length) return undefined;
    return this.redact(s, lines.slice(-15).join('\n')).slice(0, 2000);
  }
}
