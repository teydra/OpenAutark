// The connector files in <data>/connectors/ – the whole configuration of connected apps, edited by the AI (skill
// connect-apps) or the person:
//   mcp.json   {"mcpServers": {"<name>": {"url": "https://…", "headers": {…}} | {"command": "npx", "args": […], "env": {…}, "cwd": "…"}}}
//              – the map Claude Code and Cursor use; "disabled": true turns one off.
//   mail.json  {"mailboxes": {"<name>": {"address": "me@x.com", "password": "secret://<id>", "agent": "<agent id or name>",
//              "user"?, "imap"?: {"host", "port", "tls": "implicit"|"starttls"}, "smtp"?: {…}, "disabled"?: true}}}
//   a2a.json   {"agents": {"<name>": {"url": "https://agent.example/" (its card, or the base address of its card), "headers"?: {"Authorization": "Bearer secret://<id>"},
//              "allowPrivateNetwork"?: true (an agent on this PC or a private network), "interfaceOrigins"?: ["https://…"] (endpoints the card may name
//              on other origins; the headers do NOT go there unless "sendHeadersToInterfaceOrigins": true), "timeoutSeconds"?: 1-600, "disabled"?: true}}}
//              – external A2A 1.0 agents (a2a/): tools app.<id>.send/stream/get/cancel/card. No "agent" field: nothing wakes a colleague.
// Any value may hold secret://<id> handles of the secrets catalog (resolved only when it connects; a plain value works
// too). status.json is written by the runtime: each connector's state, tool count, error and open sign-in page.
// Einfach-Runde 2 point 10: mcp.json and mail.json are open files (root/open-file.ts) – a file an edit broke (an extra
// comma) keeps its last good state in use and names the problem in STATUS.md, so it never disconnects every connector or
// drops the mail identities; every write here is the app's own (the data folder watcher is told).
// Owns: reading, checking and writing these files, the id a key gets. Never: resolves a handle, logs a value.

import { createHash } from 'node:crypto';
import path from 'node:path';
import { APP_ID_MAX, APP_ID_PATTERN, type ConnectedApp, type MailServer } from '../../shared/model/apps.ts';
import type { Logger } from '../contracts.ts';
import { jsonProblem, OpenFile, type Parsed } from '../root/open-file.ts';
import { writeAtomic, type OwnWrites } from '../root/text-doc.ts';
import { parseResultProjections } from './result-projection.ts';
import type { Connector } from './types.ts';

export const CONNECTORS_DIR = 'connectors';
export const MCP_FILE = 'mcp.json';
export const MAIL_FILE = 'mail.json';
export const A2A_FILE = 'a2a.json';
export const STATUS_FILE = 'status.json';
/** A connector file is never larger. */
const FILE_MAX_BYTES = 2 * 1024 * 1024;
/** Ids a connector never gets: they would read as the runtime's own tools. */
const RESERVED: ReadonlySet<string> = new Set(['workforce', 'apps', 'app']);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const strings = (value: unknown): Record<string, string> | undefined => {
  if (!isRecord(value)) return undefined;
  const out = Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  return Object.keys(out).length ? out : undefined;
};

export const connectorsDir = (dataDir: string) => path.join(dataDir, CONNECTORS_DIR);

/** Lower-case [a-z0-9-], starting with a letter, at most APP_ID_MAX characters ('app' when nothing is left). */
export function slug(name: string): string {
  let out = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!out) return 'app';
  if (!/^[a-z]/.test(out)) out = `app-${out}`;
  return out.slice(0, APP_ID_MAX).replace(/-+$/, '');
}

/** JavaScript enumerates array-index object keys before ordinary names, regardless of insertion order. */
function isArrayIndexKey(name: string): boolean {
  const value = Number(name);
  return Number.isInteger(value) && value >= 0 && value < 0xffff_ffff && String(value) === name;
}

