// Owns: the text-only shape and filtering of a PC-confirmed page for Android's opt-in copy.
// Never: carries attachments, tool output, draft fields, structured blocks or live message metadata.
import type { Message } from './chat.ts';
import { redactSecrets } from '../secrets/redact-text.ts';

export type OfflineLine = Pick<Message, 'id' | 'conversationId' | 'seq' | 'authorId' | 'authorKind' | 'kind' | 'body' | 'createdAt' | 'editedAt'>;

export function projectOfflinePage(chat: string, lines: readonly Message[], exact: (text: string) => string): OfflineLine[] {
  return lines.slice().sort((a, b) => a.seq - b.seq).slice(-20).flatMap((line) => {
    if (line.conversationId !== chat || line.state !== 'final' || line.silent ||
        (line.kind !== 'text' && line.kind !== 'answer')) return [];
    // Structured content can contain hidden tool output, app code and credentials. Omit all fenced blocks.
    let fence = '';
    const plain = line.body.split('\n').flatMap((part) => {
      const match = /^\s*(`{3,}|~{3,})(.*)$/.exec(part);
      if (fence) {
        if (match && match[1].startsWith(fence) && !match[2].trim()) fence = '';
        return [];
      }
      if (!match) return [part];
      fence = match[1];
      return ['[Block omitted]'];
    }).join('\n');
    const body = redactSecrets(exact(plain)).replace(/secret:\/\/[\w.-]+/g, '[redacted]').slice(0, 8000);
    return body.trim() ? [{
      id: line.id, conversationId: chat, seq: line.seq, authorId: line.authorId, authorKind: line.authorKind,
      kind: line.kind, body, createdAt: line.createdAt, ...(line.editedAt !== undefined ? { editedAt: line.editedAt } : {}),
    }] : [];
  });
}
