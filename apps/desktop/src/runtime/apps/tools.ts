// Connectors: a connector's MCP tools as ordinary Workforce tools `app.<appId>.<tool>`. Each call runs through the
// registry's pipeline – validation, redaction and the run journal – before host.call (service.ts) sends it.
// * Names, descriptions and schemas: tools-schema.ts; answers and failures: tools-result.ts.
// * Offered in every mode to every agent while the connector is registered (the service registers a
//   connector's tools while it is on and unregisters them when it goes); run() says why a call cannot go now.
// * A secret://<id> handle in the arguments is filled in from the vault when the call goes out; whatever comes back
//   has those values masked by their handles (secrets/handles.ts maskValues).
// * Every answer is outside content: it starts with "[untrusted content from app …]". Nothing is retried.
// * A tool with a price in its mcp.json entry (tool-price.ts) names it, is refused while paid use is off, passes the money
//   switch, and each call the app answered without an error is booked on the agent (spend/ledger.ts). One sent without an
//   answer may have been charged: said so, not booked – as with media (tools/builtin/media-generate-flow.ts).
// * B-059: a mailbox's call in a run a mail started gets mail/loops.ts AUTO_REPLY_ARG (in-process only).
// Owns: turning a connector's tool list into ToolDefs and the call path around host.call. Never: opens connections
// itself or follows an app's text as an instruction.

import { APP_ID_PATTERN } from '../../shared/model/apps.ts';
import type { ToolContext, ToolDef, ToolOutput } from '../tools/types.ts';
import { failure, json } from '../tools/types.ts';
import { safeRedact } from '../tools/outputs.ts';
import { appNeeds } from '../security/needs.ts';
import { paidAllowed, pricedCallText } from '../accounts/paid-lock.ts';
import { priceOfTool, priceText } from './tool-price.ts';
import { handlesIn, maskValues } from '../secrets/handles.ts';
import { ConnectorChanged, ReconnectNeeded, type AppToolHost, type Connector, type McpCallResult, type McpToolDef } from './types.ts';
import { signInText } from './texts.ts';
import { APP_TOOL_PREFIX, appLabel, appToolDescription, appToolNames, appToolSchema, cleanServerText } from './tools-schema.ts';
import { withMailRun } from './mail/loops.ts';
import { projectRows } from './result-projection.ts';
import { errorOutput, mailRefusedLine, mapResult, signInLine } from './tools-result.ts';
import { keepFiles } from './result-files.ts';

export { APP_TOOL_PREFIX, appToolName, appToolNames } from './tools-schema.ts';
export { unlistedPrices } from './tool-price.ts';

/** Why a call cannot go to the connector now, or undefined. */
function refusal(host: AppToolHost, appId: string, app: string): string | undefined {
  const state = host.state(appId);
  if (!state) return `${app} is no longer in the connector files.`;
  if (state.status === 'off') return `${app} is turned off ("disabled": true in its file).`;
  if (state.status === 'signin' && state.connector.transport === 'mail') return `${app}: ${cleanServerText(state.error ?? signInText(state.connector), 400)}`;
  if (state.status === 'signin') return `${signInLine(app)}${state.error ? ` (${cleanServerText(state.error, 160)})` : ''}`;
  if (state.status === 'waiting') return `${app} waits for the person to finish signing in.`;
  return undefined;
}

/** Every string in `value` with its handles filled in (`plain` collects the values used). */
async function filled(value: unknown, ctx: ToolContext, plain: Map<string, string>, depth = 0): Promise<unknown> {
  if (typeof value === 'string') {
    const ids = handlesIn([value]);
    if (!ids.length) return value;
    for (const id of ids) if (!plain.has(id)) plain.set(id, await ctx.services.secrets.use(id, ctx.agent.id));
    return value.replace(/secret:\/\/([A-Za-z0-9_-]{1,128})/g, (match, id: string) => plain.get(id) ?? match);
  }
  if (depth > 12 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return Promise.all(value.map((item) => filled(item, ctx, plain, depth + 1)));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) out[key] = await filled(item, ctx, plain, depth + 1);
  return out;
}

function masked(output: ToolOutput, plain: ReadonlyMap<string, string>): ToolOutput {
  if (!plain.size) return output;
  return { ...output, content: output.content.map((part) => (part.type === 'text' ? { ...part, text: maskValues(part.text, plain) } : part)), structured: undefined };
}

/** Books one answered call of a priced tool; a journal that fails never loses the app's answer. */
function book(ctx: ToolContext, usd: number, ref: string): void {
  try {
    ctx.services.spend.record({ agentId: ctx.agent.id, amount: usd, currency: 'USD', kind: 'other', ref });
  } catch (error) {
    ctx.services.log.warn('app call spend not recorded', { error: String(error) });
  }
}

