// The agents' reports that have not gone yet (04.12.2026, owner: "mach es so, dass es dann später wirklich noch einmal
// probiert wird"): a report is one sealed letter, written to <data>/feedback-outbox/<created>_<id>.bin before its first
// try and removed when it is in the mailbox or refused. Without a connection it stays and goes by itself (shared/flow/
// again.ts, PACE.send; again after a restart). The document id is the file's, so sending twice is harmless (drop.ts: 409 =
// it arrived). The person's switch counts at every try: feedback off or Secure mode removes what waits; settings that
// cannot be read keep it and send nothing. Letters older than the mailbox keeps one, and the oldest beyond MAX, go.
// The folder holds only letters this PC cannot open (sealed for the team's key); it is this PC's own (never synced).
// Owns: that folder and its one timer. Never: builds or reads a letter, or asks the person (the gate did before).

import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';
import { feedbackOf, type Feedback } from '../../shared/model/security-settings.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { dropSealed, LETTER_TTL_MS, type DropReason } from './drop.ts';
import type { ReceiverConfig } from './receiver.ts';

export const OUTBOX_DIR = 'feedback-outbox';
/** Letters that wait at most (each up to about 1 MB). */
export const OUTBOX_MAX = 20;
/** Failures that may pass by themselves. */
const PASSING: readonly DropReason[] = ['offline', 'timeout', 'server'];
const NAME = /^(\d+)_([A-Za-z0-9_-]{1,64})\.bin$/;

type Services = Pick<RuntimeServices, 'paths' | 'clock' | 'log'> & Partial<Pick<RuntimeServices, 'security'>>;

const passing = (error: unknown): boolean => error instanceof WorkforceError && PASSING.includes(error.details?.reason as DropReason);

export class FeedbackOutbox {
  private readonly s: Services;
  private config: ReceiverConfig;
  private run?: typeof fetch;
  private timer?: ReturnType<typeof setTimeout>;
  private tries = 0;
  private flushing?: Promise<void>;

  constructor(s: Services, config: ReceiverConfig, run?: typeof fetch) {
    this.s = s;
    this.config = config;
    this.run = run;
  }

  /** The receiver and fetch of the latest caller (a build has one; tests change them). */
  use(config: ReceiverConfig, run?: typeof fetch): void {
    this.config = config;
    this.run = run;
  }

  /** The letters that wait, oldest first. */
  waiting(): Array<{ file: string; at: number; id: string }> {
    let names: string[];
    try { names = readdirSync(this.dir()); } catch { return []; }
    return names.flatMap((name) => {
      const match = NAME.exec(name);
      return match ? [{ file: path.join(this.dir(), name), at: Number(match[1]), id: match[2]! }] : [];
    }).sort((a, b) => a.at - b.at);
  }

  /** Keeps the letter, then tries it: 'sent', or 'queued' when it goes later by itself. A refusal throws and nothing is kept. */
  async send(id: string, sealed: Uint8Array): Promise<'sent' | 'queued'> {
    const file = this.keep(id, sealed);
    try {
      await dropSealed(this.config, id, sealed, this.run, () => this.s.clock.now());
    } catch (error) {
      if (file && passing(error)) { this.arm(); return 'queued'; }
      if (file) rmSync(file, { force: true });
      throw error;
    }
    if (file) rmSync(file, { force: true });
    return 'sent';
  }

  /** At the app's start: what still waits goes after the first pause. */
  start(): void {
    if (this.waiting().length) this.arm();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** One try for every waiting letter (one look at a time); a failure that may pass arms the next one. Never throws. */
  flush(): Promise<void> {
    this.flushing ??= this.tryAll()
      .catch((error: unknown) => this.s.log.warn('waiting feedback not sent', { error: String(error) }))
      .finally(() => { this.flushing = undefined; });
    return this.flushing;
  }

  private async tryAll(): Promise<void> {
    for (const letter of this.waiting()) {
      const allowed = this.allowed();
      if (allowed === undefined) { this.arm(); return; } // not readable now: kept, nothing goes
      if (allowed === 'no' || this.s.clock.now() - letter.at > LETTER_TTL_MS) { rmSync(letter.file, { force: true }); continue; }
      try {
        await dropSealed(this.config, letter.id, readFileSync(letter.file), this.run, () => this.s.clock.now());
        rmSync(letter.file, { force: true });
        this.tries = 0;
        this.s.log.info('waiting feedback sent', { id: letter.id });
      } catch (error) {
        if (passing(error)) { this.arm(); return; }
        rmSync(letter.file, { force: true });
        this.s.log.warn('waiting feedback refused', { id: letter.id, error: error instanceof Error ? error.message : String(error) });
      }
    }
    this.tries = 0;
  }

  private allowed(): Feedback | undefined {
    try { return this.s.security ? feedbackOf(this.s.security.current()) : undefined; } catch { return undefined; }
  }

  private arm(): void {
    if (this.timer) return;
    this.tries += 1;
    this.timer = setTimeout(() => { this.timer = undefined; void this.flush(); }, againIn(this.tries, PACE.send));
    this.timer.unref?.();
  }

  /** Writes the letter whole (undefined: the disk refused – it is then only tried now). */
  private keep(id: string, sealed: Uint8Array): string | undefined {
    const file = path.join(this.dir(), `${this.s.clock.now()}_${id}.bin`);
    try {
      mkdirSync(this.dir(), { recursive: true });
      writeFileSync(`${file}.part`, sealed);
      renameSync(`${file}.part`, file);
      for (const old of this.waiting().slice(0, -OUTBOX_MAX)) rmSync(old.file, { force: true });
      return file;
    } catch (error) {
      this.s.log.warn('feedback not kept for later', { error: String(error) });
      return undefined;
    }
  }

  private dir(): string {
    return path.join(this.s.paths.data, OUTBOX_DIR);
  }
}

const boxes = new WeakMap<object, FeedbackOutbox>();

/** This runtime's one outbox. */
export function feedbackOutbox(s: Services, config: ReceiverConfig, run?: typeof fetch): FeedbackOutbox {
  let box = boxes.get(s.paths);
  if (!box) boxes.set(s.paths, box = new FeedbackOutbox(s, config, run));
  else box.use(config, run);
  return box;
}
