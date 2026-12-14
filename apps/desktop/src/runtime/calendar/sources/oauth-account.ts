// A calendar account signed in through the system browser (29.11.2026: one island for Google and Microsoft, before only
// in google.ts/google-auth.ts): the consent on the loopback listener (apps/oauth/loopback.ts, PKCE S256), the code
// exchanged for a refresh token – stored in the vault (usable by no agent, saved from the provider's token host) – and an
// access token kept in memory only, refreshed shortly before it expires (concurrent callers share one refresh). A
// refresh the provider answers with invalid_grant (revoked, expired, a Google client in "Testing" after 7 days) needs a
// new consent: ReconnectNeeded. A finished consent makes the owner's source of that kind, or renews the one there is
// (a new client: its sync token and write calendar start over). Each provider is a preset (endpoints, scopes, the
// consent page's extra parameters) and keeps only its API and event mapping of its own.
// Owns: the consent, the token exchanges and the in-memory access tokens. Never: a token in a log, an error text, the
// UI or the database outside the vault; a provider's API.

import { SYSTEM_ID, newId } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { openLoopback, type LoopbackListener } from '../../apps/oauth/loopback.ts';
import { CONNECT_ONCE } from '../writer.ts';
import { checkProvider, providerWriteGuard, SharedProviderCalls } from './consent.ts';
import { callJson, formBody, HttpFailure, type FetchFn } from './http.ts';
import type { ProviderDeps } from './provider.ts';
import { googleGeneration, type SourceRecord, type SourceState } from './repo.ts';

/** One kind of account's sign-in. */
export interface OAuthPreset {
  kind: 'google' | 'microsoft';
  /** In user-safe sentences: "Google", "Microsoft". */
  name: string;
  /** A new source's label until the account names itself. */
  label: string;
  authUrl: string;
  tokenUrl: string;
  /** The host the refresh token is saved from (the vault's `source`) and a client secret is used with. */
  tokenHost: string;
  revokeUrl?: string;
  scopes: readonly string[];
  /** The consent page's extra parameters (Google: access_type=offline, prompt=consent; Microsoft: prompt=select_account). */
  params: Readonly<Record<string, string>>;
  /** The token calls name the scopes too (Microsoft's v2 endpoint). */
  scopeInTokenCalls?: boolean;
  /** Said after a failed sign-in with Autark's built-in app: the way out is an app of the person's own. */
  ownAppHint?: string;
  /** Whether the granted scopes keep a connection (at least reading or writing). */
  enough(granted: readonly string[]): boolean;
}

/** The OAuth client (a public client has no secret). */
export interface OAuthClient { clientId: string; clientSecret?: string }

/** The sign-in is gone (revoked or expired): the person connects again. */
export class ReconnectNeeded extends Error {
  constructor(name = 'The calendar') { super(`${name} sign-in expired. Connect again.`); this.name = 'ReconnectNeeded'; }
}

/** Refresh this long before the provider's expiry. */
const EARLY_MS = 60_000;

interface TokenAnswer { access_token?: string; expires_in?: number; refresh_token?: string; scope?: string; id_token?: string }

/** The user-safe error of a failed token call. */
function tokenError(error: unknown, preset: OAuthPreset): Error {
  if (error instanceof HttpFailure) {
    if (error.code === 'invalid_grant') return new ReconnectNeeded(preset.name);
    if (error.code === 'invalid_client' || error.code === 'unauthorized_client') return new WorkforceError('bad_request', `${preset.name} refused the client ID or client secret.`);
    return new WorkforceError('unavailable', `${preset.name} sign-in failed (HTTP ${error.status}).`);
  }
  return error instanceof Error ? error : new WorkforceError('internal', `${preset.name} sign-in failed.`);
}

async function tokenCall(fetchFn: FetchFn, preset: OAuthPreset, fields: Record<string, string | undefined>, unreachable = `${preset.name} could not be reached. Check this PC's internet connection.`): Promise<TokenAnswer> {
  const scope = preset.scopeInTokenCalls ? preset.scopes.join(' ') : undefined;
  try {
    return await callJson<TokenAnswer>(fetchFn, preset.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: formBody({ ...fields, scope }) }, `${preset.name} sign-in`);
  } catch (error) {
    if (error instanceof WorkforceError && (error.details as { network?: boolean } | undefined)?.network) throw new WorkforceError(error.code, unreachable);
    throw tokenError(error, preset);
  }
}

