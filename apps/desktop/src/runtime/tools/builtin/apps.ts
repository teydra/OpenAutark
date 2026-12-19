// apps.reconnect (R64, 04.12.2026: a mailbox stayed in 'signin' after one refused login and no agent tool could connect it
// again – only the RPC behind `wf call`): an agent connects a connector again through AppsService.reconnect, the same
// step as the person's "Reconnect" – a mailbox logs in afresh, an MCP server that needs a sign-in opens its page for the
// person ('waiting'). Category 'account', gate 'accounts' like the RPC method (rpc/handlers/connected-apps.ts).
// apps.catalog reads the services Settings › Apps offers (shared/model/apps-catalog.ts), so the agent and the person see one list.
// Owns: choosing the connector (by id, or the only one that needs it) and the answer text.
// Never: reads or returns a password, token, header or env value, changes a connector file, or signs out.

import { searchCatalog } from '../../../shared/model/apps-catalog.ts';
import type { ConnectedApp } from '../../../shared/model/apps.ts';
import type { ToolContext, ToolDef } from '../types.ts';
import { failure, json, text } from '../types.ts';
import { defineTool, internal } from './util.ts';
import '../../contracts/apps.ts';

type ReconnectArgs = { id?: string };

const stuck = (app: ConnectedApp) => app.status === 'signin' || app.status === 'error';

/** The connector the call means: the named one, else the only one that needs it; a string is the problem. */
export function pickConnector(apps: readonly ConnectedApp[], id?: string): ConnectedApp | string {
  if (id) return apps.find((app) => app.id === id) ?? `No connector "${id}". Connectors: ${apps.map((app) => `${app.id} (${app.status})`).join(', ') || 'none'}.`;
  const waiting = apps.filter(stuck);
  if (!waiting.length) return 'No connector needs reconnecting right now.';
  if (waiting.length > 1) return `Several connectors need it – name one with id: ${waiting.map((app) => `${app.id} (${app.status})`).join(', ')}.`;
  return waiting[0];
}

function listed(ctx: ToolContext): readonly ConnectedApp[] {
  try { return ctx.services.apps?.list() ?? []; } catch { return []; }
}

/** One line for the connector's state after the reconnect. */
export function stateLine(app: ConnectedApp): string {
  const name = `${app.name} (${app.id})`;
  if (app.status === 'ok') return `${name} is connected again${app.tools ? ` – ${app.tools} tools` : ''}.`;
  if (app.status === 'waiting') return `${name} waits for the person to finish the sign-in${app.signInUrl ? ` at ${app.signInUrl}` : ''}.`;
  if (app.status === 'connecting') return `${name} is connecting; apps.list or a call of its tools shows the result.`;
  return `${name} is still not connected (${app.status})${app.error ? `: ${app.error}` : '.'}`;
}

const reconnect = defineTool<ReconnectArgs>({
  name: 'apps.reconnect',
  description: 'Connects a connected app or mailbox again. A mailbox logs in afresh, after its password was fixed or a login was refused; an MCP server that needs a sign-in opens its page for the person.',
  inputSchema: {
    type: 'object',
    properties: { id: { type: 'string', minLength: 1, maxLength: 24, description: "The app's id (app.<id>.*); default the only one that needs it." } },
    additionalProperties: false,
  },
  category: 'account',
  needs: { gate: 'accounts' },
  describe: (args) => ({ summary: `Reconnect ${args.id ?? 'a connected app'}`, resource: args.id ? `app://${args.id}` : 'apps', reversible: true, external: false }),
  async run(args, ctx) {
    const service = ctx.services.apps;
    if (!service) return failure('Connected apps are not available here.');
    const pick = pickConnector(listed(ctx), args.id);
    if (typeof pick === 'string') return failure(pick);
    try {
      const app = await service.reconnect(pick.id);
      const line = stateLine(app);
      return app.status === 'ok' || app.status === 'waiting' || app.status === 'connecting' ? text(line) : failure(line);
    } catch (error) {
      return failure(`${pick.name} could not be reconnected: ${(error as Error).message.slice(0, 200)}`);
    }
  },
});

const catalog = defineTool<{ query?: string }>({
  name: 'apps.catalog',
  description: 'Finds services in the public Settings › Apps catalog by name or purpose. Each comes with its official address and the kind of sign-in. It neither connects nor contacts the service. A password or key for one comes through the secret field of a ui form (a mailbox also through Settings › Apps › Add email), so it stands in no chat.',
  inputSchema: { type: 'object', properties: { query: { type: 'string', maxLength: 100 } }, additionalProperties: false },
  category: 'read',
  needs: {},
  describe: () => internal('Read the public connected-apps catalog'),
  async run({ query }) { return json(searchCatalog(query ?? '')); },
});

export const appsTools: ToolDef[] = [catalog, reconnect];
