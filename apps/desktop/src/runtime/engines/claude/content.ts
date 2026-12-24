// The content of the user message a Claude Code turn sends (stream-json input): the blocks and their order.
// Owns: the blocks' form. Never: writes a file, or fails a turn because a picture cannot be read (a line says so instead).

import * as path from 'node:path';
import type { EngineTurnInput } from '../types.ts';
import { contextText, fileLine, standingText, unheardLine } from '../shared.ts';
import type { FileOps } from './files.ts';

/**
 * The user message: a standing update first, marked as the system's (shared.ts standingText – Claude Code's stream-json input
 * takes only user lines: 2.1.352 answers a role "system" with "Expected message role 'user', got 'system'" and drops a line of
 * type "system", tried 20.12.2026), then the live context block, then the turn's input (text, images, files).
 */
export async function userContent(files: Pick<FileOps, 'readFile'>, input: EngineTurnInput): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  const standing = standingText(input.system.standing);
  if (standing) out.push({ type: 'text', text: standing });
  const context = contextText(input.system.volatile);
  if (context) out.push({ type: 'text', text: context });
  for (const item of input.input) {
    if (item.type === 'text') out.push({ type: 'text', text: item.text });
    else if (item.type === 'image') {
      try {
        const data = Buffer.from(await files.readFile(item.path)).toString('base64');
        out.push({ type: 'image', source: { type: 'base64', media_type: item.mime, data } });
      } catch { out.push({ type: 'text', text: `[image unavailable: ${path.basename(item.path)}]` }); }
    } else out.push({ type: 'text', text: item.type === 'audio' ? unheardLine(item) : fileLine(item) }); // 2.1.84: a recording with its words
  }
  if (!out.length) out.push({ type: 'text', text: '(continue)' });
  return out;
}
