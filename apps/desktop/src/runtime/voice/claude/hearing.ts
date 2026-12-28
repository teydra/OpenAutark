// Claude Code as what hears a dictation spoken at this PC (routing.stt "claude", shared/model/models-uses.ts HEAR_CLAUDE). It is unofficial, so it
// runs only after the person's own yes on this PC: the setting alone, set by an agent or come from a linked PC, starts nothing, and "auto" never picks
// it. Switched off after a yes, the yes is gone; the next one is asked twice (owner 26.12.2026, `again`). Recordings, phones and calls are heard as with "auto".
// Owns: the yes (kv claude-hearing/accepted), which Claude login listens. Never: the program itself (ear.ts), a sign-in's content, or the words.

import { WorkforceError } from '../../../shared/errors.ts';
import { accountCharge } from '../../../shared/model/charge.ts';
import type { ClaudeHears } from '../../../shared/model/local-speech-models.ts';
import { HEAR_CLAUDE, useValue, useWrite } from '../../../shared/model/models-uses.ts';
import type { Account } from '../../../shared/model/providers.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { KvRepo } from '../../store/kv.ts';
import { ClaudeEarError, type ClaudeEar } from './ear.ts';

const NS = 'claude-hearing';
const ACCEPTED = 'accepted';
/** The person said yes and it is on. */
const YES = '1';
/** They said yes before and switched it off since. */
const WAS = '0';

export interface ClaudeHearingDeps {
  services: () => Pick<RuntimeServices, 'accounts' | 'settings' | 'bus' | 'clock'>;
  kv: Pick<KvRepo, 'get' | 'set'>;
  ear: Pick<ClaudeEar, 'start' | 'stop' | 'cancel' | 'close'>;
  /** This runtime is a phone: no Claude Code with a microphone there. */
  onPhone?: boolean;
}

const usable = (account: Account): boolean => account.provider === 'claude' && account.auth === 'cli' && account.enabled && !!account.home && !account.deviceId
  && accountCharge(account) === 'plan' && account.state !== 'needs_login' && account.state !== 'key_refused' && account.state !== 'disabled';

export class ClaudeHearing {
  private readonly deps: ClaudeHearingDeps;
  /** The login that listened last: asked first. */
  private good?: string;
  private take?: string;

  constructor(deps: ClaudeHearingDeps) { this.deps = deps; }

  /** Notices when another way is chosen, also one chosen while Autark was not running. */
  follow(): this {
    this.deps.services().bus.on('settings.updated', () => this.check());
    this.check();
    return this;
  }

  state(): ClaudeHears {
    const accepted = this.accepted();
    return { can: this.logins().length > 0, on: this.chosen() && accepted === YES, again: accepted === WAS };
  }

  /** The person's yes on this PC (the page asked); it is what hears from now on. */
  accept(): void {
    if (!this.logins().length) throw new WorkforceError('unavailable', 'No Claude plan is signed in on this PC. Sign in under Settings › Models.');
    const { download: _none, ...patch } = useWrite('stt', HEAR_CLAUDE, []);
    this.deps.services().settings.update(patch);
    this.keep(YES);
  }

  /** Resolves once Claude Code listens. A login it cannot listen with is passed over for the next one. */
  async start(take: string, language?: string): Promise<void> {
    if (!this.state().on) throw new WorkforceError('unavailable', 'Claude is not chosen for speech to text on this PC.');
    this.take = take;
    let failed: unknown = new ClaudeEarError('login');
    for (const account of this.logins()) {
      try {
        await this.deps.ear.start({ take, home: account.home!, ...(language ? { language } : {}) });
        this.good = account.id;
        return;
      } catch (error) {
        failed = error;
        if (!(error instanceof ClaudeEarError) || error.reason !== 'login' || this.take !== take) break;
      }
    }
    throw failed;
  }

  stop(take: string): Promise<string> { return this.deps.ear.stop(take); }

  cancel(take: string): void {
    if (this.take === take) this.take = undefined;
    this.deps.ear.cancel(take);
  }

  private check(): void {
    if (this.chosen() || this.accepted() !== YES) return;
    this.keep(WAS);
    this.take = undefined;
    void this.deps.ear.close();
  }

  private chosen(): boolean { return useValue(this.deps.services().settings.get().routing, 'stt') === HEAR_CLAUDE; }
  private accepted(): string | undefined { return this.deps.kv.get<string>(NS, ACCEPTED); }
  private keep(value: string): void { this.deps.kv.set(NS, ACCEPTED, value, this.deps.services().clock.now()); }

  /** This PC's Claude plan logins: the one that listened last, then the ready ones, then the others. */
  private logins(): Account[] {
    if (this.deps.onPhone) return [];
    const rank = (account: Account) => (account.id === this.good ? 0 : account.state === 'ok' ? 1 : 2);
    return this.deps.services().accounts.list().filter(usable).sort((a, b) => rank(a) - rank(b) || a.priority - b.priority);
  }
}