/** A free id for `name` (its slug, else with -2, -3 …). */
function freeId(name: string, taken: Set<string>): string {
  const base = slug(name);
  for (let n = 1; n < 1000; n += 1) {
    const suffix = n === 1 ? '' : `-${n}`;
    const id = `${base.slice(0, APP_ID_MAX - suffix.length).replace(/-+$/, '')}${suffix}`;
    if (!RESERVED.has(id) && !taken.has(id) && APP_ID_PATTERN.test(id)) { taken.add(id); return id; }
  }
  return `app-${createHash('sha256').update(name).digest('hex').slice(0, 8)}`;
}

type NamedTransport = Pick<Connector, 'name' | 'transport'>;

function idsFor(items: readonly NamedTransport[]): Map<string, string> {
  const taken = new Set<string>();
  return new Map(items.map((item) => [`${item.transport}\0${item.name}`, freeId(item.name, taken)]));
}

/** A structural edit must not silently rebind any existing app/tool id. */
function assertStableExistingIds(before: readonly NamedTransport[], after: readonly NamedTransport[], action: string): void {
  const oldIds = idsFor(before);
  const newIds = idsFor(after);
  for (const [key, oldId] of oldIds) {
    const nextId = newIds.get(key);
    if (nextId !== undefined && nextId !== oldId) throw new Error(`${action} would change another app id; rename the colliding app on the PC first.`);
  }
}

function server(value: unknown): MailServer | undefined {
  if (!isRecord(value) || !text(value.host)) return undefined;
  const port = Number(value.port);
  const tls = value.tls === 'starttls' ? 'starttls' : 'implicit';
  return { host: text(value.host)!, port: Number.isInteger(port) && port > 0 ? port : tls === 'starttls' ? 587 : 993, tls };
}

type Root = Record<string, unknown>;

/** The two connector files as open files: each keeps its last good state while an edit breaks it. */
export interface ConnectorFiles { mcp: OpenFile<Root>; mail: OpenFile<Root>; a2a: OpenFile<Root>; writes?: OwnWrites }

/** A connector file's top level, checked: an object whose `section` (absent = empty) is an object. */
function rootOf(text: string, section: string): Parsed<Root> {
  let value: unknown;
  try { value = JSON.parse(text || '{}'); } catch (error) { return { problem: jsonProblem(error) }; }
  if (!isRecord(value)) return { problem: 'the top level must be an object' };
  if (value[section] !== undefined && !isRecord(value[section])) return { problem: `"${section}" must be an object` };
  return { value };
}

/** The open files of <data>/connectors (the service keeps one pair; `oneOff`: a check that keeps no last good state). */
export function connectorFiles(dataDir: string, options: { writes?: OwnWrites; log?: Logger; oneOff?: true } = {}): ConnectorFiles {
  const open = (name: string, section: string) => new OpenFile<Root>({
    file: path.join(connectorsDir(dataDir), name), label: `${CONNECTORS_DIR}/${name}`, limits: { maxBytes: FILE_MAX_BYTES }, empty: {},
    parse: (text) => rootOf(text, section), ...options,
  });
  return { mcp: open(MCP_FILE, 'mcpServers'), mail: open(MAIL_FILE, 'mailboxes'), a2a: open(A2A_FILE, 'agents'), ...(options.writes ? { writes: options.writes } : {}) };
}

const filesOf = (from: string | ConnectorFiles): ConnectorFiles => (typeof from === 'string' ? connectorFiles(from, { oneOff: true }) : from);
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

/**
 * Every connector the two files name (keys in file order, mcp.json first), and the problems found. A file with a problem
 * gives its last good entries (the service's files; a one-off read from a folder has none).
 */
