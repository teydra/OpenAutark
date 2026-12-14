// An agent's portrait on its page: a click on the picture uploads another one, "New portrait" asks the agent to make one.
// Owns: these two actions and the upload's preparation. Never: draws an avatar of its own (lib/ui AgentAvatar).

import type { Agent } from '../../shared/model/org.ts';
import { AgentAvatar } from '../lib/ui.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { uploadFile } from '../lib/files.ts';
import { rpc } from '../lib/rpc.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { allAgents, upsertById } from '../lib/store.ts';

const SIDE = 256;

/** A square PNG of the picked image, at most 256 px (refuses what the browser cannot read). */
async function square(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const cut = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.min(SIDE, cut);
    canvas.getContext('2d')?.drawImage(bitmap, (bitmap.width - cut) / 2, (bitmap.height - cut) / 2, cut, cut, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('This image cannot be read here.');
    return blob;
  } finally {
    bitmap.close();
  }
}

export function Portrait({ agent }: { agent: Agent }) {
  const upload = async () => {
    const [file] = await pickFiles({ accept: 'image/*' });
    if (!file) return;
    try {
      const { fileId } = await uploadFile(await square(file), 'avatar.png');
      upsertById(allAgents, await rpc.call('agents.update', { id: agent.id, patch: { avatar: { kind: 'image', value: fileId } } }));
    } catch (error) {
      toastError(error, 'Could not use this image');
    }
  };
  const make = async () => {
    try {
      await rpc.call('agents.newPortrait', { id: agent.id });
      pushToast({ title: `${agent.name} is making a new portrait`, tone: 'info' });
    } catch (error) {
      toastError(error, 'Could not ask for a portrait');
    }
  };
  return (
    <>
      <button type="button" class="profile-portrait" title="Upload image" aria-label="Upload image" onClick={() => { void upload(); }}>
        <AgentAvatar agentId={agent.id} size={80} />
      </button>
      <button type="button" class="text-button profile-new-portrait" onClick={() => { void make(); }}>New portrait</button>
    </>
  );
}
