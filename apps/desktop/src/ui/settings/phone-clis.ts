// The plans' programs on a phone (PHONE_CLIS, task 2.1.101): Autark's Linux there starts without them, and each is up to 180 MB on
// the person's data plan. So the person is asked with the size first, then the runtime fetches it (runtime/accounts/phone-install.ts)
// while one line says how far it is. The runtime goes on when the app is left or its connection breaks: the same call again
// joins the install that runs, or answers at once when it is done.
// Owns: the question, the call and the line. Never: a download of its own or the sign-in after it (onboarding/plan-setup.ts).

import { signal } from '@preact/signals';
import { PROVIDER_NAMES, type CliDownload, type CliInstalling, type InstallableCli, type PhoneCli } from '../../shared/model/providers.ts';
import { rpc } from '../lib/rpc.ts';
import { connectionFailure } from '../lib/rpc-error.ts';
import type { PhoneProgram } from '../lib/phone-pc.ts';

/** The last 'account.installing' event per provider. */
export const cliInstalls = signal<Readonly<Partial<Record<string, CliInstalling>>>>({});

export const cliName = (provider: string) => PROVIDER_NAMES[provider as PhoneCli] ?? provider;
/** Whose plan a program works with, as the person knows it from the maker. */
const PLAN: Readonly<Record<PhoneCli, string>> = {
  claude: 'Claude', codex: 'ChatGPT', copilot: 'GitHub Copilot', 'grok-cli': 'Grok', 'kimi-cli': 'Kimi', 'gemini-cli': 'Gemini Code Assist',
};
const mb = (bytes: number) => Math.round(bytes / 1_000_000);

export function installQuestion(provider: string, size: CliDownload): { title: string; body: string; confirmLabel: string } {
  return {
    title: `Get ${cliName(provider)}?`,
    body: `It then runs on this phone. The download is about ${size.fetchMb} MB, and it takes about ${size.keepMb} MB of storage. Wi-Fi is best.`,
    confirmLabel: 'Get it',
  };
}

/** The same for a program that is there, when its maker has a newer version (28.12.2026). */
export function updateQuestion(provider: string, size: Pick<CliDownload, 'fetchMb'>): { title: string; body: string; confirmLabel: string } {
  return {
    title: `Update ${cliName(provider)}?`,
    body: `The newer version is a download of about ${size.fetchMb} MB. The old one goes once nothing uses it. Wi-Fi is best.`,
    confirmLabel: 'Update',
  };
}

/** The line while it is fetched; undefined once it ended (or before it began). */
export function installingText(now: CliInstalling | undefined): string | undefined {
  if (now?.state === 'unpacking') return `Unpacking ${cliName(now.provider)}…`;
  if (now?.state !== 'downloading') return undefined;
  return now.total > 0 ? `Getting ${cliName(now.provider)}: ${mb(now.done)} of ${mb(now.total)} MB` : `Getting ${cliName(now.provider)}…`;
}

/** The line under a program's own row on the phone (PhoneProgramRows.tsx). */
export function phoneProgramHint(id: PhoneCli, program: PhoneProgram): string {
  switch (program.state) {
    case 'there': return `On this phone. Agents that work here can use your ${PLAN[id]} plans`;
    case 'downloading': case 'unpacking': return `${installingText({ provider: id, state: program.state, done: program.done, total: program.total })} · You can leave the app`;
    case 'failed': return program.error ?? `${cliName(id)} could not be fetched. Try again.`;
    default: return `Not on this phone yet. Agents need it to use your ${PLAN[id]} plans here`;
  }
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
/** Between two of them: twenty refused calls would else be over in a moment. */
const ASK_PAUSE_MS = 3_000;

/** Fetches and installs; `tell` gets every new line. Rejects with the runtime's own reason. */
export async function fetchCli(provider: InstallableCli | PhoneCli, tell: (line: string) => void): Promise<void> {
  watchCliInstalls();
  const { [provider]: _old, ...rest } = cliInstalls.peek();
  cliInstalls.value = rest; // how an earlier try ended says nothing about this one
  tell(`Getting ${cliName(provider)}…`);
  const stop = cliInstalls.subscribe((all) => { const line = installingText(all[provider]); if (line) tell(line); });
  try {
    for (let asked = 1; ; asked++) {
      try { await rpc.call('accounts.install', { provider }); return; } catch (error) {
        if (!connectionFailure(error) || asked >= ASKS) throw error;
        await new Promise((resolve) => setTimeout(resolve, ASK_PAUSE_MS));
      }
    }
  } finally { stop(); }
}

/** Asks with the size, then fetches: false when the person said no. */
export async function getCli(provider: InstallableCli | PhoneCli, size: CliDownload, tell: (line: string) => void = () => undefined): Promise<boolean> {
  if (!(await (await import('../lib/dialog.tsx')).confirm(installQuestion(provider, size)))) return false;
  await fetchCli(provider, tell);
  return true;
}
