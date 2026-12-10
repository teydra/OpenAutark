// 3.1.184: a meeting's buttons – Mute · Camera · Share · (the Android app's sound button) · Chat · Leave, each with its word under it.
// Owns: the buttons' markup and what each one calls. Never: the call's state (call-live-store.ts, chat/call/call-view.ts).

import type { VNode } from 'preact';
import { AudioPicker } from '../calls/AudioPicker.tsx';
import { audioControlLabel, nextRoute, phoneRoutes, routeToggleHint, setPhoneRoute } from '../calls/phone-route.ts';
import { callShare, canShare, stopShare, toggleShare } from '../chat/call/call-view.ts';
import { setCallMuted } from '../chat/call/mute.ts';
import type { IconName } from '../lib/icons.tsx';
import { Icon } from '../lib/ui.tsx';

export function Control(props: { icon: IconName; label: string; on?: boolean; pressed?: boolean; tone?: 'off' | 'leave'; dot?: boolean; word?: string; onClick(): void }): VNode {
  return (
    <span class="meeting-control">
      <button
        type="button" class={`meeting-button${props.on ? ' on' : ''}${props.tone ? ` ${props.tone}` : ''}`}
        aria-label={props.label} title={props.label} aria-pressed={props.pressed} onClick={props.onClick}
      >
        <Icon name={props.icon} size={20} />
        {props.tone === 'leave' && <span class="meeting-leave-word">Leave</span>}
        {props.dot && <span class="meeting-dot" aria-hidden="true" />}
      </button>
      {props.tone !== 'leave' && <small aria-hidden="true">{props.word ?? props.label}</small>}
    </span>
  );
}

export function Controls(props: { conversationId: string; phone: boolean; muted: boolean; chatOpen: boolean; unread: number; onChat(): void; onLeave(): void }) {
  const { conversationId, muted } = props;
  const share = callShare.value?.conversationId === conversationId ? callShare.value.kind : undefined;
  const routes = phoneRoutes.value;
  const next = nextRoute(routes); // the Android app: one tap to the phone's next sound route
  return (
    <div class="meeting-controls" role="toolbar" aria-label="Meeting controls">
      <span class="meeting-mute">
        <Control icon={muted ? 'microphone-slash' : 'microphone'} label={muted ? 'Unmute' : 'Mute'} on={muted} tone={muted ? 'off' : undefined} onClick={() => setCallMuted(!muted)} />
        <AudioPicker compact />
      </span>
      {!props.phone && canShare('camera') && ( // v2: a phone shows no camera tiles, so it has no camera button
        <Control
          icon={share === 'camera' ? 'video-camera' : 'video-camera-slash'} label={share === 'camera' ? 'Turn camera off' : 'Turn camera on'} word="Camera" on={share === 'camera'}
          onClick={() => { if (share === 'camera') stopShare(conversationId); else void toggleShare(conversationId, 'camera'); }}
        />
      )}
      {canShare('screen') && (
        <Control
          icon="monitor-arrow-up" label={share === 'screen' ? 'Stop sharing' : 'Share screen'} word="Share" on={share === 'screen'}
          onClick={() => { if (share === 'screen') stopShare(conversationId); else void toggleShare(conversationId, 'screen'); }}
        />
      )}
      {next && <Control icon={routes?.current === 'speaker' ? 'speaker-high' : 'phone'} label={routeToggleHint(routes)} word={audioControlLabel(routes)} on={routes?.current === 'speaker'} onClick={() => setPhoneRoute(next)} />}
      <Control icon="chat-circle" label="Chat" on={props.chatOpen} pressed={props.chatOpen} dot={props.unread > 0 && !props.chatOpen} onClick={props.onChat} />
      <Control icon="phone-disconnect" label="Leave" tone="leave" onClick={props.onLeave} />
    </div>
  );
}