/** The consent's code → tokens (a refresh token is required: the consent asks for offline access). */
export async function exchangeCode(fetchFn: FetchFn, preset: OAuthPreset, client: OAuthClient, consent: { code: string; verifier: string; redirectUri: string }, now: number):
  Promise<{ accessToken: string; expiresAt: number; refreshToken: string; scope: string; idToken?: string }> {
  const answer = await tokenCall(fetchFn, preset, {
    code: consent.code, client_id: client.clientId, client_secret: client.clientSecret, redirect_uri: consent.redirectUri, grant_type: 'authorization_code',
    code_verifier: consent.verifier,
  }, `${preset.name} could not be reached to finish the sign-in. Check this PC's internet connection and connect again.`);
  if (!answer.access_token || !answer.refresh_token) throw new WorkforceError('unavailable', `${preset.name} did not grant offline access. Try again.`);
  return { accessToken: answer.access_token, expiresAt: now + Math.max(60, answer.expires_in ?? 3600) * 1000, refreshToken: answer.refresh_token, scope: answer.scope ?? '', ...(answer.id_token ? { idToken: answer.id_token } : {}) };
}

/** A new access token for `refreshToken` (and a new refresh token when the provider rotates it). */
export async function refreshAccess(fetchFn: FetchFn, preset: OAuthPreset, client: OAuthClient, refreshToken: string, now: number):
  Promise<{ accessToken: string; expiresAt: number; refreshToken?: string }> {
  const answer = await tokenCall(fetchFn, preset, { client_id: client.clientId, client_secret: client.clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' });
  if (!answer.access_token) throw new WorkforceError('unavailable', `${preset.name} did not renew the sign-in.`);
  return { accessToken: answer.access_token, expiresAt: now + Math.max(60, answer.expires_in ?? 3600) * 1000, ...(answer.refresh_token ? { refreshToken: answer.refresh_token } : {}) };
}

/** Best effort: tells the provider to drop a refresh token (removing the connection); failures are ignored. */
export async function revokeToken(fetchFn: FetchFn, preset: OAuthPreset, token: string): Promise<void> {
  if (!preset.revokeUrl) return;
  try {
    await callJson(fetchFn, preset.revokeUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: formBody({ token }), timeoutMs: 10_000 }, preset.name);
  } catch { /* gone already, or offline */ }
}

/** Only consent may create a slot. Renewal replaces the value of an existing slot. */
export async function storeRefreshToken(secrets: RuntimeServices['secrets'], preset: OAuthPreset, token: string, id?: string, options?: { updateOnly?: true; checkAccount: () => void }): Promise<string> {
  const label = `${preset.label} sign-in`;
  const guard = { updateOnly: options?.updateOnly, beforeWrite: providerWriteGuard(options?.checkAccount) };
  const saved = id || guard.updateOnly
    ? await secrets.save({ id, label, kind: 'token', value: token }, guard)
    : await secrets.save({ label, kind: 'token', value: token, source: preset.tokenHost,
      ...(preset.kind === 'google' ? { id: newId('sec'), createOnly: true, createdBy: SYSTEM_ID } : {}) }, guard);
  return saved.id;
}

export interface AccountTokensDeps {
  fetch: FetchFn;
  clock: RuntimeServices['clock'];
  secrets: RuntimeServices['secrets'];
  preset: OAuthPreset;
  /** The OAuth client of a source (the one its refresh token belongs to). */
  client(sourceId: string): Promise<OAuthClient>;
  current?(sourceId: string, generation: string, secretId: string): boolean;
}

/** Access tokens of the connected sources of one kind (memory only). */
export class AccountTokens {
  private readonly deps: AccountTokensDeps;
  private readonly held = new Map<string, { token: string; expiresAt: number }>();
  private readonly pending = new SharedProviderCalls<string>();

  constructor(deps: AccountTokensDeps) { this.deps = deps; }

  /** Keeps the access token the consent returned. */
  hold(key: string, token: string, expiresAt: number): void {
    this.held.set(key, { token, expiresAt });
  }

  /** Check the source first so a superseded grant cannot report its missing slot against a replacement. */
  check(sourceId: string, secretId: string, key = sourceId): void {
    if (this.deps.current && !this.deps.current(sourceId, key, secretId)) throw new WorkforceError('conflict', 'Calendar connection changed.');
    if (this.deps.preset.kind === 'google' && !this.deps.secrets.hasToken(secretId)) throw new ReconnectNeeded(this.deps.preset.name);
  }

  /** An access token of the source whose refresh token is vault entry `secretId` (`fresh`: refresh even when one is held). */
  async access(sourceId: string, secretId: string, fresh = false, key = sourceId): Promise<string> {
    checkProvider();
    const check = () => this.check(sourceId, secretId, key);
    check();
    const held = this.held.get(key);
    if (!fresh && held && held.expiresAt - EARLY_MS > this.deps.clock.now()) return held.token;
    return this.pending.run(key, () => this.renew(sourceId, secretId, key, check));
  }

  forget(key: string): void {
    this.held.delete(key);
  }

  /** The refresh token's value (for a revoke); undefined when the vault no longer has it. */
  async refreshToken(secretId: string): Promise<string | undefined> {
    try { return await this.deps.secrets.use(secretId, SYSTEM_ID, this.deps.preset.tokenHost); } catch { return undefined; }
  }

  private async readRefresh(secretId: string): Promise<string> {
    try { return await this.deps.secrets.use(secretId, SYSTEM_ID, this.deps.preset.tokenHost); }
    catch (error) {
      if (this.deps.preset.kind === 'google' && !(error instanceof WorkforceError && error.code === 'not_found')) {
        throw new WorkforceError('unavailable', 'Google sign-in is unavailable.');
      }
      throw new ReconnectNeeded(this.deps.preset.name);
    }
  }

  private async renew(sourceId: string, secretId: string, key: string, check: () => void): Promise<string> {
    const refresh = await this.readRefresh(secretId);
    check();
    const client = await this.deps.client(sourceId);
    check();
    const answer = await refreshAccess(this.deps.fetch, this.deps.preset, client, refresh, this.deps.clock.now());
    check();
    checkProvider();
    // The slot can disappear or change while the provider answers, even without token rotation.
    if (this.deps.preset.kind === 'google') {
      if (await this.readRefresh(secretId) !== refresh) throw new WorkforceError('conflict', 'Calendar connection changed.');
      check();
    }
    if (answer.refreshToken && answer.refreshToken !== refresh) {
      try { await storeRefreshToken(this.deps.secrets, this.deps.preset, answer.refreshToken, secretId, { updateOnly: true, checkAccount: check }); }
      catch (error) {
        if (error instanceof WorkforceError && error.code === 'not_found') throw new ReconnectNeeded(this.deps.preset.name);
        throw error;
      }
      check();
    }
    checkProvider();
    this.hold(key, answer.accessToken, answer.expiresAt);
    return answer.accessToken;
  }
}

export interface AccountConsentDeps {
  d: ProviderDeps;
  preset: OAuthPreset;
  tokens: AccountTokens;
  /** The OAuth client `clientId` belongs to (its secret when one is known). */
  client(clientId: string): Promise<OAuthClient>;
  /** Whether `clientId` is Autark's built-in app (a failed sign-in then points at the person's own app). */
  builtIn?(clientId: string): boolean;
  /**
   * After the exchange, before the source is written: what the account says of itself with what the consent returned – its
   * label (the address) and kv state of the provider's own (Microsoft: the address, the meeting link kind; Google: the
   * account's stable id from the ID token). Google needs a verified account before it can sync.
   */
  describe?(grant: { accessToken: string; idToken?: string; clientId: string }): Promise<{ label?: string; state?: Partial<SourceState> }>;
}

/** The browser consent of one kind of account: opens it, and once the person agreed makes or renews the owner's source. */
export class AccountConsent {
  private readonly c: AccountConsentDeps;
  private opening?: Promise<LoopbackListener>;
  private consent?: LoopbackListener;
  /** The last consent's failure (user-safe), until the next consent starts or succeeds. */
  lastError?: string;
  /** A consent is open in the browser. */
  waiting = false;

  constructor(c: AccountConsentDeps) { this.c = c; }

  /** Opens the consent in the browser (`clientId`: the configured client); the source appears once the person agreed. */
  async connect(ownerId: string, clientId: string): Promise<{ authUrl: string }> {
    const { d, preset } = this.c;
    if (preset.kind === 'google') this.stop(); else this.consent?.close();
    this.lastError = undefined;
    const previous = preset.kind === 'google' ? d.repo.list(ownerId).find((source) => source.kind === 'google') : undefined;
    const opening = openLoopback({ ports: [0], path: '', timers: d.timers, server: d.loopback });
    this.opening = opening;
    const consent = await opening;
    if (preset.kind === 'google' && opening !== this.opening) {
      consent.close();
      throw new WorkforceError('cancelled', 'The sign-in was cancelled.');
    }
    this.opening = undefined;
    const authUrl = consent.address(preset.authUrl, { client_id: clientId, response_type: 'code', scope: preset.scopes.join(' '), ...preset.params });
    this.consent = consent;
    this.waiting = true;
    let consented = false;
    void consent.answer.then((answer) => { consented = true; return this.complete(ownerId, clientId, answer, consent, previous); })
      .catch((error: unknown) => {
        if (this.consent !== consent) return; // replaced by a newer consent
        const said = error instanceof WorkforceError ? error.message : `${preset.label} was not connected.`; // user-safe sentences only
        // an own app is the way out only where the app is the problem: the consent page, or a refused client
        const appRefused = !consented || (error instanceof WorkforceError && error.code === 'bad_request');
        this.lastError = preset.ownAppHint && appRefused && this.c.builtIn?.(clientId) ? `${said} ${preset.ownAppHint}` : said;
        d.s.log?.info('calendar consent ended without a connection', { kind: preset.kind, reason: error instanceof WorkforceError ? error.code : 'error' });
      })
      .finally(() => {
        if (this.consent !== consent) return;
        this.consent = undefined;
        this.waiting = false;
        d.changed();
      });
    try { await d.s.host?.openExternal(authUrl); } catch (error) {
      d.s.log?.warn('calendar consent page did not open', { kind: preset.kind, error: String(error).slice(0, 120) }); // the UI offers the link
    }
    return { authUrl };
  }

  stop(): void {
    this.opening = undefined;
    this.consent?.close();
    this.consent = undefined;
    this.waiting = false;
  }

  private async complete(ownerId: string, clientId: string, answer: { code: string; verifier: string; redirectUri: string },
    consent: LoopbackListener, previous?: SourceRecord): Promise<void> {
    const { d, preset, tokens } = this.c;
    const google = preset.kind === 'google';
    const lookup = () => d.repo.list(ownerId).find((source) => source.kind === preset.kind);
    const now = d.s.clock.now();
    const granted = await exchangeCode(d.fetch, preset, await this.c.client(clientId), answer, now);
    const scopes = granted.scope.split(/\s+/).filter(Boolean);
    if (!preset.enough(scopes)) throw new WorkforceError('forbidden', `${preset.name} calendar access was not granted.`);
    let about: { label?: string; state?: Partial<SourceState> } = {};
    try { about = (await this.c.describe?.({ accessToken: granted.accessToken, clientId, ...(granted.idToken ? { idToken: granted.idToken } : {}) })) ?? {}; } catch (error) {
      d.s.log?.info('calendar account did not describe itself', { kind: preset.kind, error: error instanceof Error ? error.message.slice(0, 120) : 'error' });
    }
    if (google && this.consent !== consent) return;
    const existing = google ? previous : lookup();
    const generation = google ? googleGeneration(ownerId, about.state?.account) : undefined;
    const unverified = google && !generation;
    const status = unverified ? 'reconnect' : 'ok';
    const checkAccount = () => {
      if (google) {
        const live = lookup();
        if (this.consent !== consent || live?.id !== existing?.id || live?.secretId !== existing?.secretId || live?.generation !== existing?.generation) {
          throw new WorkforceError('conflict', 'Calendar connection changed.');
        }
      }
    };
    // A grant gets its own vault slot. Check the original connection both at encryption's end and in the row transaction.
    const secretId = unverified ? undefined : await storeRefreshToken(d.s.secrets, preset, granted.refreshToken, google ? undefined : existing?.secretId, { checkAccount });
    const label = about.label?.trim().slice(0, 80);
    const id = existing?.id ?? newId('cal', now);
    const save = () => {
      checkAccount();
      const before: SourceState = existing ? d.repo.state(id) : {};
      if (existing) {
        const sameAccount = !google || (!!generation && before.account === about.state?.account);
        const sameClient = sameAccount && before.clientId === clientId;
        d.repo.patch(id, { secretId: secretId ?? null, writable: true, status, error: unverified ? CONNECT_ONCE : null,
          label: sameAccount ? undefined : preset.label, writeCalendarId: sameClient ? undefined : null,
          syncToken: google || !sameClient ? null : undefined, lastSyncAt: google ? null : undefined });
      } else {
        d.repo.insert({ id, ownerId, kind: preset.kind, label: label || preset.label, visible: true, writable: true, secretId, status, error: unverified ? CONNECT_ONCE : undefined, createdAt: now });
      }
      d.repo.setState(id, google ? { account: about.state?.account, generation, clientId, scopes }
        : { ...before, account: undefined, ...about.state, clientId, scopes, horizon: undefined }, now);
    };
    try {
      if (!google) save();
      else if (existing) d.rows.clear(existing, save);
      else d.s.db.tx(save);
    } catch (error) {
      if (google && secretId && d.repo.get(id)?.secretId !== secretId) d.s.secrets.remove(secretId);
      throw error;
    }
    if (existing?.generation) tokens.forget(existing.generation);
    if (google && existing?.secretId) d.s.secrets.remove(existing.secretId);
    if (!unverified) tokens.hold(generation ?? id, granted.accessToken, granted.expiresAt);
    d.s.log?.info('calendar account connected', { kind: preset.kind, sourceId: id, renewed: Boolean(existing) });
    d.connected(id);
  }
}
