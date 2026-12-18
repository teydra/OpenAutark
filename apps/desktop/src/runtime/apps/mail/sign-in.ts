// Mailboxes reached by signing in with the account instead of a password (feedback 1.1.6: Gmail and Microsoft 365 refuse
// password logins over IMAP/SMTP for most accounts). It is the calendar's OAuth island again
// (calendar/sources/oauth-account.ts): the consent in the system browser on the loopback (apps/oauth/loopback.ts, PKCE),
// the code exchanged, the refresh token stored in the vault, access tokens kept in memory and renewed before they expire –
// with the same client as the calendar sign-in (built-in-clients.ts: the company's own app, else Autark's built-in one).
// imap.ts / smtp.ts send the access token with SASL XOAUTH2. Google's mail scope is restricted: Autark's built-in Google
// app shows Google's "unverified app" warning until it passes Google's verification; the company's own app avoids it.
// Owns: the mail scopes and these sign-ins. Never: a token in a log, an error text or the UI.

import { WorkforceError } from '../../../shared/errors.ts';
import type { MailSignInKind } from '../../../shared/model/apps.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import { configuredClientId, oauthClient, type ClientSources } from '../../calendar/sources/built-in-clients.ts';
import { GOOGLE_AUTH_URL, GOOGLE_REVOKE_URL, GOOGLE_TOKEN_HOST, GOOGLE_TOKEN_URL } from '../../calendar/sources/google-auth.ts';
import { globalFetch, type FetchFn } from '../../calendar/sources/http.ts';
import { MICROSOFT_PRESET } from '../../calendar/sources/microsoft/index.ts';
import { AccountTokens, exchangeCode, ReconnectNeeded as GrantGone, storeRefreshToken, type OAuthPreset } from '../../calendar/sources/oauth-account.ts';
import { openLoopback, type LoopbackListener, type LoopbackServerFactory } from '../oauth/loopback.ts';
import { McpTransportError, ReconnectNeeded } from '../types.ts';

const GMAIL_SCOPE = 'https://mail.google.com/';
const OUTLOOK_IMAP = 'https://outlook.office.com/IMAP.AccessAsUser.All';

export const MAIL_PRESETS: Record<MailSignInKind, OAuthPreset> = {
  google: {
    kind: 'google', name: 'Google', label: 'Gmail', authUrl: GOOGLE_AUTH_URL, tokenUrl: GOOGLE_TOKEN_URL, tokenHost: GOOGLE_TOKEN_HOST,
    revokeUrl: GOOGLE_REVOKE_URL, scopes: [GMAIL_SCOPE], params: { access_type: 'offline', prompt: 'consent' },
    enough: (granted) => granted.includes(GMAIL_SCOPE),
  },
  microsoft: {
    ...MICROSOFT_PRESET, label: 'Outlook mail', scopes: ['offline_access', OUTLOOK_IMAP, 'https://outlook.office.com/SMTP.Send'],
    enough: (granted) => granted.some((scope) => scope.toLowerCase() === OUTLOOK_IMAP.toLowerCase()),
  },
};

/** The way back once a sign-in no longer works. */
export const signInAgain = (kind: MailSignInKind): string =>
  `The ${MAIL_PRESETS[kind].name} sign-in of this mailbox expired or was withdrawn – sign in again (Settings › Apps › Add email).`;

export interface MailSignInDeps extends ClientSources {
  secrets: RuntimeServices['secrets'];
  clock: RuntimeServices['clock'];
  openExternal(url: string): Promise<void> | void;
  fetch?: FetchFn;
  timers?: Timers;
  loopback?: LoopbackServerFactory;
}

export class MailSignIn {
  private readonly d: MailSignInDeps;
  private readonly tokens: Record<MailSignInKind, AccountTokens>;
  private open?: LoopbackListener;

  constructor(d: MailSignInDeps) {
    this.d = d;
    const tokens = (kind: MailSignInKind) => new AccountTokens({
      fetch: d.fetch ?? globalFetch, clock: d.clock, secrets: d.secrets, preset: MAIL_PRESETS[kind],
      client: async () => {
        const clientId = configuredClientId(kind, d);
        if (!clientId) throw new GrantGone(MAIL_PRESETS[kind].name);
        return oauthClient(kind, clientId, d);
      },
    });
    this.tokens = { google: tokens('google'), microsoft: tokens('microsoft') };
  }

  /** Opens the account's consent in the browser and, once the person agreed, keeps the sign-in in the vault. */
  async signIn(kind: MailSignInKind, address: string): Promise<{ secretId: string }> {
    const preset = MAIL_PRESETS[kind];
    const clientId = configuredClientId(kind, this.d);
    if (!clientId) throw new WorkforceError('unavailable', `${preset.name} sign-in has no app in this build – set your own under Settings › Calendar › Advanced, or use an app password.`);
    this.open?.close();
    const consent = await openLoopback({ ports: [0], path: '', ...(this.d.timers ? { timers: this.d.timers } : {}), ...(this.d.loopback ? { server: this.d.loopback } : {}) });
    this.open = consent;
    try {
      await this.d.openExternal(consent.address(preset.authUrl, { client_id: clientId, response_type: 'code', scope: preset.scopes.join(' '), login_hint: address, ...preset.params }));
      const answer = await consent.answer;
      const granted = await exchangeCode(this.d.fetch ?? globalFetch, preset, await oauthClient(kind, clientId, this.d), answer, this.d.clock.now());
      if (!preset.enough(granted.scope.split(/\s+/))) throw new WorkforceError('forbidden', `${preset.name} did not grant mail access – sign in again and allow it.`);
      const secretId = await storeRefreshToken(this.d.secrets, preset, granted.refreshToken);
      this.tokens[kind].hold(secretId, granted.accessToken, granted.expiresAt);
      return { secretId };
    } finally {
      consent.close();
      if (this.open === consent) this.open = undefined;
    }
  }

  /** An access token of the sign-in in vault entry `secretId` (`fresh`: a new one even when one is held). */
  async access(kind: MailSignInKind, secretId: string, fresh = false): Promise<string> {
    try {
      return await this.tokens[kind].access(secretId, secretId, fresh);
    } catch (error) {
      // gone, revoked, or the client changed since: only a new sign-in helps; anything else is tried again later
      if (error instanceof GrantGone || (error instanceof WorkforceError && (error.code === 'bad_request' || error.code === 'not_found'))) throw new ReconnectNeeded(signInAgain(kind));
      throw new McpTransportError(error instanceof Error ? error.message : `${MAIL_PRESETS[kind].name} sign-in failed.`, false);
    }
  }

  close(): void { this.open?.close(); this.open = undefined; }
}