export function readConnectors(from: string | ConnectorFiles): { connectors: Connector[]; problems: string[] } {
  const files = filesOf(from);
  const problems: string[] = [];
  const connectors: Connector[] = [];
  const taken = new Set<string>();
  const mcp = files.mcp.read();
  if (mcp.problem) problems.push(`${MCP_FILE}: ${mcp.problem}.`);
  for (const [name, raw] of Object.entries((mcp.value.mcpServers ?? {}) as Root)) {
    if (!isRecord(raw)) { problems.push(`${MCP_FILE}: "${name}" must be an object.`); continue; }
    const resultProjection = Object.hasOwn(raw, 'resultProjection') ? parseResultProjections(raw.resultProjection) : undefined;
    if (resultProjection === null) problems.push(`${MCP_FILE}: a connector has invalid resultProjection rules.`);
    const base = { name, enabled: raw.disabled !== true && raw.enabled !== false, fingerprint: fingerprint(raw),
      ...(resultProjection !== undefined ? { resultProjection } : {}) };
    const url = text(raw.url) ?? text(raw.serverUrl);
    const command = text(raw.command);
    if (url) connectors.push({ ...base, id: freeId(name, taken), transport: 'http', url, ...(strings(raw.headers) ? { headers: strings(raw.headers) } : {}) });
    else if (command) {
      const args = Array.isArray(raw.args) ? raw.args.filter((arg): arg is string => typeof arg === 'string') : [];
      connectors.push({ ...base, id: freeId(name, taken), transport: 'stdio', command, args, ...(text(raw.cwd) ? { cwd: text(raw.cwd) } : {}), ...(strings(raw.env) ? { env: strings(raw.env) } : {}) });
    } else problems.push(`${MCP_FILE}: "${name}" needs "url" or "command".`);
  }
  const mail = files.mail.read();
  if (mail.problem) problems.push(`${MAIL_FILE}: ${mail.problem}.`);
  for (const [name, raw] of Object.entries((mail.value.mailboxes ?? {}) as Root)) {
    if (!isRecord(raw)) { problems.push(`${MAIL_FILE}: "${name}" must be an object.`); continue; }
    const address = text(raw.address);
    const password = text(raw.password);
    if (!address || !address.includes('@') || !password) { problems.push(`${MAIL_FILE}: "${name}" needs "address" and "password".`); continue; }
    const imap = server(raw.imap);
    const smtp = server(raw.smtp);
    connectors.push({
      id: freeId(name, taken), name, transport: 'mail', enabled: raw.disabled !== true && raw.enabled !== false, fingerprint: fingerprint(raw),
      mail: { address, password, ...(raw.contactStopFile !== undefined ? { contactStopFile: typeof raw.contactStopFile === 'string' ? raw.contactStopFile : '' } : {}), ...(text(raw.user) ? { user: text(raw.user) } : {}), ...(imap ? { imap } : {}), ...(smtp ? { smtp } : {}), ...(text(raw.agent) ? { agent: text(raw.agent) } : {}) },
    });
  }
  const a2a = files.a2a.read();
  if (a2a.problem) problems.push(`${A2A_FILE}: ${a2a.problem}.`);
  for (const [name, raw] of Object.entries((a2a.value.agents ?? {}) as Root)) {
    const entry = a2aEntry(name, raw, taken, problems);
    if (entry) connectors.push(entry);
  }
  return { connectors, problems };
}

