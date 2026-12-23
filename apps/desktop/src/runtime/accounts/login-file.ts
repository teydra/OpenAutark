// What a CLI plan's login file says, read the same way wherever a login is copied: between the CEO's PCs
// (devices/sync/kinds/logins.ts) and from a CLI's default home into the account's own home here (takeLogin). The deciding file
// (the first of cli-homes.ts loginFiles) holds the login: whether it can still be refreshed, the token it refreshes with,
// its own time (Codex last_refresh, Claude Code's and Gemini CLI's token expiry, else the file's mtime), the account it is
// for (identity: Codex tokens.account_id, else the id token's subject), the e-mail it names (Codex: the id token's) and
// whether two files are one person's same login (sameOwner) – a Codex account is a workspace, which several people share.
// Grok Build's auth.json is a map of sign-in scopes ("https://auth.x.ai::<client>") to logins: the newest one that can be
// refreshed is the login; its create_time (stamped at each refresh), principal_id, user_id and email are read
// (xai-org/grok-build, xai-grok-login/src/model.rs).
// Owns: these readings, that comparison and takeLogin's copy. Never: logs, returns or shows a file's content, or writes
// into the folder it takes a login from.

import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ProviderId } from '../../shared/model/providers.ts';
import { newerToken } from '../devices/files/hooks.ts';
import { writeWholeSync } from '../devices/files/writer.ts';

export type Json = Record<string, unknown>;
const isJson = (value: unknown): value is Json => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

/** A login file larger than this is no login. */
export const MAX_LOGIN_FILE = 256 * 1024;

export function parseLogin(bytes: Buffer): Json | undefined {
  try { const value = JSON.parse(bytes.toString('utf8')) as unknown; return isJson(value) ? value : undefined; } catch { return undefined; }
}

const timeOf = (value: unknown) => Date.parse(String(value ?? '')) || 0;

/** The login in Grok Build's auth.json: the newest scope entry with a refresh token. */
function grokLogin(file: Json): Json | undefined {
  return Object.values(file).filter(isJson).filter((entry) => text(entry.refresh_token))
    .sort((a, b) => timeOf(b.create_time) - timeOf(a.create_time))[0];
}

/** Whether the deciding file holds a login the CLI can refresh. */
export function signedIn(provider: string, file: Json): boolean {
  if (provider === 'grok-cli') return Boolean(grokLogin(file));
  if (provider === 'codex') return Boolean((isJson(file.tokens) && text(file.tokens.refresh_token)) || text(file.OPENAI_API_KEY));
  if (provider === 'claude') return isJson(file.claudeAiOauth) && Boolean(text(file.claudeAiOauth.refreshToken));
  return Boolean(text(file.refresh_token));
}

/** The token the CLI refreshes with; the same one in two homes is one login in two accounts (each refresh ends the other's). */
export function refreshToken(provider: string, file: Json): string | undefined {
  if (provider === 'grok-cli') return text(grokLogin(file)?.refresh_token);
  if (provider === 'codex') return isJson(file.tokens) ? text(file.tokens.refresh_token) : undefined;
  if (provider === 'claude') return isJson(file.claudeAiOauth) ? text(file.claudeAiOauth.refreshToken) : undefined;
  return text(file.refresh_token);
}

/** The login's own time, else the file's mtime. */
export function loginTime(provider: string, file: Json, mtime: number): number {
  const at = provider === 'codex' ? Date.parse(String(file.last_refresh ?? ''))
    : provider === 'grok-cli' ? timeOf(grokLogin(file)?.create_time)
    : provider === 'claude' ? Number(isJson(file.claudeAiOauth) ? file.claudeAiOauth.expiresAt : Number.NaN)
      : Number(file.expiry_date);
  return Number.isFinite(at) && at > 0 ? at : Math.floor(mtime);
}

/** The account a login is for, where the file says so; for Codex the workspace, so not whose login it is (sameOwner). */
export function identity(provider: string, file: Json): string | undefined {
  if (provider === 'grok-cli') { const login = grokLogin(file); return text(login?.principal_id) ?? text(login?.user_id); }
  if (provider === 'codex') return isJson(file.tokens) ? text(file.tokens.account_id) : undefined;
  return text(claims(file.id_token)?.sub);
}

