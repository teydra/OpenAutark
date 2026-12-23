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
}

/**
 * 22.12.2026 (2.1.164): a PC tells another one of its person's plans only after the person's word there (remote/plan-offers.ts).
 * `asks`: PCs that wait for this word here; `waits`: the names of the PCs where this PC waits for it.
 */
export interface PlanPcs {
  asks: Array<{ device: string; name: string; added?: number }>; // `added`: when that PC joined this company
  waits: string[];
  said?: Array<{ device: string; name: string; mine: boolean }>; // answered: the person can change it
}

/** What fetching a CLI into Autark's Linux on a phone takes, in MB: over the network, and kept on the phone. */
export interface CliDownload { fetchMb: number; keepMb: number }
/** Task 2.1.101: measured 22.12.2026 (Claude Code 2.1.354, Codex 0.179.0, arm64), for the question before the first install on a phone. */
export const PHONE_CLI_DOWNLOADS: Readonly<Partial<Record<ProviderId, CliDownload>>> = { claude: { fetchMb: 160, keepMb: 330 }, codex: { fetchMb: 155, keepMb: 415 } };
/** A CLI on its way into a phone's Linux (event 'account.installing'): bytes so far and in all (0: not known yet), then how it ended. */
export interface CliInstalling { provider: ProviderId; state: 'downloading' | 'unpacking' | 'done' | 'failed'; done: number; total: number; error?: string }

/** `clis[].download`: this runtime is on a phone and the program is not there – the person is asked before it is fetched. */
export interface DetectionReport {
  // `dismissed` (PR5): the person removed this login or server – detection no longer adds it ("Add again").
  clis: Array<{ provider: 'codex' | 'claude' | 'gemini-cli' | 'antigravity' | 'copilot' | 'kimi-cli' | 'grok-cli'; path?: string; version?: string; loggedIn?: boolean; method?: string; dismissed?: boolean; download?: CliDownload }>;
  localServers: Array<{ provider: 'ollama' | 'lmstudio' | 'llamacpp' | 'vllm'; baseUrl: string; models: string[]; dismissed?: boolean }>;
  envKeys: string[]; // names of provider env vars that are set (never values; ENV_KEY_PROVIDERS)
  found?: FoundLogin[]; // 17.11.2026: plan logins offered, not adopted (FoundLogin); absent in an old report
  planPcs?: PlanPcs; // absent while no PC waits for the person's word
  tailscale?: { running: boolean; dnsName?: string };
  /** Task 2.1.101: this runtime is Autark's Linux on a phone – of the plan programs only those in PHONE_CLI_DOWNLOADS run there. */
  phone?: true;
  checkedAt: number;
}