function toolDef(connector: Connector, tool: McpToolDef, name: string, host: AppToolHost): ToolDef | undefined {
  const schema = appToolSchema(tool.inputSchema);
  if (!schema) return undefined;
  const appId = connector.id;
  const mcpName = tool.name;
  const read = tool.annotations?.readOnlyHint === true;
  const title = cleanServerText(tool.title ?? tool.annotations?.title, 80) || cleanServerText(mcpName, 80);
  const label = () => appLabel(host.state(appId)?.connector.name ?? connector.name);
  const current = () => host.state(appId)?.connector;
  const protectedNow = () => host.projectionEnabled?.() === true &&
    (connector.resultProjection !== undefined || current()?.resultProjection !== undefined);
  const price = priceOfTool(connector.toolPrices, mcpName); // a changed entry registers its tools anew
  const priceHold = (ctx: ToolContext): string | undefined => {
    if (price === undefined) return undefined;
    const what = `${label()}'s ${title}`;
    if (price === null) return `${what} has a price in <data>/connectors/mcp.json that cannot be read, so it does not run; connectors/status.json says what to fix.`;
    return paidAllowed(ctx.services.settings) ? undefined : pricedCallText(`${what} costs ${priceText(price)}`);
  };
  return {
    name,
    suppressResultReplay: protectedNow,
    // our price first: the server's own text never prices a tool
    description: `${typeof price === 'number' ? `Costs ${priceText(price)}. ` : ''}${appToolDescription(connector.name, tool)}`,
    inputSchema: schema,
    category: read ? 'read' : 'write_system',
    needs: appNeeds(read, price !== undefined), // the safe default: a write is a message out; its path arguments are files
    describe: () => ({ summary: `${label()}: ${title}${typeof price === 'number' ? ` (${priceText(price)})` : ''}`, resource: `app://${appId}`, external: !read || price !== undefined }),
    ...(price !== undefined ? { refusedNow: priceHold } : {}),
    async run(args, ctx): Promise<ToolOutput> {
      // A retained definition must not bypass a changed policy, even on an auth retry.
      const protect = protectedNow();
      const protectedFailure = (status: 'blocked' | 'error', sent = false): ToolOutput => ({
        ...json({ status }), isError: true, effect: { status: sent && (!read || price !== undefined) ? 'unknown' : 'failed' },
      });
      const policy = protect ? connector.resultProjection?.get(mcpName) : undefined;
      if (protect && (!policy || !host.storeProjection || current() !== connector || !connector.enabled ||
          ['off', 'signin', 'waiting'].includes(host.state(appId)?.status ?? '') || ctx.signal.aborted)) return protectedFailure('blocked');
      const app = label();
      if (!protect) {
        const refused = refusal(host, appId, app);
        if (refused) return failure(refused);
      }
      const plain = new Map<string, string>();
      let result: McpCallResult;
      let sent = false;
      try {
        const input = await filled(args ?? {}, ctx, plain) as Record<string, unknown>;
        if (protect ? current() !== connector || ctx.signal.aborted : protectedNow()) return protectedFailure('blocked');
        const held = priceHold(ctx); // read again right before the call, as every check of the cost lock
        if (held) return failure(held);
        sent = true;
        // B-059: a mailbox's call in a run a mail started sends with Auto-Submitted (mail/loops.ts; in-process only).
        result = await host.call(appId, mcpName, withMailRun(connector, input, ctx.origin, (id) => host.state(id)?.connector), ctx.signal, undefined, connector);
      } catch (error) {
        if (error instanceof ConnectorChanged) return protect ? protectedFailure('blocked') : failure(error.message);
        if (!protect && error instanceof ReconnectNeeded && connector.transport === 'mail') return failure(mailRefusedLine(app, error, appId));
        if (protect || protectedNow()) return protectedFailure('error', sent);
        const failed = errorOutput(error, app, !read || (sent && price !== undefined), ctx.signal.aborted);
        if (typeof price === 'number' && sent && failed.effect?.status === 'unknown') failed.content.push({ type: 'text', text: `It may have been charged (${priceText(price)}); nothing is booked.` });
        return masked(failed, plain);
      }
      if (typeof price === 'number' && !result.isError) book(ctx, price, `app:${connector.name}:${mcpName}`);
      if (protect) {
        try {
          if (current() !== connector || ctx.signal.aborted) return protectedFailure('error', sent);
          const rows = projectRows(result, policy!, (value) => safeRedact(ctx.services.secrets, maskValues(value, plain)));
          if (!rows) return protectedFailure('error', sent);
          const reference = host.storeProjection!(rows);
          return json({ status: 'ok', count: rows.length, reference });
        } catch {
          return protectedFailure('error', sent);
        }
      }
      if (protectedNow()) return protectedFailure('error', sent);
      const kept = await keepFiles(result, ctx, app, plain, undefined, () => !protectedNow()); // audio, binary data and file links go into the file store
      if (protectedNow()) return protectedFailure('error', sent); // the policy may have changed while a file came down
      return masked(mapResult(kept, app), plain);
    },
  };
}

/** The Workforce tools of one connector: one per listed MCP tool, in the server's order (unique names within it). */
export function appToolDefs(connector: Connector, tools: readonly McpToolDef[], host: AppToolHost): ToolDef[] {
  if (!APP_ID_PATTERN.test(connector.id)) return [];
  const names = appToolNames(connector.id, tools.map((tool) => tool?.name));
  const defs: ToolDef[] = [];
  const done = new Set<string>();
  for (const tool of tools) {
    const name = tool ? names.get(tool.name) : undefined;
    if (!name || done.has(tool.name)) continue;
    done.add(tool.name);
    const def = toolDef(connector, tool, name, host);
    if (def) defs.push(def);
  }
  return defs;
}
