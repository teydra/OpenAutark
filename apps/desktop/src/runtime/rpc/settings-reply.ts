// One view of the current settings for direct answers and event subscribers.
// Owns: the Trust AI note on a Secure PC. Never: changes the store or its sync payload.

import type { ClientScope } from '../../shared/api/protocol.ts';
import { securityOf, type Settings } from '../../shared/model/system.ts';
import { isPersonScope } from '../security/rpc-guard.ts';

/** Return the original for callers who can share the normal event frame. */
export function settingsReply(settings: Settings, scope: ClientScope): Settings {
  if (!settings.profile?.deviceUse || isPersonScope(scope) || securityOf(settings).mode !== 'secure') return settings;
  return { ...settings, profile: { ...settings.profile, deviceUse: '' } };
}
