// Owns: the latest request and its feed adapter. Never: reads a session log or stores a credential.
// One last main-lane request per agent. Only the redacted snapshot enters storage and the normal owner-PC feed.
// No provider headers, attachment bytes or guesses from an engine transcript. Phones read via the secure owner RPC.
import type { ContextPart } from '../../shared/api/methods.ts';
import type { RuntimeServices } from '../contracts.ts';
import { Refused, type Kind } from '../devices/sync/kinds/kind.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'model_request';
const LIMIT = 2_000_000; // leave room in a feed page for its preceding rows and JSON framing
type Capture = { agentId: string; runId: string; model: string; modelName?: string; engine: string; at: number; boundary: 'engine' | 'http'; body: unknown };

export function recordModelRequest(s: RuntimeServices, { agentId, body, ...meta }: Capture): void {
  // Redact before JSON escaping (including newlines and quotes in secret values), and before any clipping.
  const text = JSON.stringify(body, (key, value: unknown) => {
    if (typeof value !== 'string') return value;
    if (/^(data|file_data|encrypted_content|dataBase64|authorization|api_key|access_token)$/i.test(key) || /^data:.*?;base64,/i.test(value)) return '[redacted]';
    return s.secrets.redact(value);
  });
  const cut = Buffer.byteLength(JSON.stringify(text)) > LIMIT;
  const snapshot: ContextPart = { ...meta, text: cut ? text.slice(-LIMIT / 4) : text, ...(cut && { cut }) };
  new KvRepo(s.db).set(NS, agentId, snapshot, meta.at);
  s.bus.emit('agent.request', { id: agentId });
}

export function modelRequest(s: RuntimeServices, id: string, summary = false): ContextPart[] {
  const part = new KvRepo(s.db).get<ContextPart>(NS, id);
  return part ? [{ ...part, text: summary ? '' : part.text }] : [];
}

export function modelRequestKind(s: RuntimeServices): Kind {
  const kv = new KvRepo(s.db);
  return {
    name: NS, events: [['agent.request', false]],
    keys: () => kv.list(NS).map(row => row.key),
    has: id => kv.has(NS, id),
    read: id => kv.get(NS, id),
    write(id, row) {
      if (typeof row.text !== 'string' || typeof row.runId !== 'string' || typeof row.model !== 'string' || typeof row.engine !== 'string'
        || typeof row.at !== 'number' || (row.boundary !== 'http' && row.boundary !== 'engine')) throw new Refused('Invalid model request');
      kv.set(NS, id, row, row.at);
    },
    drop: id => { kv.delete(NS, id); },
    emit: id => s.bus.emit('agent.request', { id }),
  };
}
