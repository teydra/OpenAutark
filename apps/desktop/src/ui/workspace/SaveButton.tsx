// The one "Save to phone" (in a phone app) / "Download" (a browser) button of a stored file: the Media and Video tabs'
// line, a `file` block and a player that cannot play. It saves the file itself (media-save.ts) – never a player's light
// copy – says how far a save over the link is, and for a moment that the phone app saved the file
// (Android writes it into Downloads; on iPhone the person picks the place in the share sheet).
// 18.12.2026: beside it "Open" for a file the Android app saved and can open (OpenSaved, also FileView.tsx).
// Owns: those buttons. Never: decides how a file is saved or where it lands.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { FileRef } from '../../shared/model/system.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { isAndroidApp, isPhoneApp } from '../pwa/native.ts';
import { onSaved, openable, openSaved } from '../pwa/phone-download.ts';
import { cantSave, saveFile } from './media-save.ts';

/** What the button says: "Save to phone" in a phone app, else "Download" (the line under a light-copy player points to it). */
export const saveLabel = (): string => (isPhoneApp() ? 'Save to phone' : 'Download');

/** How long the button says that the file arrived. */
const SAVED_MS = 5000;

/** "Open" for a stored file the app has saved to the phone; nothing before that, off the Android app, or with an older app. */
export function OpenSaved(props: { fileId?: string; class?: string }) {
  const id = props.fileId;
  if (!id || !openable.value.has(id)) return null;
  const open = () => { openSaved(id).catch((error: unknown) => toastError(error, "Couldn't open the file")); };
  return <button type="button" class={props.class} onClick={open}>Open</button>;
}

/** `size`: the file's bytes when the caller knows them – a file this page can never save has no button (the line beside it says why). */
export function SaveButton(props: { fileId?: string; file?: FileRef | null; name?: string; size?: number; class?: string }) {
  const [saving, setSaving] = useState<number | null>(null); // the share that arrived, null: not saving
  const [saved, setSaved] = useState(false);
  const listening = useRef<() => void>(() => undefined);
  useEffect(() => () => listening.current(), []);
  useEffect(() => {
    if (!saved) return undefined;
    const timer = setTimeout(() => setSaved(false), SAVED_MS);
    return () => clearTimeout(timer);
  }, [saved]);
  const id = props.file?.id ?? props.fileId;
  const size = props.file?.size ?? props.size;
  const save = () => {
    if (!id) return;
    listening.current();
    setSaved(false);
    setSaving(0);
    void Promise.resolve(props.file ?? rpc.call('files.get', { id }))
      .then((file) => {
        const named = props.name ? { ...file, name: props.name } : file;
        listening.current = onSaved(named.name, () => setSaved(true));
        return saveFile(named, undefined, setSaving);
      })
      .catch((error: unknown) => { listening.current(); toastError(error, "Couldn't save the file"); })
      .finally(() => setSaving(null));
  };
  const label = saving === null ? (saved ? (isAndroidApp() ? 'Saved to Downloads' : 'Saved') : saveLabel()) : saving ? `Saving… ${Math.round(saving * 100)} %` : 'Saving…';
  if (size !== undefined && cantSave(size)) return null;
  const look = `button secondary ${props.class ?? ''}`;
  return (
    <>
      <button type="button" class={look} disabled={!id || saving !== null} onClick={save}>{label}</button>
      <OpenSaved fileId={id} class={look} />
    </>
  );
}
