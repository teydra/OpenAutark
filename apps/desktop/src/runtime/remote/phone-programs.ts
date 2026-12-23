// Claude Code and Codex in a phone's Linux, as that phone's own page shows them (2.1.101, docs/PHONE_RUNTIME.md stage 3). The app asks
// over the runtime's pipes (remote/attended.ts), so it is always this phone's programs that are meant, whichever PC the page is
// connected to, and it works with no PC at all. One flat JSON line for each:
//   app → runtime  {"get":"claude"|"codex"}   the person's own tap, after the page named the size
//   runtime → app  {"program":"claude","state":"missing"|"downloading"|"unpacking"|"there"|"failed", …}   once the runtime is up, and
//                  on every change, also when the sign-in page on the phone fetched it
// Owns: these lines. Never: decides that something is fetched (accounts/phone-install.ts does the fetching), or says anything of an account.

import type { Bus } from '../bus.ts';
import type { AccountService } from '../contracts/models.ts';
import { PHONE_CLI_DOWNLOADS } from '../../shared/model/providers.ts';

const PROGRAMS = ['claude', 'codex'] as const;
type Program = (typeof PROGRAMS)[number];

/** `fetchMb`, `keepMb`: what getting it takes; `done` of `total` bytes, once the size is known; `error`: words for the person. */
export interface ProgramSay {
  program: Program;
  state: 'missing' | 'downloading' | 'unpacking' | 'there' | 'failed';
  done?: number; total?: number;
  fetchMb?: number; keepMb?: number;
  error?: string;
}

export interface PhoneProgramsDeps {
  accounts: Pick<AccountService, 'detect' | 'install'>;
  bus: Pick<Bus, 'on'>;
  say(line: ProgramSay): void;
  log(text: string): void;
}

export interface PhonePrograms {
  /** Says how each one stands, unless it is on its way. */
  tell(): Promise<void>;
  /** The person asked for it. Anything but the two names is ignored. */
  get(program: string): void;
}

export function phonePrograms(deps: PhoneProgramsDeps): PhonePrograms {
  const last = new Map<Program, ProgramSay['state']>();
  const known = (name: string) => PROGRAMS.find((program) => program === name);
  const say = (line: ProgramSay) => { last.set(line.program, line.state); deps.say(line); };
  const fetching = (program: Program) => last.get(program) === 'downloading' || last.get(program) === 'unpacking';
  const failed = (program: Program, error: string | undefined) => say({ program, state: 'failed', ...PHONE_CLI_DOWNLOADS[program], ...(error ? { error } : {}) });

  deps.bus.on('account.installing', (now) => {
    const program = known(now.provider);
    if (!program) return;
    if (now.state === 'done') say({ program, state: 'there' });
    else if (now.state === 'failed') failed(program, now.error);
    else say({ program, state: now.state, ...(now.total > 0 ? { done: now.done, total: now.total } : {}) });
  });

  return {
    async tell() {
      try {
        const { clis } = await deps.accounts.detect();
        for (const program of PROGRAMS) {
          if (fetching(program)) continue;
          say(clis.some((cli) => cli.provider === program && cli.path) ? { program, state: 'there' } : { program, state: 'missing', ...PHONE_CLI_DOWNLOADS[program] });
        }
      } catch (error) { deps.log(`[programs] not read: ${String((error as Error)?.message ?? error)}`); }
    },
    get(name) {
      const program = known(name);
      if (!program || fetching(program)) return;
      say({ program, state: 'downloading' }); // at once: the registry is asked first
      deps.accounts.install(program).then(
        () => { if (last.get(program) !== 'there') say({ program, state: 'there' }); }, // it was there already, so nothing was fetched
        (error: unknown) => { if (last.get(program) !== 'failed') failed(program, String((error as Error)?.message ?? error)); },
      );
    },
  };
}
