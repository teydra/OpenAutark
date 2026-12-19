// A call in today's form (CEO 19.12.2026: fewer and simpler tools). A running session, a saved text or a linked PC may still
// say an old name: the call is read as the tool that took the name over, its arguments through that row's function where
// their shape changed, then through the tool's own `shape`, an old field name as today's where the schema knows today's and
// the call does not give it.
// The facts stand on the tool itself (types.ts `replaces`, `shape`, `oldFields`, `hidden`), like everything else the registry reads.
// Owns: reading a call in today's form, the name a list shows for an old one, the line that tells the caller the current
// name. Never: a list of names, a check (the tool a name resolves to is checked like any call) or an offer.

import type { JsonSchema, ToolDef } from './types.ts';
import { isRecord } from './placement.ts';

type Lookup = (name: string) => ToolDef | undefined;

export interface TodaysCall {
  name: string;
  args: unknown;
  tool?: ToolDef;
  /** The old name it came under. */
  was?: string;
}

/** `name` was an old name of `tool`. */
const tookOver = (tool: ToolDef, name: string): boolean => tool.replaces !== undefined && Object.hasOwn(tool.replaces, name);

/** The call as the registry runs it. `get` finds a tool under its own and its old names (Registry.get). */
export function todaysCall(get: Lookup, name: string, args: unknown): TodaysCall {
  const tool = get(name);
  if (!tool) return { name, args };
  const old = tookOver(tool, name);
  const row = old ? tool.replaces![name] : true;
  const mapped = row !== true && isRecord(args) ? row(args) : args;
  const shaped = tool.shape && isRecord(mapped) ? tool.shape(mapped) : mapped;
  return { name: old ? tool.name : name, args: tool.oldFields ? todaysFields(shaped, tool.inputSchema, tool.oldFields) : shaped, tool, ...(old ? { was: name } : {}) };
}

/** `value` with old field names as today's, at every depth where the schema knows today's name and not the old one. */
export function todaysFields(value: unknown, schema: JsonSchema, was: Readonly<Record<string, string>>): unknown {
  if (Array.isArray(value)) { const { items } = schema; return isRecord(items) ? value.map((item) => todaysFields(item, items, was)) : value; }
  if (!isRecord(value) || !isRecord(schema.properties)) return value;
  const known = schema.properties;
  const today = (key: string): string => (!Object.hasOwn(known, key) && Object.hasOwn(was, key) && Object.hasOwn(known, was[key]) && !Object.hasOwn(value, was[key]) ? was[key] : key);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    const now = today(key);
    const child = Object.hasOwn(known, now) ? known[now] : undefined;
    return [now, isRecord(child) ? todaysFields(item, child, was) : item];
  }));
}

/** The name a list or a lookup shows for `name`: an old one's current tool. */
export function shownName(get: Lookup, name: string): string {
  const tool = get(name);
  if (!tool) return name;
  return tool.hidden ?? (tookOver(tool, name) ? tool.name : name);
}

/** The first line of an answer to a call under an old name, so the caller learns the current one. */
export function nowLine(tool: ToolDef, was?: string): string | undefined {
  if (was) return `${was} is now ${tool.name}.`;
  return tool.hidden ? `${tool.name} is now ${tool.hidden}.` : undefined;
}
