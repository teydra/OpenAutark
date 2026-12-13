// Two portrait actions; older avatars remain readable until the user replaces them.
// Owns: Agent portrait actions and upload preparation. Never: saves the editor draft.

import { useState } from 'preact/hooks';
import type { Avatar as AvatarModel } from '../../shared/model/org.ts';
import { avatarInitials } from '../../shared/text/avatar-looks.ts';
import { Avatar, Button } from '../lib/ui.tsx';
import { agents } from '../lib/store.ts';
import { pickFiles } from '../lib/field/pick-files.ts';
import { uploadFile } from '../lib/files.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { rpc } from '../lib/rpc.ts';
import { previewLook, shownColor } from './editor-model.ts';

import { profileWords } from './profile-words.ts';

const AVATAR_PX = 256;
/** A square, at most 256 px PNG of the picked image (refuses what the browser cannot read). */
async function squareImage(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.');
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('This image cannot be read here. Choose a PNG, JPEG, GIF or WebP image.'); }
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const size = Math.max(1, Math.min(AVATAR_PX, side));
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This image cannot be read here.');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('This image cannot be read here.');
    return blob;
  } finally {
    bitmap.close();
  }
}

export interface AvatarPickerProps {
  agentId: string;
  /** The name as typed in the editor (initials follow it). */
  name: string;
  value: AvatarModel;
  onChange: (avatar: AvatarModel) => void;
}

export function AvatarPicker(props: AvatarPickerProps) {
  const { agentId, name, value, onChange } = props;
  const words = profileWords();
  const [uploading, setUploading] = useState(false);
  const [asking, setAsking] = useState(false);
  const look = previewLook(agents.value, agentId, name, value);
  const color = shownColor(agentId, value, look);
  const letters = avatarInitials(name.trim() || '?');

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const ref = await uploadFile(await squareImage(file), 'avatar.png');
      onChange({ kind: 'image', value: ref.fileId });
    } catch (error) {
      toastError(error, 'Could not use this image');
    } finally {
      setUploading(false);
    }
  };
  const askForPortrait = async () => {
    if (asking) return;
    setAsking(true);
    try {
      await rpc.call('agents.newPortrait', { id: agentId });
      pushToast({ title: `${name || 'The agent'} is making a new portrait`, tone: 'info' });
    } catch (error) {
      toastError(error, 'Could not ask for a portrait');
    } finally {
      setAsking(false);
    }
  };
  const choose = () => { void pickFiles({ accept: 'image/*' }).then(([file]) => upload(file)); };

  const preview: AvatarModel = value.kind === 'initials' ? { kind: 'initials', value: look?.text ?? letters, color } : value;
  return (
    <div class="avatar-picker avatar-picker-head">
      <Avatar name={name || '?'} avatar={preview} size={56} class="avatar-picker-preview" title="Avatar preview" agent />
      <div class="profile-picture-actions">
        <Button variant="secondary" icon="sparkle" busy={asking} onClick={() => { void askForPortrait(); }}>{words.portrait}</Button>
        <Button variant="secondary" busy={uploading} onClick={choose}>{words.upload}</Button>
      </div>
    </div>
  );
}
