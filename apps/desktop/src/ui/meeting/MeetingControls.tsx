// The meeting toolbar: frequent actions in reach, the rest under More.
// Owns: the buttons' markup and what each one calls. Never: the call's state (call-live-store.ts, chat/call/call-view.ts).

import type { VNode } from 'preact';
import { AudioPicker } from '../calls/AudioPicker.tsx';
import { CallCameraPicture } from '../calls/CallCameraPicture.tsx';
import { audioControlLabel, nextRoute, phoneRoutes, routeToggleHint, setPhoneRoute } from '../calls/phone-route.ts';
import { callShares, canShare, flipCamera, openCamera, shareReady, toggleShare } from '../chat/call/call-view.ts';
import { answerCall } from '../chat/call/CallHeader.tsx';
import { setCallMuted } from '../chat/call/mute.ts';
import { quietCall } from '../chat/call/quiet-state.ts';
import type { IconName } from '../lib/icons.tsx';
import { look } from './MeetingTiles.tsx';
import { More, RoundButton, type ButtonProps } from './stage.ts';

export function Control(props: ButtonProps<IconName>): VNode {
  return <RoundButton {...props} look={look} />;
}

export function Controls(props: { conversationId: string; phone: boolean; record?: VNode | false; actions: ButtonProps<IconName>[]; muted: boolean; chatOpen: boolean; unread: number; onChat(): void; onLeave(): void }) {
  const { conversationId, muted } = props;
  const shares = callShares.value.filter((one) => one.conversationId === conversationId);
  const camera = shares.some((one) => one.kind === 'camera'), screen = shares.some((one) => one.kind === 'screen');
  const ready = shareReady(conversationId);
  const waitCamera = !ready && !camera, waitScreen = !ready && !screen;
  const routes = phoneRoutes.value;
  const next = nextRoute(routes); // the Android app: one tap to the phone's next sound route
  const quiet = quietCall(conversationId);
  const share = canShare('screen') && (
    <Control
      icon="monitor-arrow-up" disabled={waitScreen} label={waitScreen ? 'Screen sharing waiting for connection' : screen ? 'Stop sharing' : 'Share screen'}
      word="Share" on={screen}
      onClick={() => void toggleShare(conversationId, 'screen')}
    />
  );
  return (
    <div class="meeting-controls" role="toolbar" aria-label="Meeting controls">
      {quiet ? (
        <Control icon="microphone-slash" label="Talk and listen on this device" word="Sound here" on tone="off" onClick={() => void answerCall(conversationId, quiet, true)} />
      ) : <span class="meeting-mute">
        <Control icon={muted ? 'microphone-slash' : 'microphone'} label={muted ? 'Unmute' : 'Mute'} on={muted} tone={muted ? 'off' : undefined} onClick={() => setCallMuted(!muted)} />
        <AudioPicker compact />
      </span>}
      {canShare('camera') && (
        <span class="meeting-mute">
          <Control
            icon={camera ? 'video-camera' : 'video-camera-slash'}
            disabled={waitCamera} label={waitCamera ? 'Camera waiting for connection' : camera ? 'Turn camera off' : 'Turn camera on'}
            word="Camera" on={camera}
            onClick={() => void toggleShare(conversationId, 'camera')}
          />
          <CallCameraPicture caret stream={shares.find((one) => one.kind === 'camera')?.stream} open={openCamera} says="This is how the others see you." />
        </span>
      )}
      {!props.phone && share}
      <Control icon="chat-circle" label="Chat" on={props.chatOpen} pressed={props.chatOpen} dot={props.unread > 0 && !props.chatOpen} onClick={props.onChat} />
      <More look={look}>
        {props.phone && camera && <Control icon="camera-rotate" disabled={!ready} label="Switch between front and back camera" word="Flip" onClick={() => void flipCamera(conversationId)} />}
        {next && <Control icon={routes?.current === 'speaker' ? 'speaker-high' : 'phone'} label={routeToggleHint(routes)} word={audioControlLabel(routes)} on={routes?.current === 'speaker'} onClick={() => setPhoneRoute(next)} />}
        {props.phone && share}
        {props.record}
        {props.actions.map(action => <Control key={action.icon} {...action} />)}
      </More>
      <Control icon="phone-disconnect" label="Leave" tone="leave" onClick={props.onLeave} />
    </div>
  );
}
