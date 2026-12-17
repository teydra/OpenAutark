// One GitHub sign-in for the whole app (task 3.1.152; design: Felix 09.12.2026, workspace dev/github-signin/DESIGN.md):
// GitHub's device flow, as `gh auth login` does it – Autark asks github.com for a code, the person enters it at
// github.com/login/device, Autark polls until GitHub hands out the token. GitHub offers no dynamic registration (DCR) and
// no client metadata documents, so the connected apps' sign-in (apps/oauth) cannot serve it; an OAuth App's device flow
// needs only its public client id. The token is one secrets-catalog entry with a fixed id (GITHUB_SECRET_ID): the GitHub
// connected app, skill installs and every agent (GH_TOKEN=secret://sec_github-signin) read that one handle. OAuth App
// tokens do not expire, so there is nothing to refresh; signing out removes the entry (the person revokes the app at
// github.com/settings/applications).
// State: kv 'github' / 'signin' – the login and when; the token only in the vault.
// Owns: the device flow, the stored sign-in and its removal. Never: logs, returns or shows the token, or stars anything
// (the star is a feed task: resources/tasks/2026-12-17-github-star.md).

import type { RuntimeServices } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Timers } from '../../shared/flow/timers.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { GITHUB_CLIENT_ID, GITHUB_SCOPE, GITHUB_SECRET_ID, ORG_APPROVAL_HINT, type GitHubSignIn } from '../../shared/model/github.ts';
import { callJson, record, safeCode, type FetchLike } from '../apps/oauth/http.ts';
import { KvRepo } from '../store/kv.ts';

export const GITHUB_NS = 'github';
const SIGNIN_KEY = 'signin';
const DEVICE_CODE_URL = 'https://github.com/login/device/code';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const GITHUB_API = 'https://api.github.com';
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
/** GitHub's default poll interval; slow_down adds 5 s (docs: "Device flow"). */
const MIN_INTERVAL_S = 5;
const LOGIN = /^[A-Za-z0-9-]{1,39}$/;

type Services = Pick<RuntimeServices, 'db' | 'secrets' | 'log' | 'clock'>;

export interface SignInDeps {
  fetch?: FetchLike;
  timers?: Timers;
  clientId?: string;
}

/** The headers of an authenticated GitHub API call. */
export const apiHeaders = (token: string): Record<string, string> => ({
  accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28', 'user-agent': 'Autark',
});

/** Sentences for the person – never GitHub's own text. */
const ENDED: Record<string, string> = {
  expired_token: 'The code expired. Start the sign-in again.',
  access_denied: 'The sign-in was cancelled on GitHub.',
  device_flow_disabled: 'GitHub refused this sign-in. Please tell the Autark makers (feedback).',
  incorrect_client_credentials: 'GitHub refused this sign-in. Please tell the Autark makers (feedback).',
};

const realTimers: Timers = { set: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, clear: (t) => clearTimeout(t as NodeJS.Timeout) };

export class GitHubSignInService {
  private readonly s: Services;
  private readonly fetch: FetchLike;
  private readonly timers: Timers;
  private readonly clientId: string;
  private waiting?: { userCode: string; verificationUri: string; expiresAt: number; deviceCode: string; interval: number; timer?: unknown; run: number };
  private error?: string;
  private runs = 0;
  private readonly listeners = new Set<(view: GitHubSignIn) => void>();

  constructor(s: Services, deps: SignInDeps = {}) {
    this.s = s;
    this.fetch = deps.fetch ?? ((url, init) => fetch(url, init));
    this.timers = deps.timers ?? realTimers;
    this.clientId = deps.clientId ?? GITHUB_CLIENT_ID;
  }

  private get kv(): KvRepo { return new KvRepo(this.s.db); }

  private stored(): { login: string; at: number } | undefined {
    const value = this.kv.get<{ login?: unknown; at?: unknown }>(GITHUB_NS, SIGNIN_KEY);
    if (!value || typeof value.login !== 'string' || typeof value.at !== 'number') return undefined;
    return this.s.secrets.list().some((secret) => secret.id === GITHUB_SECRET_ID) ? { login: value.login, at: value.at } : undefined;
  }

  /** Signed in: the token is in the vault. */
  signedIn(): boolean { return this.stored() !== undefined; }

  view(): GitHubSignIn {
    const stored = this.stored();
    if (stored) return { state: 'signed-in', ...stored };
    const w = this.waiting;
    if (w && w.expiresAt > this.s.clock.now()) return { state: 'waiting', userCode: w.userCode, verificationUri: w.verificationUri, expiresAt: w.expiresAt };
    return { state: 'signed-out', ...(this.error ? { error: this.error } : {}) };
  }

  /** Hears every change of view() (the RPC layer pushes it to the windows). */
  observe(listener: (view: GitHubSignIn) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }

  private changed(): void {
    const view = this.view();
    for (const listener of this.listeners) { try { listener(view); } catch { /* a listener's own problem */ } }
  }

