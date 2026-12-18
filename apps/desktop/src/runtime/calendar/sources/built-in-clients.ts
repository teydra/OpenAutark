// Autark's default desktop sign-in for Google and Microsoft (calendars and mailboxes), and which client a sign-in uses.
// The tagged release builds inject Google's Desktop app values (only into the local Node runtimes).
// Source builds without the Google values use the company's own app instead. Microsoft's Entra registration
// is a multi-tenant public client (including personal accounts), so its public ID can live here with no secret.
// Settings (calendar.googleClientId / googleSecretId / microsoftClientId) and environment overrides take precedence;
// WORKFORCE_OAUTH_BUILT_IN=off disables the defaults.
// Owns: these defaults, builtInClients(), configuredClientId() and oauthClient(). Never: a user token.

import { SYSTEM_ID } from '../../../shared/ids.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { GOOGLE_TOKEN_HOST } from './google-auth.ts';
import type { OAuthClient } from './oauth-account.ts';

declare const __AUTARK_GOOGLE_OAUTH__: { clientId: string; clientSecret: string } | null | undefined;

export const BUILT_IN_MICROSOFT_CLIENT_ID = '5affe340-dfe3-4b5b-a953-1f462ac78e14';

export interface BuiltInClients { googleClientId?: string; googleClientSecret?: string; microsoftClientId?: string }
type Env = Readonly<Record<string, string | undefined>>;
/** Where a sign-in's client comes from. */
export interface ClientSources { settings?: Pick<RuntimeServices['settings'], 'get'>; secrets: Pick<RuntimeServices['secrets'], 'use'>; env: Env }

/** The built-in clients, none when the environment switches them off. */
export function builtInClients(env: Env = {}): BuiltInClients {
  if (env.WORKFORCE_OAUTH_BUILT_IN?.trim().toLowerCase() === 'off') return {};
  const google = typeof __AUTARK_GOOGLE_OAUTH__ === 'undefined' ? null : __AUTARK_GOOGLE_OAUTH__;
  return {
    ...(google?.clientId && google.clientSecret ? { googleClientId: google.clientId, googleClientSecret: google.clientSecret } : {}),
    microsoftClientId: BUILT_IN_MICROSOFT_CLIENT_ID,
  };
}

/** The client id to sign in with: the company's own app (settings, then the environment), else Autark's built-in one. */
export function configuredClientId(kind: 'google' | 'microsoft', c: Pick<ClientSources, 'settings' | 'env'>): string | undefined {
  let fromSettings: string | undefined;
  try { const calendar = c.settings?.get().calendar; fromSettings = (kind === 'google' ? calendar?.googleClientId : calendar?.microsoftClientId)?.trim() || undefined; } catch { /* no settings: the environment only */ }
  const fromEnv = (kind === 'google' ? c.env.WORKFORCE_GOOGLE_CLIENT_ID : c.env.WORKFORCE_MICROSOFT_CLIENT_ID)?.trim() || undefined;
  const builtIn = builtInClients(c.env);
  return fromSettings ?? fromEnv ?? (kind === 'google' ? builtIn.googleClientId : builtIn.microsoftClientId);
}

/** The OAuth client of `clientId`: Microsoft's is public (the id only); Google's has its secret when one is known. */
export async function oauthClient(kind: 'google' | 'microsoft', clientId: string, c: ClientSources): Promise<OAuthClient> {
  if (kind === 'microsoft') return { clientId };
  let secretId: string | undefined;
  let configuredId: string | undefined;
  try { const calendar = c.settings?.get().calendar; secretId = calendar?.googleSecretId; configuredId = calendar?.googleClientId?.trim(); } catch { /* none */ }
  const builtIn = builtInClients(c.env);
  const isBuiltIn = clientId === builtIn.googleClientId;
  if (secretId && (configuredId ? configuredId === clientId : !isBuiltIn)) {
    try { return { clientId, clientSecret: await c.secrets.use(secretId, SYSTEM_ID, GOOGLE_TOKEN_HOST) }; } catch { /* removed from the vault: try the environment */ }
  }
  if (isBuiltIn) return { clientId, clientSecret: builtIn.googleClientSecret };
  const envSecret = c.env.WORKFORCE_GOOGLE_CLIENT_SECRET?.trim();
  if (envSecret && (!c.env.WORKFORCE_GOOGLE_CLIENT_ID || c.env.WORKFORCE_GOOGLE_CLIENT_ID.trim() === clientId)) return { clientId, clientSecret: envSecret };
  return { clientId };
}
