// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): the ChatGPT login of a Codex account as the bearer of a
// codex-live call – read fresh from the account's own Codex home (`<account.home>/auth.json`, auth_mode chatgpt) at the
// moment a call is created. Codex itself refreshes that file; Autark never does (accounts/login-file.ts: a refresh here would
// end Codex's own login), never keeps the token beyond the call's creation and sideband and never writes it into a log, an
// error or a chat line (redactSecrets removes it from any provider text first). One device gets it: the person's own paired
// Android phone, for its dictation (voice.planLogin, rpc/handlers/voice-plan.ts) – the short-lived access token, never the
// one that renews it. SECURITY.md "Sign-ins to AI plans" tells people all of this; a new use belongs there too.
// The one reader of those tokens (readCodexTokens): the plan's dictation uses it too and takes a login without an account
// id (voice/plan-transcribe.ts); a call and the lean model call need the id (readLoginToken).
// Owns: that one read and the redaction. Never: refreshes, stores or logs the token.

import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../../shared/errors.ts';
import type { Account } from '../../../shared/model/providers.ts';
import { PERSON_CAN_ACT } from '../../../shared/model/voice-line.ts';
import { MAX_LOGIN_FILE, parseLogin } from '../../accounts/login-file.ts';

/** The bearer of a ChatGPT-login call and the account header that goes with it. */
export interface LoginToken { token: string; accountId: string }

/** Read access for tests (a fake file system). */
export interface TokenFiles { size(file: string): number; read(file: string): Buffer }

const realFiles: TokenFiles = { size: (file) => statSync(file).size, read: (file) => readFileSync(file) };

/** Why no call can open on this login, said to the person (no path, no id). */
export const LOGIN_NEEDS_SIGN_IN = 'The ChatGPT login for calls needs a fresh sign-in in Codex.';
/** The login is good, but OpenAI has no live voice for it: 404 when the call is created (a free plan, seen 29.12.2026). */
export const NO_LIVE_VOICE = 'This ChatGPT login offers no live voice right now.';

/** A Codex home's tokens as the file holds them; the account id and the auth mode may be missing. */
export interface CodexTokens { token: string; accountId?: string; authMode?: unknown }

/** `<home>/auth.json`, read now; undefined when it holds no usable access token (an API-key login has none). */
export function readCodexTokens(home: string, files: TokenFiles = realFiles): CodexTokens | undefined {
  const file = path.join(home, 'auth.json');
  let bytes: Buffer;
  try {
    if (files.size(file) > MAX_LOGIN_FILE) return undefined;
    bytes = files.read(file);
  } catch { return undefined; }
  const json = parseLogin(bytes);
  const tokens = json && typeof json.tokens === 'object' && json.tokens ? json.tokens as Record<string, unknown> : undefined;
  const token = typeof tokens?.access_token === 'string' ? tokens.access_token.trim() : '';
  if (!token || /\s/.test(token)) return undefined;
  const accountId = typeof tokens?.account_id === 'string' ? tokens.account_id.trim() : '';
  return { token, ...(accountId ? { accountId } : {}), ...(json?.auth_mode !== undefined ? { authMode: json.auth_mode } : {}) };
}

/** The Codex account's ChatGPT login with its account id, read now. Throws a WorkforceError with a safe sentence when there is none. */
export function readLoginToken(account: Pick<Account, 'provider' | 'home'>, files: TokenFiles = realFiles): LoginToken {
  if (account.provider !== 'codex' || !account.home) throw new WorkforceError('unavailable', 'Only a ChatGPT account can carry a call on its plan.');
  const login = readCodexTokens(account.home, files);
  if (!login?.accountId || (login.authMode !== undefined && login.authMode !== 'chatgpt')) throw new WorkforceError('unavailable', LOGIN_NEEDS_SIGN_IN, { details: PERSON_CAN_ACT });
  return { token: login.token, accountId: login.accountId };
}

/** `text` with every secret replaced by [redacted] – for provider error texts before anything shows or logs them. */
export function redactSecrets(text: string, secrets: ReadonlyArray<string | undefined>): string {
  let out = text;
  for (const secret of secrets) if (secret && secret.length >= 6) out = out.split(secret).join('[redacted]');
  return out.replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/g, '$1[redacted]').replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, '[redacted]');
}
