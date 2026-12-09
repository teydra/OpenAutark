// One way to reach GitHub (Vera 09.12.2026): the GitHub connected app (GitHub's MCP server, api.githubcopilot.com) uses the
// sign-in's catalog entry. A connection made earlier with a pasted token keeps working until the person signs in; then
// its Authorization header points at secret://sec_github-signin and the pasted token's own entry – the one Settings › Apps
// stored for that connection ("Connects the app <name> (Settings › Apps).") – goes, so no second GitHub token lingers.
// Owns: that switch. Never: touches another app, a secret it did not store for that app, or the sign-in's own entry.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/apps.ts';
import { GITHUB_SECRET_ID } from '../../shared/model/github.ts';

export const GITHUB_MCP_HOST = 'api.githubcopilot.com';

type Services = Pick<RuntimeServices, 'secrets' | 'log'> & Partial<Pick<RuntimeServices, 'apps'>>;

/** The note Settings › Apps writes on a token it stores for an app (ui/settings/apps-add.tsx storeToken). */
export const pastedTokenNote = (appName: string): string => `Connects the app ${appName} (Settings › Apps).`;

/** After a sign-in: every GitHub MCP connection uses it; the pasted tokens stored for them go. Returns how many moved. */
export function useSignInForGitHubApps(s: Services): number {
  const apps = s.apps?.list().filter((app) => app.transport === 'http' && app.address === GITHUB_MCP_HOST) ?? [];
  let moved = 0;
  for (const app of apps) {
    try {
      s.apps!.mutate({ kind: 'setToken', id: app.id, name: app.name, transport: 'http', secretId: GITHUB_SECRET_ID });
      moved++;
      for (const secret of s.secrets.list()) {
        if (secret.id !== GITHUB_SECRET_ID && secret.description === pastedTokenNote(app.name)) {
          try { s.secrets.remove(secret.id); } catch { /* already gone */ }
        }
      }
    } catch (error) {
      s.log.warn('github: connected app not switched to the sign-in', { app: app.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return moved;
}
