// What an agent shows, on the in-call screen (22.12.2026): the picture, what it is, and Stop – for everyone in the call. A tap on
// the picture fills the window with it and back: a PC's screen in a phone's width cannot be read. The same on a PC and a phone; in
// a meeting the picture is on the stage or in the agent's tile (meeting/MeetingTiles.tsx). Large it lies over the call's AI-voice
// line, which shows for as long as the call does: so it says it itself.
// Owns: that block and the Stop button. Never: receives the picture (chat/call/agent-pictures.ts).

import { useState } from 'preact/hooks';
import { AI_VOICE_NOTICE } from '../../shared/model/call.ts';
import { agentPictures, stopPicture, type AgentPicture } from '../chat/call/agent-pictures.ts';
import { toastError } from '../lib/toasts.ts';
import { showsLine } from '../meeting/meeting-model.ts';
import { Video } from '../meeting/stage.ts';

export const endPicture = (picture: AgentPicture): void => { void stopPicture(picture).catch((error: unknown) => toastError(error, 'Not stopped')); };

export function StopPicture({ picture }: { picture: AgentPicture }) {
  return <button type="button" class="button small stop-picture" aria-label={`Stop what ${picture.name} shows`} onClick={() => endPicture(picture)}>Stop</button>;
}

function ShownPicture({ picture }: { picture: AgentPicture }) {
  const [large, setLarge] = useState(false);
  return (
    <figure class={`in-call-picture${large ? ' large' : ''}`} data-picture={picture.agentId}>
      <button type="button" class="picture-size" aria-label={large ? 'Show it small' : 'Show it large'} aria-pressed={large} onClick={() => setLarge(!large)}><Video stream={picture.stream} /></button>
      <figcaption><span>{showsLine(picture.name, picture.shown)}{large && <small>{AI_VOICE_NOTICE}</small>}</span><StopPicture picture={picture} /></figcaption>
    </figure>
  );
}

export function AgentPictures(props: { conversationId: string }) {
  return <>{agentPictures.value.filter((picture) => picture.conversationId === props.conversationId).map((picture) => <ShownPicture key={picture.peerId} picture={picture} />)}</>;
}
