// The agents' own Google grant for the Calendar MCP door (google-mcp.ts). Google's Workspace AI tools rule asks that AI
// agents sign in under their own OAuth client, apart from the client of the person's calendar view (sources/google.ts):
// one desktop consent per connected Google calendar on the loopback listener (PKCE), the refresh token behind AgentVault,
// the access token in memory. And the one place that tells the rest a Google calendar is gone: the event
// source-disconnected, on Remove and on a revoked sign-in seen by either client.
// Owns: that grant and that event. Never: a token in a log or an error text, or the other client's token.

import { WorkforceError } from '../../shared/errors.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import type { RuntimeServices } from '../contracts.ts';
import { openLoopback, type LoopbackListener, type LoopbackServerFactory } from '../apps/oauth/loopback.ts';
import type { Timers } from '../flow/timers.ts';
import { KvRepo } from '../store/kv.ts';
import { builtInClients } from './sources/built-in-clients.ts';
import { accountOfIdToken } from './sources/google-account.ts';
import { GOOGLE_AUTH_URL, GOOGLE_REVOKE_URL, GOOGLE_TOKEN_HOST, GOOGLE_TOKEN_URL } from './sources/google-auth.ts';
import type { FetchFn } from './sources/http.ts';
import { exchangeCode, ReconnectNeeded, refreshAccess, revokeToken, type OAuthClient, type OAuthPreset } from './sources/oauth-account.ts';
import { SourcesRepo, type SourceRecord } from './sources/repo.ts';

const SCOPE_EVENTS = 'https://www.googleapis.com/auth/calendar.events';
/** What the agents ask for: events and the list of calendars; openid names the account, so it is the connected one. */
export const AGENT_SCOPES: readonly string[] = ['openid', SCOPE_EVENTS, 'https://www.googleapis.com/auth/calendar.calendarlist.readonly'];

const PRESET: OAuthPreset = {
  kind: 'google', name: 'Google', label: 'Google Calendar for agents', authUrl: GOOGLE_AUTH_URL, tokenUrl: GOOGLE_TOKEN_URL, tokenHost: GOOGLE_TOKEN_HOST,
  revokeUrl: GOOGLE_REVOKE_URL, scopes: AGENT_SCOPES, params: { access_type: 'offline', prompt: 'consent' },
  enough: (granted) => granted.includes(SCOPE_EVENTS),
};

const GRANTS = 'calendar-agent-grant';
const KNOWN = 'calendar-google-known';
const VAULT = 'calendar-agent-vault';
/** Refresh this long before Google's expiry. */
const EARLY_MS = 60_000;

export const NOT_SIGNED_IN = 'Agents are not signed in to this Google calendar: calendar.connect action google_agents gives the sign-in link for the person.';

/** Where the grant keeps its refresh token: versioned, no lease. The rebuild's vault takes this place. */
export interface AgentVault {
  get(key: string): Promise<{ value: string; version: number } | undefined>;
  /** Writes `value` over version `over` (0: none yet) and answers the new one; another version there: refused. */
  put(key: string, value: string, over: number): Promise<number>;
  delete(key: string): Promise<void>;
}

export type GrantServices = Pick<RuntimeServices, 'db' | 'bus' | 'clock' | 'log' | 'secrets' | 'settings'> & Partial<Pick<RuntimeServices, 'host'>>;
export interface GrantOptions {
  env?: Readonly<Record<string, string | undefined>>;
  fetch?: typeof fetch;
  vault?: AgentVault;
  timers?: Timers;
  loopback?: LoopbackServerFactory;
}

/** The vault of today: the secrets catalog (hidden entries no agent can use), its version in kv. */
export function localAgentVault(s: Pick<RuntimeServices, 'db' | 'secrets' | 'clock'>): AgentVault {
  const kv = new KvRepo(s.db);
  const held = (key: string) => kv.get<{ secretId: string; version: number }>(VAULT, key);
  return {
    async get(key) {
      const entry = held(key);
      if (!entry) return undefined;
      try { return { value: await s.secrets.use(entry.secretId, SYSTEM_ID, GOOGLE_TOKEN_HOST), version: entry.version }; } catch { return undefined; }
    },
    async put(key, value, over) {
      const entry = held(key);
      if ((entry?.version ?? 0) !== over) throw new WorkforceError('conflict', 'The sign-in was renewed meanwhile.');
      const saved = await s.secrets.save({ ...(entry ? { id: entry.secretId } : {}), label: `${PRESET.label} sign-in`, kind: 'token', value, source: GOOGLE_TOKEN_HOST, createdBy: SYSTEM_ID });
      kv.set(VAULT, key, { secretId: saved.id, version: over + 1 }, s.clock.now());
      return over + 1;
    },
    async delete(key) {
      const entry = held(key);
      if (!entry) return;
      kv.delete(VAULT, key);
      try { s.secrets.remove(entry.secretId); } catch { /* gone already */ }
    },
  };
}

