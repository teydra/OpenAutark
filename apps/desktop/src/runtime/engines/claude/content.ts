// The content of the user message a Claude Code turn sends (stream-json input): the blocks and their order.
// Owns: the blocks' form. Never: writes a file, or fails a turn because a picture cannot be read (a line says so instead).

import * as path from 'node:path';
import type { EngineTurnInput } from '../types.ts';
import { contextText, fileLine, standingText, unheardLine } from '../shared.ts';
import type { FileOps } from './files.ts';
import { livePieces, PIECE_CHARS } from './live-hook.ts';

/** The room the live block's tags take around a piece. */
const TAGS = contextText('.').length - 1;

/** What Autark itself tells this turn, in the pieces live-hook.ts hands over: a standing update, then its own live text, each piece of it a live block of its own. None when there is nothing of ours. */
export function ownPieces({ live, standing }: EngineTurnInput['system']): string[] {
  return live ? [...livePieces(standing?.trim() ? standing : ''), ...livePieces(live.own, PIECE_CHARS - TAGS).map((piece) => contextText(piece))] : [];
}

/**
 * The user message: a standing update first, marked as the system's (shared.ts standingText – Claude Code's stream-json input
 * takes only user lines: 2.1.352 answers a role "system" with "Expected message role 'user', got 'system'" and drops a line of
 * type "system", tried 20.12.2026), then the live context block, then the turn's input (text, images, files).
 * `apart`: ownPieces go as a system message this turn, so only the live part that quotes others stands here.
 */
export async function userContent(files: Pick<FileOps, 'readFile'>, input: EngineTurnInput, apart = false): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  const { live, volatile } = input.system;
  const standing = apart ? '' : standingText(input.system.standing);
  if (standing) out.push({ type: 'text', text: standing });
  const context = contextText(apart && live ? live.quoted : volatile);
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
