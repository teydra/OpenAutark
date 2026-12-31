// Handing a shown picture or video on (Viewer.tsx): the phone's own share sheet, and a picture into the PC's clipboard.
// The Android app shares the copy it saved in Downloads (PhoneDownloads.java), so an unsaved file is saved first; a browser
// takes the bytes itself. The iPhone app's "Save to phone" is its share sheet already.
// Owns: those two ways. Never: draws a button or decides where a file is saved.

import type { FileRef } from '../../shared/model/system.ts';
import { readStored } from '../lib/files.ts';
import { isPhoneApp } from '../pwa/native.ts';
import { nativeValue } from '../pwa/native-port.ts';
import { appSaveMax, BROWSER_DOWNLOAD_MAX, onSavedFile, openable, openSaved } from '../pwa/phone-download.ts';
import { saveFile } from './media-save.ts';

/** Whether this device can share the file; an older app does not say so. */
export function canShare(file: FileRef): boolean {
  if (isPhoneApp()) return nativeValue('share') === true && file.size <= appSaveMax();
  if (file.size > BROWSER_DOWNLOAD_MAX || typeof navigator.canShare !== 'function') return false;
  return navigator.canShare({ files: [new File([], file.name, { type: file.mime })] });
}

export async function shareFile(file: FileRef): Promise<void> {
  if (isPhoneApp()) {
    if (!openable.peek().has(file.id)) {
      const there = onSavedFile(file.id);
      try { await saveFile(file); await there.done; } finally { there.stop(); }
    }
    await openSaved(file.id, true);
    return;
  }
  const bytes = await readStored(file.id, BROWSER_DOWNLOAD_MAX);
  try { await navigator.share({ files: [new File([bytes], file.name, { type: file.mime })] }); }
  catch (error) { if ((error as Error).name !== 'AbortError') throw error; } // the person closed the sheet
}

/** The drawn picture as a PNG in the clipboard: the one picture type every app takes. */
export async function copyPicture(picture: HTMLImageElement | null): Promise<void> {
  if (!picture?.naturalWidth) throw new Error('The picture is still loading.');
  const canvas = document.createElement('canvas');
  canvas.width = picture.naturalWidth;
  canvas.height = picture.naturalHeight;
  canvas.getContext('2d')!.drawImage(picture, 0, 0);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw new Error('The picture is too large to copy.');
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}