/** What an id token says, unverified (it lies in this PC's own login file). */
function claims(token: unknown): Json | undefined {
  return parseLogin(Buffer.from(text(token)?.split('.')[1] ?? '', 'base64url'));
}

/** The e-mail a login file names (Codex: its id token's claim; Grok Build: its field); undefined where the file names none (Claude Code). */
export function loginEmail(provider: string, file: Json): string | undefined {
  if (provider === 'grok-cli') return text(grokLogin(file)?.email);
  return provider === 'codex' && isJson(file.tokens) ? text(claims(file.tokens.id_token)?.email) : undefined;
}

/** The user a login names, apart from the account it is for. */
function userOf(provider: string, file: Json): string | undefined {
  if (provider === 'grok-cli') return text(grokLogin(file)?.user_id);
  return text(claims(provider === 'codex' && isJson(file.tokens) ? file.tokens.id_token : file.id_token)?.sub);
}

/**
 * Whether two login files are one person's same login: true when they prove it – one refresh token, or one user in one
 * account –, false when they name two users or two accounts, undefined when they do not say enough. The e-mail speaks
 * where no user is named; one e-mail under two user ids (two ways to sign in) does not tell.
 */
export function sameOwner(provider: string, a: Json | undefined, b: Json | undefined): boolean | undefined {
  if (!a || !b) return undefined;
  const token = refreshToken(provider, a);
  if (token && token === refreshToken(provider, b)) return true;
  const equal = (read: (provider: string, file: Json) => string | undefined) => {
    const [one, other] = [read(provider, a), read(provider, b)];
    return one && other ? one === other : undefined;
  };
  const [account, user, email] = [equal(identity), equal(userOf), equal((...of) => loginEmail(...of)?.toLowerCase())];
  const person = user === false && email ? undefined : user ?? email;
  if (account === false || person === false) return false;
  return person && (account || (!identity(provider, a) && !identity(provider, b))) ? true : undefined;
}

/** The deciding login file `name` in `home` with its time (0: no login in it, e.g. emptied); undefined when there is none. */
export function loginIn(provider: ProviderId, home: string, name: string): { json: Json; at: number; bytes: Buffer } | undefined {
  const file = readSmall(path.join(home, name));
  const json = file && parseLogin(file.bytes);
  return json && { json, bytes: file.bytes, at: signedIn(provider, json) ? loginTime(provider, json, file.mtime) : 0 };
}

/**
 * Copies the login files `names` (the deciding one first) of `from` (a CLI's default home, only read) into `home` when
 * its login is one the CLI can refresh, newer than the one there and not known to be another's (sameOwner); `proven`: only
 * when both prove to be one person's same login; `ready` runs just before the copy, which its throw keeps off. True when it copied. The files are written whole (a temp file beside
 * them, mode 0600).
 */
export function takeLogin(provider: ProviderId, names: readonly string[], from: string, home: string, proven = false, ready?: () => void): boolean {
  if (!names.length || path.resolve(from) === path.resolve(home)) return false;
  const theirs = loginIn(provider, from, names[0]);
  if (!theirs?.at) return false;
  const mine = loginIn(provider, home, names[0]);
  const same = mine?.at ? sameOwner(provider, mine.json, theirs.json) : undefined;
  // the root logins:<plan>'s rule (devices/files/hooks.ts): newer by its own time, never another's
  if ((proven && !same) || newerToken(mine?.at, theirs.at, same) !== 'take') return false;
  mkdirSync(home, { recursive: true });
  ready?.();
  for (const [index, name] of names.entries()) {
    const bytes = index === 0 ? theirs.bytes : readSmall(path.join(from, name))?.bytes;
    if (bytes) writeWholeSync(path.join(home, name), bytes, { mode: 0o600 });
  }
  return true;
}

function readSmall(file: string): { bytes: Buffer; mtime: number } | undefined {
  try {
    const info = lstatSync(file);
    return info.isFile() && info.size <= MAX_LOGIN_FILE ? { bytes: readFileSync(file), mtime: info.mtimeMs } : undefined;
  } catch {
    return undefined;
  }
}