/** One entry of a2a.json: {"url": card or base address, "headers"?, "allowPrivateNetwork"?, "interfaceOrigins"?, "sendHeadersToInterfaceOrigins"?, "timeoutSeconds"?, "disabled"?}. */
function a2aEntry(name: string, raw: unknown, taken: Set<string>, problems: string[]): Connector | undefined {
  if (!isRecord(raw)) { problems.push(`${A2A_FILE}: "${name}" must be an object.`); return undefined; }
  const url = text(raw.url) ?? text(raw.cardUrl);
  let parsed: URL | undefined;
  try { parsed = url ? new URL(url) : undefined; } catch { parsed = undefined; }
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    problems.push(`${A2A_FILE}: "${name}" needs "url" – the agent's card or base address (https://…, no user name or password).`);
    return undefined;
  }
  const origins = Array.isArray(raw.interfaceOrigins) ? raw.interfaceOrigins.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim()) : undefined;
  const seconds = Number(raw.timeoutSeconds);
  // "agent" (the colleague a mailbox wakes) has no meaning here: an A2A agent sends nothing by itself that Autark listens for.
  // It is named instead of kept as a field that looks like it works.
  if (raw.agent !== undefined) problems.push(`${A2A_FILE}: "${name}": "agent" has no function for A2A agents (nothing wakes a colleague) – it is ignored; remove it.`);
  return {
    id: freeId(name, taken), name, transport: 'a2a', enabled: raw.disabled !== true && raw.enabled !== false, fingerprint: fingerprint(raw), url: url!,
    ...(strings(raw.headers) ? { headers: strings(raw.headers) } : {}),
    a2a: {
      ...(raw.allowPrivateNetwork === true ? { allowPrivateNetwork: true } : {}), ...(origins?.length ? { interfaceOrigins: origins } : {}),
      ...(raw.sendHeadersToInterfaceOrigins === true ? { sendHeadersToInterfaceOrigins: true } : {}),
      ...(Number.isInteger(seconds) && seconds >= 1 && seconds <= 600 ? { timeoutSeconds: seconds } : {}),
    },
  };
}

export type ConnectorMutation =
  | { kind: 'add'; entries: Array<{ name: string; entry: Record<string, unknown> }> }
  | { kind: 'setEnabled'; id: string; name: string; transport: 'http' | 'stdio' | 'mail' | 'a2a'; enabled: boolean }
  | { kind: 'remove'; id: string; name: string; transport: 'http' | 'stdio' | 'mail' | 'a2a'; allowMailRemoval?: true }
  | { kind: 'setToken'; id: string; name: string; transport: 'http'; secretId: string };

/**
 * Mutates only named connector entries and preserves every other raw JSON field. No parser projection is serialized. A
 * file with a problem is never written over (its last good state is in use, the person's broken edit stays to be fixed);
 * right before the rename both files must still say what was read, else nothing is written.
 */
