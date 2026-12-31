// What the large view over the app shows (Viewer.tsx): a picture or video of a chat, and which ones lie beside it. A click on
// a picture opens it at once, as in any messenger, and the arrows or a swipe go through that chat's loaded pictures and videos.
// Owns: the open view and its list. Never: draws it, or loads messages.

import { signal } from '@preact/signals';
import type { Attachment } from '../../shared/model/chat.ts';
import { messagesFor } from '../lib/chat-lines.ts';
import { isLocalFile } from '../lib/local-file-store.ts';
import { isRecording } from '../lib/media-kinds.ts';

export interface Viewed { fileId: string; name?: string; mime?: string; size?: number }
export interface OpenViewer { items: Viewed[]; at: number; chat?: string }

export const viewer = signal<OpenViewer | null>(null);

/** A picture, or a video that is no recording. */
export const viewable = (file: Attachment): boolean => file.mime.startsWith('image/') || (file.mime.startsWith('video/') && !isRecording(file));

/** The list around `file`, each file once; one the chat's messages do not carry (a picture in an agent's block) stands alone (pure). */
export function around(file: Viewed, files: readonly Attachment[]): Pick<OpenViewer, 'items' | 'at'> {
  const items = [...new Map(files.filter((each) => !isLocalFile(each.fileId) && viewable(each)).map((each) => [each.fileId, each])).values()];
  const at = items.findIndex((each) => each.fileId === file.fileId);
  return at < 0 ? { items: [file], at: 0 } : { items, at };
}

export function openViewer(file: Viewed, chat?: string): void {
  const files = chat ? messagesFor(chat).peek().flatMap((message) => message.attachments ?? []) : [];
  viewer.value = { ...around(file, files), ...(chat ? { chat } : {}) };
}

export const closeViewer = (): void => { viewer.value = null; };

/** One picture on (1) or back (-1); nothing at either end. */
export function stepViewer(step: number): void {
  const now = viewer.peek();
  if (now?.items[now.at + step]) viewer.value = { ...now, at: now.at + step };
}
