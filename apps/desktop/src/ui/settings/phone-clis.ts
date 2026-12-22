// Claude Code and Codex on a phone (task 2.1.101): Autark's Linux there starts without them, and each is about 160 MB on the
// person's data plan. So the person is asked with the size first, then the runtime fetches it (runtime/accounts/phone-install.ts)
// while one line says how far it is. The runtime goes on when the app is left or its connection breaks: the same call again
// joins the install that runs, or answers at once when it is done.
// Owns: the question, the call and the line. Never: a download of its own or the sign-in after it (onboarding/plan-setup.ts).

import { signal } from '@preact/signals';
import { PROVIDER_NAMES, type CliDownload, type CliInstalling, type InstallableCli } from '../../shared/model/providers.ts';
import { rpc } from '../lib/rpc.ts';
import { connectionFailure } from '../lib/rpc-error.ts';
import { confirm } from '../lib/dialog.tsx';

/** The last 'account.installing' event per provider. */
export const cliInstalls = signal<Readonly<Partial<Record<string, CliInstalling>>>>({});

const NAMES: Readonly<Partial<Record<string, string>>> = { claude: 'Claude Code', codex: 'Codex' };
const nameOf = (provider: string) => NAMES[provider] ?? PROVIDER_NAMES[provider as InstallableCli] ?? provider;
const mb = (bytes: number) => Math.round(bytes / 1_000_000);

export function installQuestion(provider: string, size: CliDownload): { title: string; body: string; confirmLabel: string } {
  return {
    title: `Get ${nameOf(provider)}?`,
    body: `It then runs on this phone. The download is about ${size.fetchMb} MB, and it takes about ${size.keepMb} MB of storage. Wi-Fi is best.`,
    confirmLabel: 'Get it',
  };
}

/** The line while it is fetched; undefined once it ended (or before it began). */
export function installingText(now: CliInstalling | undefined): string | undefined {
  if (now?.state === 'unpacking') return `Unpacking ${nameOf(now.provider)}…`;
  if (now?.state !== 'downloading') return undefined;
  return now.total > 0 ? `Getting ${nameOf(now.provider)}: ${mb(now.done)} of ${mb(now.total)} MB` : `Getting ${nameOf(now.provider)}…`;
}

let listening: (() => void) | undefined;
/** Starts the one 'account.installing' listener of this window (idempotent). */
export function watchCliInstalls(): void {
  listening ??= rpc.on('account.installing', (event) => {
    if (event?.provider) cliInstalls.value = { ...cliInstalls.peek(), [event.provider]: event };
  });
}

/** A phone changes between Wi-Fi and mobile data while it fetches: so often is a lost connection only a reason to ask again. */
const ASKS = 20;

/** Fetches and installs; `tell` gets every new line. Rejects with the runtime's own reason. */
export async function fetchCli(provider: InstallableCli, tell: (line: string) => void): Promise<void> {
  watchCliInstalls();
  const { [provider]: _old, ...rest } = cliInstalls.peek();
  cliInstalls.value = rest; // how an earlier try ended says nothing about this one
  tell(`Getting ${nameOf(provider)}…`);
  const stop = cliInstalls.subscribe((all) => { const line = installingText(all[provider]); if (line) tell(line); });
  try {
    for (let asked = 1; ; asked++) {
      try { await rpc.call('accounts.install', { provider }); return; } catch (error) {
        if (!connectionFailure(error) || asked >= ASKS) throw error;
      }
    }
  } finally { stop(); }
}

/** Asks with the size, then fetches: false when the person said no. */
export async function getCli(provider: InstallableCli, size: CliDownload, tell: (line: string) => void = () => undefined): Promise<boolean> {
  if (!(await confirm(installQuestion(provider, size)))) return false;
  await fetchCli(provider, tell);
  return true;
}