export function mutateConnectors(from: string | ConnectorFiles, mutation: ConnectorMutation, options: { validateOnly?: boolean } = {}): void {
  const files = filesOf(from);
  const which = mutation.kind === 'add' || mutation.kind === 'setToken' ? 'mcp' : mutation.transport === 'mail' ? 'mail' : mutation.transport === 'a2a' ? 'a2a' : 'mcp';
  const names = { mcp: [MCP_FILE, 'mcpServers'], mail: [MAIL_FILE, 'mailboxes'], a2a: [A2A_FILE, 'agents'] } as const;
  const target = files[which];
  const [file, section] = names[which];
  const others = (['mcp', 'mail', 'a2a'] as const).filter((key) => key !== which).map((key) => ({ open: files[key], file: names[key][0] }));
  const parsed = target.read();
  if (parsed.problem) throw new Error(`${file} is invalid.`);
  const before = parsed.text;
  const otherReads = others.map((entry) => ({ ...entry, read: entry.open.read() }));
  for (const entry of otherReads) if (entry.read.problem) throw new Error(`${entry.file} is invalid.`);
  const current = readConnectors(files);
  if (current.problems.length) throw new Error('Connector files have problems; fix them before changing apps.');
  const root = (before === undefined ? {} : JSON.parse(before)) as Root; // a fresh copy: the value in use stays as read
  const rawSection = root[section] ?? {};
  if (!isRecord(rawSection)) throw new Error(`${file} has an invalid ${section} section.`);
  const entries: Record<string, unknown> = Object.assign(Object.create(null) as Record<string, unknown>, rawSection);
  if (mutation.kind === 'add') {
    if (!mutation.entries.length) throw new Error('No connectors to add.');
    if (mutation.entries.length > 40) throw new Error('A maximum of 40 connectors can be added at once.');
    const existingNames = new Set(current.connectors.map((item) => item.name));
    const names = new Set<string>();
    const addedNames: string[] = [];
    for (const { name, entry } of mutation.entries) {
      if (!name.trim() || name.length > 120 || names.has(name) || existingNames.has(name) || Object.hasOwn(entries, name) || !isRecord(entry)) throw new Error('Connector names must be unique and entries valid.');
      if (isArrayIndexKey(name)) throw new Error('Integer connector names change object order; rename them on the PC first.');
      names.add(name);
      addedNames.push(name);
      const allowed = new Set(['url', 'serverUrl', 'command', 'args', 'cwd', 'env', 'headers', 'resultProjection']);
      if (Object.keys(entry).some((key) => !allowed.has(key))) throw new Error('Connector entry has unsupported fields.');
      if (Object.hasOwn(entry, 'resultProjection') && !parseResultProjections(entry.resultProjection)) throw new Error('Invalid connector resultProjection rules.');
      const http = typeof entry.url === 'string' || typeof entry.serverUrl === 'string';
      const stdio = typeof entry.command === 'string';
      if (Object.hasOwn(entry, 'url') && Object.hasOwn(entry, 'serverUrl')) throw new Error('Use either url or serverUrl, not both.');
      if (http === stdio || (http && (Object.hasOwn(entry, 'command') || Object.hasOwn(entry, 'args') || Object.hasOwn(entry, 'cwd') || Object.hasOwn(entry, 'env'))) ||
          (stdio && (Object.hasOwn(entry, 'url') || Object.hasOwn(entry, 'serverUrl') || Object.hasOwn(entry, 'headers')))) {
        throw new Error('Connector entry must describe either one HTTP server or one local command.');
      }
      const urlValue = typeof entry.url === 'string' ? entry.url : entry.serverUrl;
      if (http) {
        let url: URL;
        try { url = new URL(urlValue as string); } catch { throw new Error('Connector URL is invalid.'); }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname) throw new Error('Connector URL must be HTTP(S) without embedded credentials.');
      } else if (typeof entry.command !== 'string' || !entry.command.trim()) throw new Error('Connector command is required.');
      if (Object.hasOwn(entry, 'args') && (!Array.isArray(entry.args) || entry.args.some((arg) => typeof arg !== 'string'))) throw new Error('Connector arguments must be strings.');
      for (const field of ['headers', 'env'] as const) {
        if (!Object.hasOwn(entry, field)) continue;
        if (!isRecord(entry[field]) || Object.values(entry[field]).some((value) => typeof value !== 'string')) throw new Error(`Connector ${field} must contain text values.`);
      }
      if (Object.hasOwn(entry, 'cwd') && (typeof entry.cwd !== 'string' || !entry.cwd.trim())) throw new Error('Connector working directory must be text.');
      const secretHandle = (value: unknown) => typeof value === 'string' && /^(?:(?:Bearer|Token|Basic)\s+)?secret:\/\/[A-Za-z0-9_-]+$/i.test(value.trim());
      if (isRecord(entry.headers)) for (const [key, value] of Object.entries(entry.headers)) if (/authorization|token|secret|password|api[-_]?key/i.test(key) && !secretHandle(value) && !(typeof value === 'string' && /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(value))) throw new Error('Sensitive headers must use a Secrets handle.');
      if (isRecord(entry.env)) for (const [key, value] of Object.entries(entry.env)) if (/token|secret|password|api[-_]?key/i.test(key) && !secretHandle(value) && !(typeof value === 'string' && /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(value))) throw new Error('Sensitive environment values must use a Secrets handle.');
      entries[name] = entry;
    }
    const after = [
      ...current.connectors.filter((item) => item.transport !== 'mail' && item.transport !== 'a2a').map((item) => ({ name: item.name, transport: item.transport })),
      ...addedNames.map((name) => ({ name, transport: 'http' as const })),
      ...current.connectors.filter((item) => item.transport === 'mail' || item.transport === 'a2a').map((item) => ({ name: item.name, transport: item.transport })),
    ];
    assertStableExistingIds(current.connectors, after, 'Adding this name');
  } else {
    const raw = entries[mutation.name];
    if (!isRecord(raw)) throw new Error('Connector no longer exists.');
    const actualTransport = section === 'mailboxes' ? 'mail' : section === 'agents' ? 'a2a' : typeof raw.url === 'string' || typeof raw.serverUrl === 'string' ? 'http' : typeof raw.command === 'string' ? 'stdio' : undefined;
    const actualId = current.connectors.find((item) => item.name === mutation.name && item.transport === mutation.transport)?.id;
    if (actualId !== mutation.id || actualTransport !== mutation.transport) throw new Error('Connector changed; refresh the list.');
    if (mutation.kind === 'remove') {
      if (actualTransport === 'mail' && mutation.allowMailRemoval !== true) throw new Error('Mobile mailbox removal is not supported.');
      const after = current.connectors.filter((item) => !(item.name === mutation.name && item.transport === mutation.transport));
      assertStableExistingIds(current.connectors, after, 'Removing this app');
      delete entries[mutation.name];
    } else if (mutation.kind === 'setEnabled') {
      if (mutation.enabled) { delete raw.disabled; delete raw.enabled; }
      else { raw.disabled = true; delete raw.enabled; }
    } else {
      if (actualTransport !== 'http' || !/^[A-Za-z0-9_-]{1,120}$/.test(mutation.secretId)) throw new Error('A valid HTTP connector and secret handle are required.');
      const headers = isRecord(raw.headers) ? { ...raw.headers } : {};
      for (const key of Object.keys(headers)) if (key.toLowerCase() === 'authorization') delete headers[key];
      headers.Authorization = `Bearer secret://${mutation.secretId}`;
      raw.headers = headers;
    }
  }
  root[section] = entries;
  if (options.validateOnly) return;
  target.write(`${JSON.stringify(root, null, 2)}\n`, () => {
    // Not an OS compare-and-swap: an outside writer in the last moment between this compare and the rename is not caught.
    if (target.changedSince(before) || otherReads.some((entry) => entry.open.changedSince(entry.read.text))) throw new Error('Connector files changed; refresh the list and try again.');
  });
}

