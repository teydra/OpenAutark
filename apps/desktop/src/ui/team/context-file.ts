// "Copy as file" and "Copy as JSON" (ContextView.tsx; CEO 18.12.2026: the whole context as a file he can copy; wish T14: also as
// the pure JSON that went to the model): on the Windows desktop the file itself goes on the clipboard, to paste into a folder, a mail or a chat; a phone app saves it to Downloads; any other page
// downloads it. The line afterwards says which one it was.
// Owns: that choice and its line. Never: builds the text (shared/text/context-text.ts).

import { pushToast } from '../lib/toasts.ts';
import { bridge } from '../lib/platform.ts';
import { isAndroidApp } from '../pwa/native.ts';
import { saveToPhone } from '../pwa/phone-download.ts';
import { saveBlob } from '../workspace/media-save.ts';

export interface ContextFileDeps {
  /** Puts the file on the clipboard; false: this system cannot. */
  toClipboard(name: string, text: string): Promise<boolean>;
  toPhone(blob: Blob, name: string): Promise<boolean>;
  /** False inside the Android app: its WebView saves no blob: download. */
  blobs(): boolean;
  saveBlob(blob: Blob, name: string): void;
  say(title: string, body?: string): void;
}

const PAGE: ContextFileDeps = {
  toClipboard: async (name, text) => (await bridge?.clipboard.writeFile?.(name, text)) ?? false,
  toPhone: saveToPhone,
  blobs: () => !isAndroidApp(),
  saveBlob,
  say: (title, body) => pushToast({ title, ...(body ? { body } : {}), tone: 'info' }, 4000),
};

const TYPES = { txt: 'text/plain;charset=utf-8', json: 'application/json' };
export type ContextFileType = keyof typeof TYPES;

/** "context-2026-12-18-1430.txt", in this device's time. */
export function contextFileName(at: number, type: ContextFileType = 'txt'): string {
  const day = new Date(at), two = (value: number) => String(value).padStart(2, '0');
  return `context-${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}-${two(day.getHours())}${two(day.getMinutes())}.${type}`;
}

export async function copyContextFile(text: string, at: number, type: ContextFileType = 'txt', deps: ContextFileDeps = PAGE): Promise<void> {
  const name = contextFileName(at, type);
  if (await deps.toClipboard(name, text)) return deps.say('File copied', `Paste ${name} where you need it.`);
  const blob = new Blob([text], { type: TYPES[type] });
  if (await deps.toPhone(blob, name)) return deps.say('Saved to Downloads', name);
  if (!deps.blobs()) throw new Error('This version of the app cannot save files. Update it and try again.');
  deps.saveBlob(blob, name);
  deps.say('File downloaded', name);
}
