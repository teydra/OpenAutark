// Send of the `record` widget's takes (Record.tsx, Voiceover.tsx): the size limit, the upload with its thin bar, the answer.
// Owns: that one path. Never: records, or drops a take that was not answered (the widget does once `send` says true).

import { useState } from 'preact/hooks';
import { uploadBlob } from '../../lib/files.ts';
import { toastError } from '../../lib/toasts.ts';
import type { AskWidgetProps } from './ask-types.ts';

/** "2026-11-16-14-03-09" for a take's file name (no ':' – the store would turn it into '_'). */
export const takeStamp = (): string => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

export function useTakeUpload({ block, submit }: AskWidgetProps) {
  const [progress, setProgress] = useState<number | null>(null);
  /** Uploads the take and answers with it plus `facts`; true once the answer went through (else a toast said why). */
  const send = async (blob: Blob, name: string, facts: { mime: string; seconds: number; video?: string }): Promise<boolean> => {
    if (typeof block.maxBytes === 'number' && blob.size > block.maxBytes) {
      toastError(new Error('This recording is too large. Record a shorter take.'), 'Upload failed');
      return false;
    }
    setProgress(0);
    try {
      const ref = await uploadBlob(blob, name, setProgress);
      return await submit({ file: ref.id, name: ref.name || name, size: ref.size, ...facts });
    } catch (error) {
      toastError(error, 'Upload failed');
      return false;
    } finally {
      setProgress(null);
    }
  };
  const bar = progress !== null && (
    <div class="w-thin-bar" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${progress * 100}%` }} /></div>
  );
  return { uploading: progress !== null, bar, send };
}