  /** Starts the device flow (a running one is replaced): the code the person enters on GitHub. */
  async begin(): Promise<GitHubSignIn> {
    this.cancel();
    this.error = undefined;
    const answer = record(await callJson<unknown>(this.fetch, DEVICE_CODE_URL, { form: { client_id: this.clientId, scope: GITHUB_SCOPE } }, 'GitHub'));
    const deviceCode = typeof answer?.device_code === 'string' ? answer.device_code : '';
    const userCode = typeof answer?.user_code === 'string' && /^[A-Z0-9-]{4,20}$/.test(answer.user_code) ? answer.user_code : '';
    const verificationUri = typeof answer?.verification_uri === 'string' && answer.verification_uri.startsWith('https://github.com/') ? answer.verification_uri : '';
    if (!deviceCode || !userCode || !verificationUri) {
      const code = safeCode(answer?.error);
      throw new WorkforceError('unavailable', code && ENDED[code] ? ENDED[code] : 'GitHub sent no sign-in code. Try again in a minute.');
    }
    const expiresIn = typeof answer?.expires_in === 'number' && answer.expires_in > 0 ? answer.expires_in : 900;
    const interval = Math.max(MIN_INTERVAL_S, typeof answer?.interval === 'number' ? answer.interval : MIN_INTERVAL_S);
    const run = ++this.runs;
    this.waiting = { userCode, verificationUri, deviceCode, interval, expiresAt: this.s.clock.now() + expiresIn * 1000, run };
    this.schedule(run);
    this.changed();
    return this.view();
  }

  /** Stops a running sign-in (the code on GitHub then expires unused). */
  cancel(): void {
    if (this.waiting?.timer !== undefined) this.timers.clear(this.waiting.timer);
    this.waiting = undefined;
  }

  private schedule(run: number): void {
    const w = this.waiting;
    if (!w || w.run !== run) return;
    w.timer = this.timers.set(() => { void this.poll(run); }, w.interval * 1000);
  }

  private end(run: number, error?: string): void {
    if (this.waiting?.run !== run) return;
    this.cancel();
    this.error = error;
    this.changed();
  }

  /** One poll; reschedules itself while GitHub says "pending". */
  async poll(run: number): Promise<void> {
    const w = this.waiting;
    if (!w || w.run !== run) return;
    if (w.expiresAt <= this.s.clock.now()) return this.end(run, ENDED.expired_token);
    let answer: Record<string, unknown> | undefined;
    try {
      answer = record(await callJson<unknown>(this.fetch, TOKEN_URL, { form: { client_id: this.clientId, device_code: w.deviceCode, grant_type: DEVICE_GRANT } }, 'GitHub'));
    } catch (error) {
      this.s.log.warn('github sign-in: poll failed', { error: error instanceof Error ? error.message : String(error) });
      return this.schedule(run); // a network hiccup: try again at the next interval
    }
    if (this.waiting?.run !== run) return;
    const token = typeof answer?.access_token === 'string' ? answer.access_token : '';
    if (!token) {
      const code = safeCode(answer?.error) ?? '';
      if (code === 'authorization_pending') return this.schedule(run);
      if (code === 'slow_down') { w.interval = Math.max(w.interval + 5, typeof answer?.interval === 'number' ? answer.interval : 0); return this.schedule(run); }
      return this.end(run, ENDED[code] ?? 'The GitHub sign-in did not finish. Start it again.');
    }
    try {
      await this.save(token);
      this.s.log.info('github sign-in done');
      this.end(run);
    } catch (error) {
      this.s.log.warn('github sign-in: token not stored', { error: error instanceof Error ? error.message : String(error) });
      this.end(run, 'Signed in on GitHub, but Autark could not store the sign-in. Try again.');
    }
  }

  /** The token's account, then the one catalog entry and the record. */
  private async save(token: string): Promise<void> {
    const user = record(await callJson<unknown>(this.fetch, `${GITHUB_API}/user`, { headers: apiHeaders(token) }, 'GitHub'));
    const login = typeof user?.login === 'string' && LOGIN.test(user.login) ? user.login : '';
    if (!login) throw new Error('GitHub named no account for the token');
    await this.s.secrets.save({
      id: GITHUB_SECRET_ID, label: `GitHub sign-in (@${login})`, kind: 'token', value: token, source: 'github.com', route: 'keys',
      description: `GitHub sign-in of @${login} (Settings › Apps), scopes "${GITHUB_SCOPE}": repositories, issues, pull requests and workflows. For git, gh and the GitHub API use GH_TOKEN=secret://${GITHUB_SECRET_ID}. ${ORG_APPROVAL_HINT} Revoke at https://github.com/settings/applications.`,
    });
    this.kv.set(GITHUB_NS, SIGNIN_KEY, { login, at: this.s.clock.now() }, this.s.clock.now());
  }

  /** Signs out: the catalog entry and the record go. */
  signOut(): GitHubSignIn {
    this.cancel();
    this.error = undefined;
    try { this.s.secrets.remove(GITHUB_SECRET_ID); } catch { /* already gone */ }
    this.kv.delete(GITHUB_NS, SIGNIN_KEY);
    this.changed();
    return this.view();
  }

  /** The token for one call of the app's own (undefined when signed out). */
  async token(domain = 'api.github.com'): Promise<string | undefined> {
    if (!this.signedIn()) return undefined;
    try { return await this.s.secrets.use(GITHUB_SECRET_ID, SYSTEM_ID, domain); } catch { return undefined; }
  }
}
