// How each plan's CLI signs in and out (sign-in.ts runs it): at this PC, and "away", for the person who only holds the phone.
// Away (B-091 Codex and Claude Code, 2.1.110 every plan CLI) the CLI runs without a window and its page opens on the phone, in the
// best way it knows: `returns` – the person confirms and the page's answer comes back here (sign-in-return.ts: Claude Code, Codex,
// Copilot CLI, Antigravity); a device page that already holds its code, confirmed alone (Kimi Code, Grok Build); a page and a code
// to type there (Copilot CLI, Codex); a page whose code the person hands back (`paste`: Claude Code, Antigravity, Gemini CLI).
// Seen on 22.12.2026 with Kimi Code 2.9.1, Grok Build 1.0.116, Copilot CLI 1.0.129 (its two ways exist since 1.0.77),
// Antigravity 1.6.2 and Gemini CLI 0.72.1. Gemini CLI and Antigravity have no command here for this PC: there they sign in
// through ACP authenticate (acp-plans.ts).
// Owns: the table, the variables of a CLI's own home and of an away run (nothing opens on the PC where the CLI lets us say so).
// Never: starts a CLI, reads its output or its files.

import * as path from 'node:path';
import type { AwaySignIn } from '../../shared/api/methods-providers.ts';
import type { Account, ProviderId } from '../../shared/model/providers.ts';
import { acpHomeEnv, acpProvider } from '../engines/acp/providers.ts';
import type { CliId } from './executables.ts';
import { openGemini } from './sign-in-gemini.ts';
import { noWindowsPrograms, RETURN_FLOWS, type AwayFlow } from './sign-in-return.ts';

/**
 * `login`: the sign-in at this PC (none: it is not a command of the CLI); `terminal`: it and the sign-out run in a visible window.
 * `agent`: the CLI is itself an agent, so each sign-in starts in a new empty folder (SignIns.agentFolder).
 * `away`: the sign-in finished on another device with a code, or on a page that holds it.
 */
export interface Flow { login?: string[]; logout?: string[]; terminal?: true; agent?: true; away: AwayFlow }
/** Where the person finishes a sign-in: at this PC, on another device with a code (B-091), or there by confirming alone (2.1.110). */
export type Way = 'here' | 'code' | 'returns';
/**
 * `returns`: the asking device can take the page's answer itself; `inside` (2.1.101): this runtime runs inside the asking phone, so
 * the page's answer reaches the CLI by itself; `device`: who asks, for SignIns.pending().
 */
export interface AwayAsk { returns?: boolean; inside?: boolean; device?: string }
/** `page`: the person's own call, which gets the page; `fresh`: their click on the button (SignIns.login). */
export interface SignInOptions extends AwayAsk { page?: boolean; away?: boolean; fresh?: boolean }
export type SignInStart = { started: boolean; url?: string } & AwaySignIn;

export const FLOWS: Partial<Record<ProviderId, Flow>> = {
  codex: { login: ['login'], logout: ['logout'], away: { args: ['login', '--device-auth'] } },
  claude: { login: ['auth', 'login', '--claudeai'], logout: ['auth', 'logout'], away: { args: ['auth', 'login', '--claudeai'], paste: true } },
  copilot: { login: [], terminal: true, agent: true, away: { args: ['login', '--device-code'] } },
  'kimi-cli': { login: ['login'], terminal: true, away: { args: ['login'], env: noWindowsPrograms } },
  'grok-cli': { login: ['login'], terminal: true, away: { args: ['login', '--device-auth'] } }, // #28 (Autark-Plus)
  antigravity: { away: { args: ['login', '--no-browser'], paste: true } },
  'gemini-cli': { away: { args: ['--experimental-acp'], paste: true, env: () => ({ NO_BROWSER: 'true' }), open: openGemini } },
};

/** The executable of a provider's CLI (Kimi Code's is `kimi`, Grok Build's `grok`). */
export const cliOf = (provider: ProviderId): CliId => acpProvider(provider)?.cli ?? provider as CliId;

/** The way a sign-in runs: an away one without a code where the asking device can take the page's answer and the CLI has such a page. */
export const wayOf = (provider: ProviderId, away: boolean, ask: AwayAsk): Way =>
  !away || !FLOWS[provider] ? 'here' : (ask.returns || ask.inside) && RETURN_FLOWS[provider] ? 'returns' : 'code';

/** How it runs away from this PC (undefined at this PC). */
export const awayFlow = (provider: ProviderId, way: Way): AwayFlow | undefined =>
  way === 'returns' ? RETURN_FLOWS[provider] : way === 'code' ? FLOWS[provider]?.away : undefined;

/** The variables that point a CLI at the account's own home (none for the default CLI home; Kimi Code's KIMI_CODE_HOME from the ACP table). */
export function homeEnv(account: Pick<Account, 'provider' | 'home'>): Record<string, string> {
  if (!account.home) return {};
  if (account.provider === 'codex') return { CODEX_HOME: account.home };
  return account.provider === 'claude' ? { CLAUDE_CONFIG_DIR: account.home } : acpHomeEnv(account);
}

/** BROWSER for an away sign-in: a program that opens nothing (where.exe without arguments only prints an error; macOS has no /bin/true, a phone's Alpine only that one). */
const noBrowser = (base: NodeJS.ProcessEnv): string => process.platform === 'win32' ? path.win32.join(base.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe') : process.platform === 'darwin' ? '/usr/bin/true' : '/bin/true';

/** What an away run sets: the switches its agent runs with (Google's sign-in only, never a key), the flow's own, the account's home, and no browser here. */
export const awayEnv = (account: Pick<Account, 'provider' | 'home'>, flow: AwayFlow, base: NodeJS.ProcessEnv): Record<string, string> =>
  ({ ...acpProvider(account.provider)?.env, ...flow.env?.(base), ...homeEnv(account), BROWSER: noBrowser(base) });
