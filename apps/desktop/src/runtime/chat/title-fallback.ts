// The model fallback for a chat's title (task_k9mr7ep1 p2, Konrad 02.12.2026): only when the rules of
// shared/text/chat-title.ts find nothing usable in the first human message (empty, only filler or symbols), the
// runtime's small helper model (day/helper.ts: the cheap route of decision/engine-runner.ts) names the chat in 2–5 words.
// Why not the decision hub: it answers choices, scores and yes/no, never a free text.
// - At most one ask per chat, ever: a kv marker (ns TITLE_ASK_NS, key = chat id) is claimed before the call – no migration.
// - Asynchronous after the message is committed; any failure or timeout is dropped silently (no title, no error).
// - A chat named by a person or an agent (titleNamed / settings.namedBy) or titled meanwhile is never overwritten: checked
//   before the call and again right before the write (no await between that check and the write).
// Owns: the ask, cleaning its answer, the marker. Never: renames a named chat, throws into the chat's send.

import { TITLE_MAX } from '../../shared/text/chat-title.ts';
import type { Conversation } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import { helperOf, type HelperDeps } from '../day/helper.ts';
import type { StructuredRunner } from '../decision/types.ts';

export const TITLE_ASK_NS = 'chat.title-ask';
const TITLE_MS = 20_000;
const BODY_CHARS = 1000;
const SYSTEM = 'You name a chat from its first message. Answer with the name only: 2 to 5 words, in the language of the message, '
  + 'no URL, no quotation marks, no emoji, no ending punctuation. If the message holds nothing to name, answer with an empty title.';
const SCHEMA = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false };

export type TitleFallbackDeps = Pick<RuntimeServices, 'db' | 'clock'> & Omit<HelperDeps, 'clock'> & Partial<Pick<RuntimeServices, 'secrets' | 'log'>>;

/** Whether the chat may still get a title from the runtime: unnamed by anyone and untitled. */
export function mayTitle(conversation: Conversation | undefined): conversation is Conversation {
  return !!conversation && !conversation.titleNamed && !conversation.settings.namedBy && !conversation.title.trim();
}

/** A model's answer as a chat title: one line, no links or quotes, at most TITLE_MAX characters cut at a word boundary; '' when nothing is left. */
export function cleanModelTitle(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const line = raw.replace(/\r/g, '').split('\n').map((part) => part.trim()).find(Boolean) ?? '';
  const words = line
    .replace(/^(title|titel|name)\s*:\s*/i, '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ')
    .replace(/["'`„“”‚‘’«»‹›*_#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s.,;:!?…-]+$/u, '')
    .split(' ')
    .filter(Boolean);
  if (!words.some((word) => /[\p{L}\p{N}]/u.test(word))) return '';
  let out = '';
  for (const word of words) {
    const next = out ? `${out} ${word}` : word;
    if (next.length > TITLE_MAX) break;
    out = next;
  }
  return out;
}

/** Claims the one ask of this chat; false when it was claimed before (this run or an earlier one). */
function claim(s: Pick<RuntimeServices, 'db' | 'clock'>, conversationId: string): boolean {
  return s.db.run('INSERT OR IGNORE INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)', [TITLE_ASK_NS, conversationId, '1', s.clock.now()]).changes > 0;
}

/**
 * Asks the helper model once for the chat's title and hands it to `write` while the chat may still take it. Resolves
 * when done; never rejects. Without a helper model nothing is asked and no marker is set (a later model may still try).
 */
export async function titleFromModel(
  s: TitleFallbackDeps, conversationId: string, body: string,
  chat: { get: (id: string) => Conversation | undefined; write: (conversation: Conversation, title: string) => void },
): Promise<void> {
  try {
    if (!mayTitle(chat.get(conversationId))) return;
    const runner: StructuredRunner | undefined = helperOf(s);
    if (!runner || !claim(s, conversationId)) return;
    let text = body.slice(0, BODY_CHARS);
    try { text = s.secrets?.redact(text) ?? text; } catch { /* keep the text: it held nothing usable for a title anyway */ }
    const reply = await runner({
      purpose: 'chat-title', system: SYSTEM, prompt: `Message:\n${text}`, schema: SCHEMA, effort: 'low', temperature: 0.2,
      signal: AbortSignal.timeout(TITLE_MS), deadlineMs: TITLE_MS,
    });
    const title = cleanModelTitle((reply.structured as { title?: unknown } | undefined)?.title ?? reply.text);
    const now = chat.get(conversationId); // a rename while the model ran wins
    if (title && mayTitle(now)) chat.write(now, title);
  } catch (error) {
    try { s.log?.debug?.('chat title: the model gave none', { conversationId, error: error instanceof Error ? error.message : String(error) }); } catch { /* log only */ }
  }
}
