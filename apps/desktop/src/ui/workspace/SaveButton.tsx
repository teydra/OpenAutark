// The one "Save to phone" (in a phone app) / "Download" (a browser) button of a stored file: the Media and Video tabs'
// line, a `file` block and a player that cannot play. It saves the file itself (media-save.ts) – never a player's light
// copy – and says how far a save over the link is.
// Owns: that button. Never: decides how a file is saved or where it lands.

import { useState } from 'preact/hooks';
import type { FileRef } from '../../shared/model/system.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { isPhoneApp } from '../pwa/native.ts';
import { cantSave, saveFile } from './media-save.ts';

/** What the button says: "Save to phone" in a phone app, else "Download" (the line under a light-copy player points to it). */
export const saveLabel = (): string => (isPhoneApp() ? 'Save to phone' : 'Download');

/** `size`: the file's bytes when the caller knows them – a file this page can never save has no button (the line beside it says why). */
export function SaveButton(props: { fileId?: string; file?: FileRef | null; name?: string; size?: number; class?: string }) {
  const [saving, setSaving] = useState<number | null>(null); // the share that arrived, null: not saving
  const id = props.file?.id ?? props.fileId;
  const size = props.file?.size ?? props.size;
  const save = () => {
    if (!id) return;
    setSaving(0);
    void Promise.resolve(props.file ?? rpc.call('files.get', { id }))
      .then((file) => saveFile(props.name ? { ...file, name: props.name } : file, undefined, setSaving))
      .catch((error: unknown) => toastError(error, "Couldn't save the file"))
      .finally(() => setSaving(null));
  };
  const label = saving === null ? saveLabel() : saving ? `Saving… ${Math.round(saving * 100)} %` : 'Saving…';
  if (size !== undefined && cantSave(size)) return null;
  return <button type="button" class={`button secondary ${props.class ?? ''}`} disabled={!id || saving !== null} onClick={save}>{label}</button>;
}
