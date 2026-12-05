// A2A outbound, the agent card: loaded from the address the entry names, checked and reduced to what Autark uses.
// * Address: an entry's url ending in .json is the card itself; any other address gets /.well-known/agent-card.json.
// * The card is a stranger's text. Every string that can reach an agent goes through cleanServerText (invisible
//   characters, markup and handles gone, clipped); nothing of it is executed, and its "url" fields are not fetched except
//   the one JSON-RPC endpoint chosen below.
// * Interface: the first one with protocolBinding JSONRPC and protocolVersion 1.x (A2A 1.0 wire format). A card that
//   offers only gRPC, REST or the 0.3 shape is refused with a sentence that says what it offers.
// * The endpoint must be on the card's own origin (credentials go there) or on an origin the entry lists; it passes the
//   same address check as every request (net.ts).
// * Cache: Cache-Control max-age (0 for no-store/no-cache, at most 1 h, 5 min when absent) and ETag with If-None-Match.
// Owns: reading and validating a card. Never: sends a message, follows a card's other links, trusts a signature as approval.

import { McpAuthRequired, McpTransportError } from '../types.ts';
import { cleanServerText } from '../tools-schema.ts';
import { checkUrl, readText, send, type NetPolicy, type Resolver } from './net.ts';

export const CARD_PATH = '/.well-known/agent-card.json';
export const CARD_MAX_BYTES = 256 * 1024;
const SKILLS_MAX = 50;
const DEFAULT_MAX_AGE_S = 300;
const MAX_AGE_CAP_S = 3600;

export interface CardSkill { id: string; name: string; description: string; tags: string[] }

/** What Autark keeps of a card (all text cleaned, all lists bounded). */
export interface AgentCardInfo {
  name: string;
  description: string;
  version: string;
  /** The JSON-RPC endpoint (absolute, checked). */
  endpoint: string;
  /** The interface's tenant, to be sent in every request when set (spec 8.3.2). */
  tenant?: string;
  streaming: boolean;
  skills: CardSkill[];
  inputModes: string[];
  outputModes: string[];
  /** Names of the security scheme kinds the card declares (information only). */
  auth: string[];
  signed: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown, max: number): unknown[] => (Array.isArray(value) ? value.slice(0, max) : []);
const words = (value: unknown, max: number, count = 12): string[] => list(value, count).map((item) => cleanServerText(item, max)).filter(Boolean);

/** The card's address for an entry's url. */
export function cardUrlOf(entryUrl: string): string {
  let url: URL;
  try { url = new URL(entryUrl); } catch { throw new McpTransportError('The agent address is not a valid web address.', false); }
  url.hash = '';
  if (/\.json$/i.test(url.pathname)) return url.href;
  url.pathname = `${url.pathname.replace(/\/+$/, '')}${CARD_PATH}`;
  return url.href;
}

/** The origins an entry allows besides the card's own (invalid entries are dropped). */
export function originsOf(values: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const value of values ?? []) { try { out.push(new URL(value).origin); } catch { /* not an address */ } }
  return out;
}

function interfaceOf(card: Record<string, unknown>): Record<string, unknown> {
  const all = list(card.supportedInterfaces, 20).filter(isRecord);
  const major1 = (entry: Record<string, unknown>) => /^1(\.|$)/.test(String(entry.protocolVersion ?? ''));
  const found = all.find((entry) => String(entry.protocolBinding ?? '').toUpperCase() === 'JSONRPC' && major1(entry));
  if (found) return found;
  const offered = [...new Set(all.map((entry) => `${cleanServerText(entry.protocolBinding, 20) || '?'} ${cleanServerText(entry.protocolVersion, 12) || '?'}`))].slice(0, 5);
  if (!all.length) {
    const legacy = typeof card.url === 'string' && card.protocolVersion;
    throw new McpTransportError(legacy
      ? `The agent speaks the old A2A ${cleanServerText(card.protocolVersion, 12)} card format; Autark needs A2A 1.0 (JSON-RPC).`
      : 'The agent card names no interface.', false);
  }
  throw new McpTransportError(`The agent offers no JSON-RPC interface for A2A 1.0 (it offers: ${offered.join(', ')}).`, false);
}

/** The card's text reduced and checked; throws a McpTransportError (nothing sent) when it cannot be used. */
export function parseCard(body: unknown, cardUrl: string, policy: NetPolicy, interfaceOrigins: readonly string[]): AgentCardInfo {
  if (!isRecord(body)) throw new McpTransportError('The agent card is not a JSON object.', false);
  const name = cleanServerText(body.name, 80);
  if (!name) throw new McpTransportError('The agent card has no name.', false);
  const face = interfaceOf(body);
  const raw = typeof face.url === 'string' ? face.url : '';
  let endpoint: URL;
  try { endpoint = new URL(raw, cardUrl); } catch { throw new McpTransportError('The agent card names an invalid endpoint address.', false); }
  const home = new URL(cardUrl);
  if (endpoint.origin !== home.origin && !interfaceOrigins.includes(endpoint.origin)) {
    throw new McpTransportError('The agent card names an endpoint on another website; add its origin to "interfaceOrigins" in the entry if that is intended.', false);
  }
  endpoint = checkUrl(endpoint.href, policy);
  const capabilities = isRecord(body.capabilities) ? body.capabilities : {};
  const skills = list(body.skills, SKILLS_MAX).filter(isRecord).map((skill): CardSkill => ({
    id: cleanServerText(skill.id, 64), name: cleanServerText(skill.name, 80), description: cleanServerText(skill.description, 240), tags: words(skill.tags, 32, 8),
  })).filter((skill) => skill.id || skill.name);
  const schemes = isRecord(body.securitySchemes) ? Object.values(body.securitySchemes).filter(isRecord).map((scheme) => Object.keys(scheme).find((key) => /SecurityScheme$/.test(key)) ?? Object.keys(scheme)[0] ?? '') : [];
  const tenant = typeof face.tenant === 'string' && face.tenant.trim() ? face.tenant.trim().slice(0, 200) : undefined;
  return {
    name, description: cleanServerText(body.description, 400), version: cleanServerText(body.version, 40), endpoint: endpoint.href,
    ...(tenant ? { tenant } : {}), streaming: capabilities.streaming === true, skills,
    inputModes: words(body.defaultInputModes, 60), outputModes: words(body.defaultOutputModes, 60),
    auth: [...new Set(schemes.map((scheme) => cleanServerText(scheme.replace(/SecurityScheme$/, ''), 24)).filter(Boolean))].slice(0, 8),
    signed: list(body.signatures, 8).length > 0,
  };
}