/** Creates the two files when they are missing (so the AI finds them). */
export function ensureFiles(files: ConnectorFiles): void {
  for (const [open, section] of [[files.mcp, 'mcpServers'], [files.mail, 'mailboxes']] as const) {
    const read = open.read();
    if (read.text !== undefined || read.problem) continue; // there – a broken one too: the person's edit stays to be fixed
    open.write(`${JSON.stringify({ [section]: {} }, null, 2)}\n`, () => { if (open.changedSince(undefined)) throw new Error(`${open.label} appeared meanwhile.`); });
  }
}

/** status.json: what the AI reads after a change (written by the runtime only, as its own write). */
export function writeStatus(dataDir: string, apps: readonly ConnectedApp[], problems: readonly string[], now: number, writes?: OwnWrites): void {
  const connectors = Object.fromEntries(apps.map((app) => [app.name, {
    id: app.id, type: app.transport === 'mail' ? 'mail' : app.transport === 'a2a' ? 'a2a' : 'mcp', status: app.status, tools: app.tools,
    ...(app.error ? { error: app.error } : {}), ...(app.signInUrl ? { signInUrl: app.signInUrl } : {}),
    ...(app.toolNames.length ? { toolNames: app.toolNames } : {}),
  }]));
  const body = { note: 'Written by the app – edit mcp.json / mail.json / a2a.json instead.', updatedAt: new Date(now).toISOString(), ...(problems.length ? { problems } : {}), connectors };
  try { writeAtomic(path.join(connectorsDir(dataDir), STATUS_FILE), `${JSON.stringify(body, null, 2)}\n`, writes); } catch { /* the next change writes it again */ }
}
