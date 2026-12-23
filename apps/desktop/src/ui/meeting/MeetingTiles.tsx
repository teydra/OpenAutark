// 3.1.184: the tiles of a meeting's stage in the app – its faces and icons on the shared markup (stage.ts), and this
// device's own shared screen or what an agent shows, both with Stop.
// Owns: those. Never: who is here or which layout (meeting-model.ts), the pictures themselves (MeetingView.tsx).

import { HUMAN_ID } from '../../shared/ids.ts';
import { StopPicture } from '../calls/AgentPicture.tsx';
import { Face } from '../calls/Roster.tsx';
import { ShareStrip } from '../calls/ShareStrip.tsx';
import { agentPictures } from '../chat/call/agent-pictures.ts';
import { callShare } from '../chat/call/call-view.ts';
import { Avatar, AgentAvatar } from '../lib/avatar.tsx';
import type { IconName } from '../lib/icons.tsx';
import { Icon } from '../lib/ui.tsx';
import { BigScreen, type Look, type StageTile } from './stage.ts';

function TileFace({ tile, size }: { tile: StageTile; size: number }) {
  return tile.kind === 'agent' ? <Face agentId={tile.id} name={tile.name} size={size} />
    : tile.self ? <AgentAvatar agentId={HUMAN_ID} size={size} />
      : <Avatar name={tile.name} seed={tile.id} size={size} />;
}

export const look: Look<IconName> = { icon: Icon, face: TileFace };

/**
 * The shared screen on the stage. The one this device shares is not shown back large: the picture would show this screen
 * showing itself without end – a small preview with Stop instead (calls/ShareStrip.tsx). The person's own other device
 * (their phone, seen on their PC) is a screen like anybody's: large and whole.
 */
export function ScreenTile(props: { tile: StageTile; conversationId: string }) {
  const { tile } = props;
  const picture = agentPictures.value.find((one) => one.stream === tile.stream);
  if (picture) return <div class="meeting-agent-screen"><BigScreen tile={tile} /><StopPicture picture={picture} /></div>;
  if (!tile.stream || tile.stream !== callShare.value?.stream) return <BigScreen tile={tile} />;
  return (
    <div class="meeting-own-screen" data-tile={tile.key}>
      <p>You are showing your screen</p>
      <ShareStrip conversationId={props.conversationId} />
    </div>
  );
}