interface Known { user: string; lost: boolean; account?: string }

export class AgentGrants {
  private readonly s: GrantServices;
  private readonly options: GrantOptions;
  private readonly repo: SourcesRepo;
  private readonly kv: KvRepo;
  private readonly vault: AgentVault;
  private readonly access = new Map<string, { token: string; expiresAt: number }>();
  private readonly pending = new Map<string, Promise<string>>();
  private consent?: LoopbackListener;
  private offs: Array<() => void> = [];
  /** The last consent's failure (user-safe), until the next one starts. */
  lastError?: string;

  constructor(s: GrantServices, options: GrantOptions = {}) {
    this.s = s;
    this.options = options;
    this.repo = new SourcesRepo(s.db);
    this.kv = new KvRepo(s.db);
    this.vault = options.vault ?? localAgentVault(s);
  }

  start(): void {
    this.offs = [
      this.s.bus.on('calendar.sources', () => this.reconcile()),
      this.s.bus.on('source-disconnected', ({ connectionId }) => { void this.drop(connectionId).catch((error: unknown) => this.s.log.warn('calendar agents: the sign-in was not dropped', { error: String(error).slice(0, 120) })); }),
    ];
    this.reconcile();
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    this.consent?.close();
    this.consent = undefined;
  }

  /** The agents' Google client id: the person's own app (settings, then the environment), else Autark's built-in one –
   *  the same order as the client of the person's view (sources/google.ts), with keys of its own. */
  clientId(): string | undefined {
    const env = this.env();
    return this.ownClient().id ?? (env.WORKFORCE_GOOGLE_AGENTS_CLIENT_ID?.trim() || undefined) ?? builtInClients(env).googleAgentsClientId;
  }

  private async client(): Promise<OAuthClient | undefined> {
    const clientId = this.clientId();
    if (!clientId) return undefined;
    const env = this.env();
    const builtIn = builtInClients(env);
    if (clientId === builtIn.googleAgentsClientId) return { clientId, clientSecret: builtIn.googleAgentsClientSecret };
    const own = this.ownClient();
    if (own.id === clientId && own.secretId) {
      try { return { clientId, clientSecret: await this.s.secrets.use(own.secretId, SYSTEM_ID, GOOGLE_TOKEN_HOST) }; } catch { /* removed from the vault: try the environment */ }
    }
    const secret = env.WORKFORCE_GOOGLE_AGENTS_CLIENT_SECRET?.trim();
    const envId = env.WORKFORCE_GOOGLE_AGENTS_CLIENT_ID?.trim();
    return { clientId, ...(secret && (!envId || envId === clientId) ? { clientSecret: secret } : {}) };
  }

  private env(): Readonly<Record<string, string | undefined>> { return this.options.env ?? process.env; }

  private ownClient(): { id?: string; secretId?: string } {
    try {
      const calendar = this.s.settings.get().calendar;
      return { id: calendar?.googleAgentsClientId?.trim() || undefined, secretId: calendar?.googleAgentsSecretId };
    } catch { return {}; }
  }

  /** The person signed the agents in to this calendar. */
  signedIn(sourceId: string): boolean { return this.kv.has(GRANTS, sourceId); }

  /** Opens the agents' consent in the browser; the link is the person's to confirm. */
  async connect(sourceId: string): Promise<{ authUrl: string }> {
    const source = this.google(sourceId);
    if (!source) throw new WorkforceError('not_found', 'No connected Google calendar with this id (calendar.connect list shows them).');
    const client = await this.client();
    if (!client) throw new WorkforceError('unavailable', 'This build has no Google sign-in for agents.');
    this.consent?.close();
    this.lastError = undefined;
    const consent = await openLoopback({ ports: [0], path: '', ...(this.options.timers ? { timers: this.options.timers } : {}), ...(this.options.loopback ? { server: this.options.loopback } : {}) });
    this.consent = consent;
    const authUrl = consent.address(PRESET.authUrl, { client_id: client.clientId, response_type: 'code', scope: AGENT_SCOPES.join(' '), ...PRESET.params, ...(source.label.includes('@') ? { login_hint: source.label } : {}) });
    void consent.answer.then((answer) => this.complete(sourceId, client, answer)).catch((error: unknown) => {
      if (this.consent !== consent) return; // replaced by a newer consent
      this.lastError = error instanceof WorkforceError ? error.message : 'The agents were not signed in.';
      this.s.log.info('calendar agents: consent ended without a sign-in', { reason: error instanceof WorkforceError ? error.code : 'error' });
    });
    try { await this.s.host?.openExternal(authUrl); } catch (error) { this.s.log.warn('calendar agents: the consent page did not open', { error: String(error).slice(0, 120) }); }
    return { authUrl };
  }

