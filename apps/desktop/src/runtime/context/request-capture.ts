// Owns: the latest main-lane dispatch, private to this runtime/company, and its end with the agent or person it belongs to.
// Never: writes files, logs, sync, events or agent tools.
import { WorkforceError } from '../../shared/errors.ts';
import type { ContextRead, ContextRecord, ContextReason, ContextResult } from '../../shared/api/methods-context.ts';
import { maskKeyShapes } from '../secrets/redact.ts';
import type { RuntimeServices } from '../contracts.ts';

export const BODY_LIMIT = 24 * 1024 * 1024;
const CACHE_LIMIT = 64 * 1024 * 1024;
const CHUNK = 48 * 1024;

export interface ContextCapture {
  (label: ContextRecord['label'], wire?: string, reason?: ContextReason, stripUserId?: boolean): void;
}

interface Stored {
  revision: number;
  record: ContextRecord;
  body?: string;
  blocks: string[];
  bytes: number;
}

export class RequestCaptures {
  private latest = new Map<string, Stored>();
  private revision = 0;
  private bytes = 0;
  /** Archived agents and removed users (ids, principals): a turn of theirs still running must not put its request back. */
  private gone = new Set<string>();

  /** Drops what `who` (an agent id or a user principal) has here and takes nothing more from it. */
  evict(who: string): void {
    this.gone.add(who);
    for (const [key, stored] of this.latest) {
      if (!(JSON.parse(key) as string[]).includes(who)) continue;
      this.bytes -= stored.bytes;
      this.latest.delete(key);
    }
  }

  readmit(who: string): void {
    this.gone.delete(who);
  }

  capture(principal: string, identity: Pick<ContextRecord, 'engine' | 'agentId' | 'runId'>, redact: (text: string) => string, now: () => number): ContextCapture {
    const key = JSON.stringify([identity.agentId, principal]);
    return (label, wire, reason, stripUserId) => {
      if (this.gone.has(identity.agentId) || this.gone.has(principal)) return;
      const record: ContextRecord = { ...identity, at: now(), label, reason };
      const stored: Stored = { revision: ++this.revision, record, blocks: [], bytes: 0 };
      try {
        if (wire !== undefined) {
          if (Buffer.byteLength(wire) > BODY_LIMIT) record.reason = 'too-large';
          else {
            // Apply the vault matcher on decoded values as well as serialized JSON: escaping can split up a secret,
            // and the surrounding JSON key can provide the label needed to recognize a short PIN/code.
            const parsed = JSON.parse(wire);
            let masked = false;
            if (stripUserId && parsed?.metadata && typeof parsed.metadata === 'object' && Object.hasOwn(parsed.metadata, 'user_id')) {
              delete parsed.metadata.user_id;
              masked = true;
            }
            const mask = (value: string) => {
              const safe = maskKeyShapes(redact(value));
              masked ||= safe !== value;
              return safe;
            };
            const clean = (value: unknown): unknown => {
              if (typeof value === 'string') return mask(value);
              if (Array.isArray(value)) return value.map(clean);
              if (!value || typeof value !== 'object') return value;
              const entries = Object.entries(value).map(([key, item]) => [mask(key), clean(item)] as const);
              if (new Set(entries.map(([key]) => key)).size !== entries.length) throw new Error('Colliding masked keys');
              return Object.fromEntries(entries);
            };
            const serialized = JSON.stringify(clean(parsed));
            const safe = mask(serialized);
            masked ||= serialized !== safe;
            const body = masked ? safe : wire;
            const data = JSON.parse(body);
            const fields: [string, unknown][] = data && typeof data === 'object' && !Array.isArray(data) ? Object.entries(data) : [['$', data]];
            stored.body = body;
            stored.blocks = fields.map(([, value]) => JSON.stringify(value));
            stored.bytes = (body.length + stored.blocks.reduce((sum, block) => sum + block.length, 0)) * 2;
            if (stored.bytes > CACHE_LIMIT || fields.length > 256) {
              stored.body = undefined; stored.blocks = []; stored.bytes = 0;
              record.reason = 'too-large';
            } else record.tokensPerBlock = fields.map(([key], i) => ({ key, chars: stored.blocks[i]!.length, tokens: Math.ceil(stored.blocks[i]!.length / 4) }));
            if (masked) record.masked = true;
          }
        }
      } catch {
        // Fail closed; parse/redaction errors may themselves contain some of the raw input.
        record.reason = 'unreadable';
      }
      if (!stored.body && label !== 'unavailable') record.label = 'unavailable';
      this.bytes -= this.latest.get(key)?.bytes ?? 0;
      this.latest.delete(key);
      this.latest.set(key, stored);
      this.bytes += stored.bytes;
      while ((this.bytes > CACHE_LIMIT && this.latest.size > 1) || this.latest.size > 256) {
        const first = this.latest.keys().next().value!;
        this.bytes -= this.latest.get(first)!.bytes;
        this.latest.delete(first);
      }
    };
  }

  inspect(principal: string, p: ContextRead): ContextResult {
    const current = this.latest.get(JSON.stringify([p.id, principal]));
    if (!p.part) return current ? { record: current.record, revision: current.revision } : { record: null };
    if (!current || p.revision !== current.revision) throw new WorkforceError('conflict', 'A newer request arrived. Reload the context.');
    if (p.part === 'search') {
      const query = p.query?.trim().toLowerCase();
      return { record: null, matches: query ? current.blocks.flatMap((block, i) =>
        (current.record.tokensPerBlock?.[i]?.key.toLowerCase().includes(query) || block.toLowerCase().includes(query)) ? [i] : []) : [] };
    }
    const value = p.part === 'body' ? current.body : current.blocks[p.block ?? -1];
    if (value === undefined) throw new WorkforceError('not_found', 'No context body is available.');
    const at = p.offset ?? 0;
    const end = at + CHUNK;
    return { record: null, chunk: value.slice(at, end), ...(end < value.length ? { nextOffset: end } : {}) };
  }
}

// The same runtime instance that holds turn state is the lookup key (not agent id process-wide).
const byCompany = new WeakMap<object, RequestCaptures>();
export function capturesOf(db: object): RequestCaptures {
  let store = byCompany.get(db);
  if (!store) byCompany.set(db, store = new RequestCaptures());
  return store;
}

/** Ends the captures of an agent with its archive and those of a user with their removal (the org's and people's events). */
export function evictRemoved(s: Pick<RuntimeServices, 'db' | 'bus'> & Partial<Pick<RuntimeServices, 'numbers'>>): void {
  const store = capturesOf(s.db);
  const set = (who: string, gone: boolean) => { if (gone) store.evict(who); else store.readmit(who); };
  const user = (personId: string, gone: boolean) => { const n = s.numbers?.userOf(personId)?.n; if (n !== undefined) set(`user:${n}`, gone); };
  s.bus.on('agent.removed', ({ id }) => store.evict(id));
  s.bus.on('agent.upserted', (agent) => set(agent.id, agent.archivedAt !== undefined)); // also an archive or restore on another PC
  s.bus.on('person.removed', ({ id }) => user(id, true));
  s.bus.on('person.upserted', (person) => user(person.id, person.status === 'revoked'));
}
