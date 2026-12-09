// One way to reach GitHub (Vera 09.12.2026): the GitHub connected app (GitHub's MCP server, api.githubcopilot.com) uses the
// sign-in's catalog entry. A connection made earlier with a pasted token keeps working until the person signs in; then
// its Authorization header points at secret://sec_github-signin and the catalog entry that header named before goes, so no
// second GitHub token lingers. Kept: an entry an agent saved, a login's field, or one another connector still names – it
// has other work.
// Owns: that switch. Never: touches another app, or removes the sign-in's own entry.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/apps.ts';
import { readConnectors } from '../apps/connectors.ts';
import { GITHUB_SECRET_ID } from '../../shared/model/github.ts';

export const GITHUB_MCP_HOST = 'api.githubcopilot.com';

type Services = Pick<RuntimeServices, 'secrets' | 'log' | 'paths'> & Partial<Pick<RuntimeServices, 'apps'>>;

/** The catalog ids named by secret:// handles anywhere in `value`. */
const namedIn = (value: unknown): string[] => [...JSON.stringify(value ?? null).matchAll(/secret:\/\/([A-Za-z0-9_-]+)/g)].map((match) => match[1]);

/** After a sign-in: every GitHub MCP connection uses it; the tokens their headers named go. Returns how many moved. */
export function useSignInForGitHubApps(s: Services): number {
  const apps = s.apps?.list().filter((app) => app.transport === 'http' && app.address === GITHUB_MCP_HOST) ?? [];
  if (!apps.length) return 0;
  const old = new Set<string>();
  let moved = 0;
  for (const app of apps) {
    try {
      const headers = readConnectors(s.paths.data).connectors.find((connector) => connector.id === app.id)?.headers ?? {};
      const before = Object.entries(headers).find(([name]) => name.toLowerCase() === 'authorization')?.[1]; // read before setToken
      s.apps!.mutate({ kind: 'setToken', id: app.id, name: app.name, transport: 'http', secretId: GITHUB_SECRET_ID });
      moved++;
      for (const id of namedIn(before)) old.add(id);
    } catch (error) {
      s.log.warn('github: connected app not switched to the sign-in', { app: app.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const stillNamed = new Set(namedIn(readConnectors(s.paths.data).connectors));
  for (const secret of s.secrets.list()) {
    if (!old.has(secret.id) || secret.id === GITHUB_SECRET_ID || secret.createdBy || secret.group || stillNamed.has(secret.id)) continue;
    try { s.secrets.remove(secret.id); } catch { /* already gone */ }
  }
  return moved;
}
