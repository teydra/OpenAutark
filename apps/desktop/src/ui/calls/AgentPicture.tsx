// What an agent shows, on the in-call screen (22.12.2026): the picture, what it is, and Stop – for everyone in the call. The
// same on a PC and a phone; in a meeting the picture is on the stage or in the agent's tile (meeting/MeetingTiles.tsx).
// Owns: that block and the Stop button. Never: receives the picture (chat/call/agent-pictures.ts).

import { agentPictures, stopPicture, type AgentPicture } from '../chat/call/agent-pictures.ts';
import { toastError } from '../lib/toasts.ts';
import { showsLine } from '../meeting/meeting-model.ts';
import { Video } from '../meeting/stage.ts';

export const endPicture = (picture: AgentPicture): void => { void stopPicture(picture).catch((error: unknown) => toastError(error, 'Not stopped')); };

export function StopPicture({ picture }: { picture: AgentPicture }) {
  return <button type="button" class="button small stop-picture" aria-label={`Stop what ${picture.name} shows`} onClick={() => endPicture(picture)}>Stop</button>;
}

export function AgentPictures(props: { conversationId: string }) {
  return (
    <>
      {agentPictures.value.filter((picture) => picture.conversationId === props.conversationId).map((picture) => (
        <figure class="in-call-picture" key={picture.peerId} data-picture={picture.agentId}>
          <Video stream={picture.stream} />
          <figcaption><span>{showsLine(picture.name, picture.shown)}</span><StopPicture picture={picture} /></figcaption>
        </figure>
      ))}
    </>
  );
}
