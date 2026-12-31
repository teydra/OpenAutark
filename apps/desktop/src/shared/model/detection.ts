// What a look for logins and programs finds on a PC or phone: sign-ins offered, the person's other PCs, a CLI's download, the report.
// Owns: those shapes, and what fetching a CLI takes on a phone. Never: who may see an offer (rpc/handlers/provider-caller.ts), or a login itself.

import type { ProviderId } from './providers.ts';

/**
 * A CLI sign-in not used here yet. Only the person's Use makes an account.
 * A known source company is named; profile-wide homes have no single owning company.
 * Declined sign-ins stay available at the bottom of My plans.
 */
export interface FoundLogin {
  key: string; // opaque: what accounts.useFound and accounts.declineFound take
  provider: ProviderId;
  where: 'this-pc' | 'other-company' | 'other-device';
  company?: string;
  email?: string;
  declined?: true;
  /** other-device: the name of the person's PC that holds the login; `cli`: in a CLI's own folder there; `off`: it cannot be reached now, so Use waits for it. */
  device?: string;
  cli?: true;
  off?: true;
  /** My ID found this plan, but its login cannot come over now (macOS Keychain, an older Autark there, that PC off): the provider's own sign-in here instead. */
  providerSignIn?: true;
}

/** A PC in the person's devices that they said is not theirs: it hears of none of their plans (remote/plan-offers.ts), until they take it back. */
export interface NotMyPc { device: string; name: string }
/** What fetching a CLI into Autark's Linux on a phone takes, in MB: over the network, and kept on the phone. */
export interface CliDownload { fetchMb: number; keepMb: number }
/**
 * The plan programs that run in Autark's Linux on a phone, in the order they are offered. Google Antigravity is not one of them: its
 * maker builds it for glibc, and its installer refuses that Linux's musl (1.6.4, 28.12.2026). Google's models answer there with an API key.
 */
export const PHONE_CLIS = ['claude', 'codex', 'copilot', 'grok-cli', 'kimi-cli', 'gemini-cli'] as const;
export type PhoneCli = (typeof PHONE_CLIS)[number];
export const isPhoneCli = (provider: unknown): provider is PhoneCli => (PHONE_CLIS as readonly unknown[]).includes(provider);
/**
 * For the question before the first install on a phone, arm64. Measured 22.12.2026: Claude Code 2.1.354, Codex 0.179.0; 28.12.2026:
 * Copilot CLI 1.0.129, Grok Build 1.0.116, Kimi Code 2.11.1, Gemini CLI 0.74.1.
 */
export const PHONE_CLI_DOWNLOADS: Readonly<Record<PhoneCli, CliDownload>> = {
  claude: { fetchMb: 160, keepMb: 330 }, codex: { fetchMb: 155, keepMb: 415 }, copilot: { fetchMb: 180, keepMb: 250 },
  'grok-cli': { fetchMb: 56, keepMb: 190 }, 'kimi-cli': { fetchMb: 17, keepMb: 60 }, 'gemini-cli': { fetchMb: 25, keepMb: 125 },
};
/** A CLI on its way into a phone's Linux (event 'account.installing'): bytes so far and in all (0: not known yet), then how it ended. */
export interface CliInstalling { provider: ProviderId; state: 'downloading' | 'unpacking' | 'done' | 'failed'; done: number; total: number; error?: string }

/** `clis[].download`: this runtime is on a phone and the program is not there – the person is asked before it is fetched. */
export interface DetectionReport {
  // `dismissed` (PR5): the person removed this login or server – detection no longer adds it ("Add again").
  clis: Array<{ provider: 'codex' | 'claude' | 'gemini-cli' | 'antigravity' | 'copilot' | 'kimi-cli' | 'grok-cli'; path?: string; version?: string; loggedIn?: boolean; method?: string; dismissed?: boolean; download?: CliDownload }>;
  localServers: Array<{ provider: 'ollama' | 'lmstudio' | 'llamacpp' | 'vllm'; baseUrl: string; models: string[]; dismissed?: boolean }>;
  envKeys: string[]; // names of provider env vars that are set (never values; ENV_KEY_PROVIDERS)
  found?: FoundLogin[]; // 17.11.2026: plan logins offered, not adopted (FoundLogin); absent in an old report
  notMine?: NotMyPc[]; // absent while there is none
  tailscale?: { running: boolean; dnsName?: string };
  /** Task 2.1.101: this runtime is Autark's Linux on a phone – of the plan programs only those in PHONE_CLIS run there. */
  phone?: true;
  checkedAt: number;
}

/**
 * Whether the scan found a plan's login in the program. Codex can also be signed in with an API key: that bills per use and is no
 * ChatGPT plan, so it is never offered as one (feedback 30.12.2026: a second "ChatGPT" account nobody had made).
 */
export function planLogin(cli: Pick<DetectionReport['clis'][number], 'provider' | 'loggedIn' | 'method'>): boolean {
  return cli.loggedIn === true && !(cli.provider === 'codex' && cli.method === 'api');
}
