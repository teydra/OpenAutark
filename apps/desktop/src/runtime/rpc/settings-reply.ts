// One view of the current settings for direct answers and event subscribers.
// Owns: the two Trust AI notes on a Secure PC, and what a page or a plugin's code does not get: the person's meeting addresses
// (they let someone in) and each provider's address and key handle, as in its account rows (security/page-calls.ts).
// Never: changes the store or its sync payload.

import type { ClientScope } from '../../shared/api/protocol.ts';
import { securityOf, type Settings } from '../../shared/model/system.ts';
import { isPageOrPlugin } from '../security/page-calls.ts';
import { isPersonScope } from '../security/rpc-guard.ts';

/** Return the original for callers who can share the normal event frame. */
export function settingsReply(all: Settings, scope: ClientScope): Settings {
  const settings = isPageOrPlugin(scope) ? withoutWaysIn(all) : all;
  const { deviceUse, companyNote } = settings.profile ?? {};
  if ((!deviceUse && !companyNote) || isPersonScope(scope) || securityOf(settings).mode !== 'secure') return settings;
  return { ...settings, profile: { ...settings.profile, ...(deviceUse ? { deviceUse: '' } : {}), ...(companyNote ? { companyNote: '' } : {}) } };
}

function withoutWaysIn({ meetings: _meetings, providers, ...settings }: Settings): Settings {
  if (!providers) return settings;
  return { ...settings, providers: Object.fromEntries(Object.entries(providers).map(([id, { url: _url, key: _key, ...entry }]) => [id, entry])) as Settings['providers'] };
}
