// Owns: Codex native item names, arguments, journal output and generated images.

import type { EngineFile } from '../types.ts';
import { isRecord, str } from '../shared.ts';
import { eventOutput } from '../output.ts';

export const OWN_ITEMS: Record<string, (item: Record<string, unknown>) => { name: string; args: unknown }> = {
  commandExecution: (item) => ({ name: 'shell', args: { command: item.command, cwd: item.cwd } }),
  fileChange: (item) => ({ name: 'apply_patch', args: { files: Array.isArray(item.changes) ? item.changes.map((c) => (isRecord(c) ? c.path : undefined)) : [] } }),
  mcpToolCall: (item) => ({ name: `${str(item.server) ?? 'mcp'}.${str(item.tool) ?? 'tool'}`, args: item.arguments }),
  webSearch: (item) => ({ name: 'web_search', args: { query: webQuery(item) } }),
  imageGeneration: () => ({ name: 'image_generation', args: {} }),
};

/**
 * B-048 E1/E2: a completed native item's full output for the ledger (tool_end.output, bounded): a command's
 * aggregated output, a file change's diffs, an MCP call's result text. None when Codex sent nothing.
 */
export function nativeOutput(type: string, item: Record<string, unknown>): ReturnType<typeof eventOutput> {
  let text = '';
  let complete = true;
  if (type === 'commandExecution') text = str(item.aggregatedOutput) ?? '';
  else if (type === 'fileChange' && Array.isArray(item.changes)) {
    complete = item.changes.every(isRecord);
    text = item.changes.filter(isRecord).map((change) => {
      const kind = isRecord(change.kind) ? str(change.kind.type) : str(change.kind);
      return `${kind ?? 'change'} ${str(change.path) ?? ''}${str(change.diff) ? `\n${change.diff as string}` : ''}`;
    }).join('\n');
  } else if (type === 'mcpToolCall') {
    const result = isRecord(item.result) ? item.result : undefined;
    const content = Array.isArray(result?.content) ? result.content : [];
    complete = content.every(part => isRecord(part) && typeof part.text === 'string' && part.text.length > 0);
    text = content.map((part) => (isRecord(part) && typeof part.text === 'string' ? part.text : '')).filter(Boolean).join('\n')
      || (isRecord(item.error) ? str(item.error.message) ?? '' : '');
  }
  return eventOutput(text, complete);
}

/** A web search item's query (or the page it opens); Codex fills it only when the item completes. */
export function webQuery(item: Record<string, unknown>): string {
  const action = isRecord(item.action) ? item.action : {};
  return str(item.query) || str(action.query) || str(action.url) || '';
}

/** A completed imageGeneration item as an engine file (undefined when it carries no image). */
export function generatedImage(item: Record<string, unknown>, n: number): EngineFile | undefined {
  if (item.status === 'failed' || isRecord(item.failure)) return undefined;
  const name = `generated-image-${n}.png`;
  const data = str(item.result);
  if (data) return { name, mime: /^data:([^;,]+)/.exec(data)?.[1] ?? 'image/png', dataBase64: data };
  const saved = str(item.savedPath);
  return saved ? { name, path: saved } : undefined;
}