function maxAgeOf(headers: Record<string, string>): number {
  const control = (headers['cache-control'] ?? '').toLowerCase();
  if (/\b(no-store|no-cache)\b/.test(control)) return 0;
  const match = /\bs-maxage=(\d+)|\bmax-age=(\d+)/.exec(control);
  return match ? Math.min(MAX_AGE_CAP_S, Number(match[1] ?? match[2])) : DEFAULT_MAX_AGE_S;
}

export interface CardLoaderOptions {
  url: string;
  headers?: () => Promise<Record<string, string>>;
  policy: NetPolicy;
  interfaceOrigins?: readonly string[];
  resolver?: Resolver;
  now?: () => number;
  /** The time limit of one card request, headers and body (default 20 s). */
  timeoutMs?: number;
  /** The connection's life: when it ends, a running card request ends with it. */
  signal?: AbortSignal;
}

const stopped = () => Object.assign(new Error('The call was stopped.'), { name: 'AbortError' });

/** The one running card request and who waits for it. */
interface Pending { promise: Promise<AgentCardInfo>; control: AbortController; waiters: number }

/**
 * Loads the card once and again after its cache time ("If-None-Match" first), shared by every call of a connection.
 * The request belongs to the connection, not to the caller that started it: a caller that stops leaves alone, the others
 * still get the card; when the last one has left the request is cancelled (its socket closes).
 */
export class CardLoader {
  private readonly o: CardLoaderOptions;
  private readonly cardUrl: string;
  private card?: AgentCardInfo;
  private etag?: string;
  private expires = 0;
  private pending?: Pending;

  constructor(options: CardLoaderOptions) {
    this.o = options;
    this.cardUrl = cardUrlOf(options.url);
    checkUrl(this.cardUrl, options.policy);
  }

  get address(): string { return this.cardUrl; }

  /** The current card (cached while fresh); `signal` ends this caller's wait only. */
  load(signal?: AbortSignal): Promise<AgentCardInfo> {
    const now = (this.o.now ?? Date.now)();
    if (this.card && now < this.expires) return Promise.resolve(this.card);
    if (signal?.aborted) return Promise.reject(stopped());
    let entry = this.pending;
    if (!entry) {
      const control = new AbortController();
      const lifetime = this.o.signal;
      const link = () => control.abort();
      if (lifetime?.aborted) link(); else lifetime?.addEventListener('abort', link, { once: true });
      const made: Pending = {
        control, waiters: 0,
        promise: this.fetch(control.signal).finally(() => { lifetime?.removeEventListener('abort', link); if (this.pending === made) this.pending = undefined; }),
      };
      made.promise.catch(() => undefined); // every waiter has its own handling; this one only stops an unhandled rejection when none is left
      entry = this.pending = made;
    }
    const running = entry;
    running.waiters += 1;
    return new Promise<AgentCardInfo>((resolve, reject) => {
      const leave = () => { signal?.removeEventListener('abort', onStop); running.waiters -= 1; };
      const onStop = () => {
        leave();
        if (running.waiters === 0) { if (this.pending === running) this.pending = undefined; running.control.abort(); }
        reject(stopped());
      };
      signal?.addEventListener('abort', onStop, { once: true });
      running.promise.then((card) => { leave(); resolve(card); }, (error: unknown) => { leave(); reject(error); });
    });
  }

  private async fetch(signal?: AbortSignal): Promise<AgentCardInfo> {
    const now = this.o.now ?? Date.now;
    const headers: Record<string, string> = { accept: 'application/json', ...(await this.o.headers?.() ?? {}) };
    if (this.etag && this.card) headers['if-none-match'] = this.etag;
    const response = await send({ method: 'GET', url: this.cardUrl, headers, ...(signal ? { signal } : {}), timeoutMs: this.o.timeoutMs ?? 20_000, policy: this.o.policy, ...(this.o.resolver ? { resolver: this.o.resolver } : {}) });
    if (response.status === 304 && this.card) {
      response.destroy();
      this.expires = now() + maxAgeOf(response.headers) * 1000;
      return this.card;
    }
    if (response.status === 401 || response.status === 403) {
      response.destroy();
      throw new McpAuthRequired({ status: response.status });
    }
    if (response.status !== 200) {
      response.destroy();
      throw new McpTransportError(response.status === 404 ? 'No agent card was found at that address (404).' : `The agent card could not be loaded (HTTP ${response.status}).`, false);
    }
    const text = await readText(response, CARD_MAX_BYTES, false); // inside the request's one time limit
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new McpTransportError('The agent card is not valid JSON.', false); }
    const card = parseCard(body, this.cardUrl, this.o.policy, originsOf(this.o.interfaceOrigins));
    this.card = card;
    this.etag = response.headers.etag;
    this.expires = now() + maxAgeOf(response.headers) * 1000;
    return card;
  }
}
