// Which stored files are read as text piece by piece, where the person looks (../long-text/LongText.tsx), instead of being
// loaded whole before their view opens (25.12.2026, the owner: no more "file too large"): every text over TEXT_VIEW_MAX, and
// a page, a table, a mail or a calendar in plain letters that is too large to load at all – its words are better than a refusal.
// Owns: that choice. Never: reads a file (FileStage.tsx does) or draws one.

import type { FileRef } from '../../../shared/model/system.ts';
import { TEXT_VIEW_MAX } from '../media-facts.ts';
import { extOf, viewByBytes, viewFor } from './view-file.ts';

/** `most`: how much of a file can be loaded here. 'look': neither name nor type says what it is, so its first bytes decide (textAtStart). */
export function isLongText(file: Pick<FileRef, 'name' | 'mime' | 'size'>, most: number): boolean | 'look' {
  if (file.size <= TEXT_VIEW_MAX) return false;
  const view = viewFor(file.mime, file.name);
  if (view === null) return 'look';
  if (view === 'text') return true;
  if (file.size <= most) return false;
  return view === 'markdown' || view === 'html' || view === 'mail' || view === 'cards'
    || (view === 'sheet' && (/^[ct]sv$/.test(extOf(file.name)) || /^text\//i.test(file.mime)));
}

/** Whether a long file nothing names starts as text; calendar entries and contacts do too, and keep their own view. */
export const textAtStart = (head: Uint8Array): boolean => viewByBytes(head) === 'text';
