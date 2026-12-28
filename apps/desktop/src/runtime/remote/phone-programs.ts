// The plans' programs (PHONE_CLIS) in a phone's Linux, as that phone's own page shows them (2.1.101, docs/PHONE_RUNTIME.md stage 3). The app asks
// over the runtime's pipes (remote/attended.ts), so it is always this phone's programs that are meant, whichever PC the page is
// connected to, and it works with no PC at all. One flat JSON line for each:
//   app → runtime  {"get":"claude"}   the person's own tap, after the page named the size: its newest release, also over an older one
//   runtime → app  {"program":"claude","state":"missing"|"downloading"|"unpacking"|"there"|"failed", …}   once the runtime is up, and
//                  on every change, also when the sign-in page on the phone fetched it; "there" with fetchMb: a newer release of
//                  that size is offered (28.12.2026), which only a tap fetches
// Owns: these lines. Never: decides that something is fetched (accounts/phone-install.ts does the fetching), or says anything of an account.

import type { Bus } from '../bus.ts';
import type { AccountService } from '../contracts/models.ts';
import { isPhoneCli, PHONE_CLI_DOWNLOADS, PHONE_CLIS, type PhoneCli } from '../../shared/model/providers.ts';

/** `fetchMb`, `keepMb`: what getting it takes, or getting its newer release; `done` of `total` bytes, once the size is known; `error`: words for the person. */
export interface ProgramSay {
  program: PhoneCli;
  state: 'missing' | 'downloading' | 'unpacking' | 'there' | 'failed';
  done?: number; total?: number;
  fetchMb?: number; keepMb?: number;
  error?: string;
}

export interface PhoneProgramsDeps {
  accounts: Pick<AccountService, 'detect' | 'install' | 'newer'>;
  bus: Pick<Bus, 'on'>;
  say(line: ProgramSay): void;
  log(text: string): void;
}

export interface PhonePrograms {
  /** Says how each one stands, unless it is on its way, and asks behind that whether one that is there has a newer release. */
  tell(): Promise<void>;
  /** The person asked for it. Anything but these names is ignored. */
  get(program: string): void;
}

export function phonePrograms(deps: PhoneProgramsDeps): PhonePrograms {
  const last = new Map<PhoneCli, ProgramSay>();
  /** Those whose fetch began over a copy that is there: a failure leaves that one as it was. */
  const updating = new Set<PhoneCli>();
  const say = (line: ProgramSay) => { last.set(line.program, line); deps.say(line); };
  const stands = (program: PhoneCli) => last.get(program)?.state;
  const fetching = (program: PhoneCli) => stands(program) === 'downloading' || stands(program) === 'unpacking';
  const failed = (program: PhoneCli, error = '') => {
    const words = updating.has(program) ? `${error} The version on this phone still works.`.trim() : error;
    say({ program, state: 'failed', ...PHONE_CLI_DOWNLOADS[program], ...(words ? { error: words } : {}) });
  };
  /** No answer (no connection): nothing is offered until the next look. */
  const offer = async (program: PhoneCli) => {
    const before = last.get(program);
    const newer = await deps.accounts.newer?.(program).catch(() => false);
    if (newer && last.get(program) === before) say({ program, state: 'there', ...PHONE_CLI_DOWNLOADS[program] }); // unless a tap was quicker
  };

  deps.bus.on('account.installing', (now) => {
    const program = now.provider;
    if (!isPhoneCli(program)) return;
    if (now.state === 'done') say({ program, state: 'there' });
    else if (now.state === 'failed') failed(program, now.error);
    else say({ program, state: now.state, ...(now.total > 0 ? { done: now.done, total: now.total } : {}) });
  });

  return {
    async tell() {
      try {
        const { clis } = await deps.accounts.detect();
        for (const program of PHONE_CLIS) {
          if (fetching(program)) continue;
          if (!clis.some((cli) => cli.provider === program && cli.path)) { say({ program, state: 'missing', ...PHONE_CLI_DOWNLOADS[program] }); continue; }
          if (stands(program) !== 'there') say({ program, state: 'there' }); // said before: an offer beside it stays
          void offer(program);
        }
      } catch (error) { deps.log(`[programs] not read: ${String((error as Error)?.message ?? error)}`); }
    },
    get(program) {
      if (!isPhoneCli(program) || fetching(program)) return;
      if (stands(program) === 'there') updating.add(program);
      else if (stands(program) !== 'failed') updating.delete(program); // a second try is still about the same copy
      say({ program, state: 'downloading' }); // at once: the registry is asked first
      deps.accounts.install(program, { newest: true }).then(
        () => { if (stands(program) !== 'there') say({ program, state: 'there' }); }, // no step told it
        (error: unknown) => { if (stands(program) !== 'failed') failed(program, String((error as Error)?.message ?? error)); },
      );
    },
  };
}