  /** An access token of the agents' grant (`fresh`: renew even when one is held). */
  token(sourceId: string, fresh = false): Promise<string> {
    const held = this.access.get(sourceId);
    if (!fresh && held && held.expiresAt - EARLY_MS > this.s.clock.now()) return Promise.resolve(held.token);
    let running = this.pending.get(sourceId);
    if (!running) {
      running = this.renew(sourceId).finally(() => this.pending.delete(sourceId));
      this.pending.set(sourceId, running);
    }
    return running;
  }

  /** Google no longer takes the agents' sign-in: everyone hears it, and this grant goes with it (start()'s listener). */
  revoked(sourceId: string): void {
    const source = this.google(sourceId);
    if (source) this.tell(sourceId, source.ownerId);
  }

  private google(sourceId: string): SourceRecord | undefined {
    const source = this.repo.get(sourceId);
    return source?.kind === 'google' ? source : undefined;
  }

  private async renew(sourceId: string): Promise<string> {
    const stored = await this.vault.get(sourceId);
    const client = await this.client();
    if (!stored || !client || !this.signedIn(sourceId)) throw new WorkforceError('unavailable', NOT_SIGNED_IN);
    let answer;
    try { answer = await refreshAccess(this.fetchFn(), PRESET, client, stored.value, this.s.clock.now()); } catch (error) {
      if (!(error instanceof ReconnectNeeded)) throw error;
      this.revoked(sourceId);
      throw new WorkforceError('unavailable', NOT_SIGNED_IN);
    }
    if (answer.refreshToken && answer.refreshToken !== stored.value) await this.vault.put(sourceId, answer.refreshToken, stored.version).catch(() => undefined); // someone else renewed first: theirs stands
    this.access.set(sourceId, { token: answer.accessToken, expiresAt: answer.expiresAt });
    return answer.accessToken;
  }

  private async complete(sourceId: string, client: OAuthClient, consent: { code: string; verifier: string; redirectUri: string }): Promise<void> {
    const granted = await exchangeCode(this.fetchFn(), PRESET, client, consent, this.s.clock.now());
    if (!PRESET.enough(granted.scope.split(/\s+/))) throw new WorkforceError('forbidden', 'Google Calendar access was not granted to the agents.');
    const source = this.google(sourceId);
    if (!source) return;
    const wanted = this.repo.state(sourceId).account;
    if (wanted && accountOfIdToken(granted.idToken, client.clientId) !== wanted) {
      throw new WorkforceError('conflict', `That was another Google account. Sign the agents in with the account of "${source.label}".`);
    }
    await this.vault.put(sourceId, granted.refreshToken, (await this.vault.get(sourceId))?.version ?? 0);
    this.access.set(sourceId, { token: granted.accessToken, expiresAt: granted.expiresAt });
    this.kv.set(GRANTS, sourceId, { since: this.s.clock.now() }, this.s.clock.now());
    this.s.log.info('calendar agents signed in', { sourceId });
    this.s.bus.emit('calendar.sources', { ownerId: source.ownerId });
  }

  /** Ends the grant of one calendar: nothing of it stays here, and Google is told. */
  private async drop(sourceId: string): Promise<void> {
    this.access.delete(sourceId);
    if (!this.kv.delete(GRANTS, sourceId)) return;
    const stored = await this.vault.get(sourceId);
    await this.vault.delete(sourceId);
    if (stored) await revokeToken(this.fetchFn(), PRESET, stored.value);
  }

  /** Compares the Google calendars with the ones seen last: a removed or signed-out one is told once. */
  private reconcile(): void {
    const known = new Map(this.kv.list<Known>(KNOWN).map((entry) => [entry.key, entry.value]));
    for (const source of this.repo.list().filter((one) => one.kind === 'google')) {
      const before = known.get(source.id);
      known.delete(source.id);
      const account = this.repo.state(source.id).account ?? before?.account;
      const next: Known = { user: source.ownerId, lost: source.status === 'reconnect', ...(account ? { account } : {}) };
      if (before?.lost !== next.lost || before?.account !== next.account) this.kv.set(KNOWN, source.id, next, this.s.clock.now());
      if (next.lost && before && !before.lost) this.tell(source.id, source.ownerId);
      else if (before?.account && before.account !== account) void this.drop(source.id).catch(() => undefined); // the agents' grant was the old account's
    }
    for (const [id, gone] of known) {
      this.kv.delete(KNOWN, id);
      this.tell(id, gone.user);
    }
  }

  private tell(connectionId: string, user: string): void {
    this.s.bus.emit('source-disconnected', { connectionId, provider: 'google', user });
  }

  private fetchFn(): FetchFn {
    const run = this.options.fetch ?? fetch;
    return (url, init) => run(url, init);
  }
}
