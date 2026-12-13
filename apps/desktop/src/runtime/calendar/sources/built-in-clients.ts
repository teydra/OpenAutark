// Autark's default desktop sign-in for Google Calendar and Outlook / Microsoft 365.
// The tagged release builds inject Google's Desktop app values (only into the local Node runtimes).
// Source builds without the Google values use the person's own app instead. Microsoft's Entra registration
// is a multi-tenant public client (including personal accounts), so its public ID can live here with no secret.
// Human sync clients can be overridden. Calendar MCP agents use only their injected client.
// WORKFORCE_OAUTH_BUILT_IN=off disables the defaults.
// Owns: these defaults and builtInClients(). Never: a user token.

declare const __AUTARK_GOOGLE_OAUTH__: { clientId: string; clientSecret: string } | null | undefined;
declare const __AUTARK_GOOGLE_AGENTS_OAUTH__: { clientId: string; clientSecret: string } | null | undefined;

export const BUILT_IN_MICROSOFT_CLIENT_ID = '5affe340-dfe3-4b5b-a953-1f462ac78e14';

export interface BuiltInClients { googleClientId?: string; googleClientSecret?: string; googleAgentsClientId?: string; googleAgentsClientSecret?: string; microsoftClientId?: string }

/** The built-in clients, none when the environment switches them off. Agents have a Google client of their own, as
 *  Google's Workspace AI tools rule asks (calendar/google-mcp.ts). */
export function builtInClients(env: Readonly<Record<string, string | undefined>> = {}): BuiltInClients {
  if (env.WORKFORCE_OAUTH_BUILT_IN?.trim().toLowerCase() === 'off') return {};
  const google = typeof __AUTARK_GOOGLE_OAUTH__ === 'undefined' ? null : __AUTARK_GOOGLE_OAUTH__;
  const agents = typeof __AUTARK_GOOGLE_AGENTS_OAUTH__ === 'undefined' ? null : __AUTARK_GOOGLE_AGENTS_OAUTH__;
  return {
    ...(google?.clientId && google.clientSecret ? { googleClientId: google.clientId, googleClientSecret: google.clientSecret } : {}),
    ...(agents?.clientId && agents.clientSecret ? { googleAgentsClientId: agents.clientId, googleAgentsClientSecret: agents.clientSecret } : {}),
    microsoftClientId: BUILT_IN_MICROSOFT_CLIENT_ID,
  };
}
