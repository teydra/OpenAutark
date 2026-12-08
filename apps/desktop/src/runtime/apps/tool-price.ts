// What a connected app's tool costs: "tools": {"<exact MCP tool name>": {"cost": {"usdPerCall": 0.05}}} in its mcp.json
// entry. Local configuration only – never the server's own tool text or metadata. A priced tool is refused while paid use
// is off, passes the money switch, and each call the app answered is booked (tools.ts). A price that is declared but
// cannot be read holds the tool: never silently free. A "tools" list of names (other MCP clients' allowlist) says nothing here.
// Owns: reading and checking the prices and their words. Never: calls, books or locks anything.

import { cleanServerText } from './tools-schema.ts';

/** By exact MCP tool name, USD per call; null: declared but unreadable. A null map: the whole "tools" value is unreadable. */
export type ToolPrices = ReadonlyMap<string, number | null> | null;

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const SHAPE = '{"usdPerCall": <number above 0>}';
const PRICE_WORD = /cost|price|usd/i;

/** The most the spend journal takes in one entry (spend/ledger.ts). */
const USD_MAX = 1e9;

function usdPerCall(cost: unknown): number | null {
  if (!record(cost) || Object.keys(cost).length !== 1) return null;
  const usd = cost.usdPerCall;
  return typeof usd === 'number' && Number.isFinite(usd) && usd > 0 && usd <= USD_MAX ? usd : null;
}

/** The prices an entry's "tools" value declares, and what is wrong with them (for the connector file's problems). */
export function parseToolPrices(value: unknown): { prices?: ToolPrices; problems: string[] } {
  if (value === undefined || (Array.isArray(value) && value.every((item) => typeof item === 'string'))) return { problems: [] };
  if (!record(value)) return { prices: null, problems: [`"tools" must be an object like {"<tool name>": {"cost": ${SHAPE}}}; none of its tools runs until it is.`] };
  const prices = new Map<string, number | null>();
  const problems: string[] = [];
  for (const [tool, spec] of Object.entries(value)) {
    // another client's per-tool settings say nothing about money; a price in the wrong place or spelling does
    if (typeof spec === 'boolean' || (record(spec) && !Object.keys(spec).some((key) => PRICE_WORD.test(key)))) continue;
    const usd = record(spec) ? usdPerCall(spec.cost) : null;
    prices.set(tool, usd);
    if (usd === null) problems.push(`tools.${JSON.stringify(tool)}.cost must be ${SHAPE}; the tool does not run until it is.`);
  }
  return { ...(prices.size ? { prices } : {}), problems };
}

/** undefined: no price, the tool is as without this file; a number: USD per call; null: unreadable. */
export function priceOfTool(prices: ToolPrices | undefined, tool: string): number | null | undefined {
  return prices === null ? null : prices?.get(tool);
}

/** "0.05 USD per call" (not formatMoney: a price below a cent must not read as 0). */
export const priceText = (usd: number): string => `${usd} USD per call`;

interface Listed { connector: { name: string; toolPrices?: ToolPrices }; tools: readonly { name: string }[] }

/** A priced name its app does not list: the tool meant would run unpriced, so status.json names it. */
export function unlistedPrices(apps: Iterable<Listed>): string[] {
  return [...apps].flatMap(({ connector, tools }) => {
    if (!connector.toolPrices || !tools.length) return [];
    const names = new Set(tools.map((tool) => tool.name));
    const listed = tools.slice(0, 20).map((tool) => cleanServerText(tool.name, 60)).join(', ');
    return [...connector.toolPrices.keys()].filter((tool) => !names.has(tool))
      .map((tool) => `mcp.json: "${connector.name}": the app lists no tool ${JSON.stringify(tool)}, so this price applies to nothing. The key is the exact MCP tool name (listed: ${listed}).`);
  });
}
