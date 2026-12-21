// Gap b5 G3 (owner 20.12: "bitte außerdem die Secrets aus der gleichnamigen Firma übertragen und die MCP-Server"): the MCP
// servers of another company on this PC, read from its <data>/connectors/mcp.json, as entries for this company's own
// apps add (connectors.ts mutateConnectors) – like secrets/import.ts brings the catalog over. Only the fields an add takes
// stay (url/serverUrl, command, args, cwd, env, headers, resultProjection); a name this company already has is skipped,
// never overwritten. A header or env value is copied as it stands – a secret://<id> handle or ${NAME}, as the file must
// hold them – so the handles a copied server uses and this company's catalog lacks are named: their secrets come over
// with secrets.export there and secrets.import here first (an import keeps the name, and the id follows from it).
// Owns: choosing the source company, reading its file, the entries and that report. Never: writes into another company's
// folder, reads or returns a secret's value, copies mailboxes (their password is this company's own sign-in).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { companiesNamed, companyNames, type CompanyEntry } from '../../shared/model/companies.ts';

const ALLOWED = ['url', 'serverUrl', 'command', 'args', 'cwd', 'env', 'headers', 'resultProjection'] as const;
const HANDLE = /secret:\/\/([A-Za-z0-9_-]+)/g;

export interface CopyPlan {
  entries: Array<{ name: string; entry: Record<string, unknown> }>;
  /** Names this company already has (left as they are). */
  skipped: string[];
  /** Entries that cannot be copied, with why. */
  problems: string[];
  /** secret://<id> handles the copied entries use that this company's catalog lacks, with the servers using each. */
  missingSecrets: Array<{ id: string; servers: string[] }>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * The other company `wanted` names (its name as companies.list gives it, case-insensitive – companiesNamed; an old
 * folder id still works); without it the one named like this company. A string is the problem (none, this one, several
 * of that name), naming the companies by name only (CEO 21.12.2026: never by folder).
 */
export function sourceCompany(entries: readonly CompanyEntry[], wanted?: string): CompanyEntry | string {
  const others = entries.filter((entry) => !entry.current);
  if (!others.length) return 'There is no other company on this PC.';
  const here = entries.find((entry) => entry.current);
  const asked = (wanted ?? here?.label ?? '').trim();
  if (!asked) return 'Name the company to copy from (its name as companies.list gives it).';
  const names = companyNames(entries);
  const list = others.map((entry) => names[entries.indexOf(entry)]).join(', ');
  const found = companiesNamed(entries, asked, names);
  const named = found.filter((entry) => !entry.current);
  if (wanted && here && found.includes(here) && !named.length) return 'That is this company; name the other one.';
  if (named.length === 1) return named[0];
  if (named.length > 1) return `Several companies are named "${asked}"; name one as companies.list does: ${named.map((entry) => names[entries.indexOf(entry)]).join(' or ')}.`;
  return wanted ? `No other company "${wanted}" on this PC. Companies: ${list}.` : `No other company is named like this one; name one: ${list}.`;
}

/** The plan for copying the MCP servers of the company in `fromDir` into one that has `existing` names and `secretIds`. */
export function copyPlan(fromDir: string, existing: Iterable<string>, secretIds: Iterable<string>, only?: readonly string[]): CopyPlan {
  const plan: CopyPlan = { entries: [], skipped: [], problems: [], missingSecrets: [] };
  let root: unknown;
  try { root = JSON.parse(readFileSync(path.join(fromDir, 'connectors', 'mcp.json'), 'utf8') || '{}'); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return plan;
    plan.problems.push(`Its connectors/mcp.json cannot be read (${(error as Error).message.slice(0, 120)}).`);
    return plan;
  }
  const servers = isRecord(root) && isRecord(root.mcpServers) ? root.mcpServers : {};
  const have = new Set(existing);
  const known = new Set(secretIds);
  const wanted = only?.length ? new Set(only) : undefined;
  const missing = new Map<string, string[]>();
  for (const [name, raw] of Object.entries(servers)) {
    if (wanted && !wanted.has(name)) continue;
    if (have.has(name)) { plan.skipped.push(name); continue; }
    if (!isRecord(raw)) { plan.problems.push(`"${name}" is not an object there.`); continue; }
    const entry: Record<string, unknown> = {};
    for (const field of ALLOWED) if (Object.hasOwn(raw, field)) entry[field] = raw[field];
    if (typeof entry.url !== 'string' && typeof entry.serverUrl !== 'string' && typeof entry.command !== 'string') { plan.problems.push(`"${name}" has neither url nor command.`); continue; }
    for (const [, id] of JSON.stringify(entry).matchAll(HANDLE)) {
      if (known.has(id)) continue;
      const users = missing.get(id) ?? [];
      if (!users.includes(name)) users.push(name);
      missing.set(id, users);
    }
    plan.entries.push({ name, entry });
  }
  for (const name of wanted ?? []) if (!Object.hasOwn(servers, name)) plan.problems.push(`"${name}" is not among its MCP servers.`);
  plan.missingSecrets = [...missing].map(([id, users]) => ({ id, servers: users }));
  return plan;
}
