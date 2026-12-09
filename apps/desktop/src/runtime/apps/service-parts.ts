// The Apps service's own state shapes and two small helpers, moved out of service.ts unchanged (16.11.2026: the file
// passed the 450-line limit). Owns: an item's live state, an attempt's mode, the real timers and filling secret://
// handles from the vault; 3.1.138: the note "the person added this home-network address" (KV `typed:<id>`). Never: connects, registers tools or writes status (service.ts).

import { homeOrigin } from '../../shared/home-address.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import type { AppStatus } from '../../shared/model/apps.ts';
import type { Timers } from '../schedules/scheduler.ts';
import type { AppsDeps } from './deps.ts';
import { ReconnectNeeded, type AppKv, type Connector, type McpToolDef, type OAuthStart } from './types.ts';

/** The person's own add (apps.add from their window or phone) of a plain http:// home address is noted, exactly, as
 *  `typed:<id>`. Nothing in a connector file, a server's answer or an agent's call writes it. */
export function markTyped(kv: AppKv, connectors: readonly Connector[], added: ReadonlyArray<{ name: string }>): void {
  for (const { name } of added) {
    const connector = connectors.find((one) => one.transport === 'http' && one.name === name);
    if (connector?.url && homeOrigin(connector.url)) kv.set(`typed:${connector.id}`, connector.url);
  }
}

/** The home origin of an entry whose address is still exactly the one the person added; else undefined. */
export function typedHome(kv: AppKv, connector: Connector): string | undefined {
  return connector.url && kv.get<string>(`typed:${connector.id}`) === connector.url ? homeOrigin(connector.url) : undefined;
}

export interface Item {
  connector: Connector;
  status: AppStatus;
  error?: string;
  tools: McpToolDef[];
  registered: string[];
  signIn?: OAuthStart;
  /** The newest attempt: an older one's result is dropped. */
  gen: number;
  /** The refused access token was dropped once since the last success. */
  renewed?: boolean;
}

export interface AttemptMode {
  /** A 401 may open the browser sign-in. */
  signIn: boolean;
  /** Right after a completed sign-in: a 401 again ends in 'signin'. */
  afterSignIn?: boolean;
}

const HANDLE = /secret:\/\/([A-Za-z0-9_-]{1,128})/g;

/** The runtime's one real pair (runtime/flow/timers.ts), kept under this name for the Apps service's importers. */
export { realTimers } from '../flow/timers.ts';

/** `text` with every secret://<id> handle filled in from the vault (the runtime's own use). */
export async function resolveHandles(secrets: AppsDeps['services']['secrets'], text: string, host?: string): Promise<string> {
  const ids = [...new Set([...text.matchAll(HANDLE)].map((match) => match[1]))];
  if (!ids.length) return text;
  const values = new Map<string, string>();
  for (const id of ids) {
    try { values.set(id, await secrets.use(id, SYSTEM_ID, host || undefined)); } catch {
      throw new ReconnectNeeded(`secret://${id} is not in the secrets catalog – save it there first (secrets.save).`);
    }
  }
  return text.replace(HANDLE, (match, id: string) => values.get(id) ?? match);
}
