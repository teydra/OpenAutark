// Calls v3 point 4 (08.12.2026): while this device shows its screen or camera, the in-call screen says so in a red strip –
// with who sees it now, or who looked last and when, and Stop, above the live preview (chat/call/CallShare.tsx, with its
// cut-out). Read from this page's own share (chat/call/call-view.ts), so it is there exactly as long as something can be
// seen.
// Owns: the strip. Never: starts a share (AudioPicker.tsx) or answers a look (chat/call/share-link.ts).

import type { CallShareKind } from '../../shared/model/call-share.ts';
import { CallCameraPicture } from './CallCameraPicture.tsx';
import { CallShare } from '../chat/call/CallShare.tsx';
import { callShare, callShares, stopShare } from '../chat/call/call-view.ts';
import { peopleWatching } from '../chat/call/people-call.ts';
import { lastLook, shareSeenBy } from '../chat/call/share-link.ts';
import { Icon } from '../lib/ui.tsx';
import { shareStrip } from './in-call-model.ts';

function said(conversationId: string, kind: CallShareKind) {
  const look = lastLook.value;
  const peers = peopleWatching.value.get(conversationId) ?? [];
  const both = callShares.value.length > 1;
  const direct = shareSeenBy.value[kind] ?? [];
  const words = shareStrip(kind, look?.kinds.includes(kind) ? look : null, both ? direct : [...new Set([...direct, ...peers])]);
  // The other PC reports names, not which source was seen. Say that once, above the meeting.
  if (both && kind === 'camera' && peers.length) {
    words.looked = [words.looked, `Your video is visible to ${peers.join(' and ')}`].filter(Boolean).join(' · ');
  }
  return words;
}

/** A meeting shows the own camera as a tile like anybody's, without the strip: who sees or saw it is said in a line. */
export function CameraWatch(props: { conversationId: string }) {
  const share = callShares.value.find((one) => one.kind === 'camera');
  if (share?.conversationId !== props.conversationId) return null;
  const { looked } = said(props.conversationId, share.kind);
  return looked ? <p class="meeting-notice watching" role="status">{looked}</p> : null;
}

export function ShareStrip(props: { conversationId: string }) {
  const share = callShare.value;
  if (share?.conversationId !== props.conversationId) return null;
  const words = said(props.conversationId, share.kind);
  return (
    <div class="in-call-share">
      <div class="call-share-strip" role="status">
        <Icon name={share.kind === 'screen' ? 'monitor' : 'camera'} size={16} />
        <span>{words.what}{words.looked && <small>{words.looked}</small>}</span>
        {share.kind === 'camera' && <CallCameraPicture stream={share.stream} says="This is how you are seen." />}
        <button type="button" class="button small call-share-stop" onClick={() => stopShare(props.conversationId, share.kind)}>Stop</button>
      </div>
      <CallShare conversationId={props.conversationId} />
    </div>
  );
}
