// Calls v3 point 4 (08.12.2026): while this device shows its screen or camera, the in-call screen says so in a red strip –
// with who sees it now, or who looked last and when, and Stop, above the live preview (chat/call/CallShare.tsx, with its
// cut-out). Read from this page's own share (chat/call/call-view.ts), so it is there exactly as long as something can be
// seen.
// Owns: the strip. Never: starts a share (AudioPicker.tsx) or answers a look (chat/call/share-link.ts).

import { CallShare } from '../chat/call/CallShare.tsx';
import { callShare, stopShare } from '../chat/call/call-view.ts';
import { peopleWatching } from '../chat/call/people-call.ts';
import { lastLook, shareSeenBy } from '../chat/call/share-link.ts';
import { Icon } from '../lib/ui.tsx';
import { shareStrip } from './in-call-model.ts';

export function ShareStrip(props: { conversationId: string }) {
  const share = callShare.value;
  if (share?.conversationId !== props.conversationId) return null;
  const words = shareStrip(share.kind, lastLook.value, [...new Set([...shareSeenBy.value, ...(peopleWatching.value.get(props.conversationId) ?? [])])]);
  return (
    <div class="in-call-share">
      <div class="call-share-strip" role="status">
        <Icon name={share.kind === 'screen' ? 'monitor' : 'camera'} size={16} />
        <span>{words.what}{words.looked && <small>{words.looked}</small>}</span>
        <button type="button" class="button small call-share-stop" onClick={() => stopShare(props.conversationId)}>Stop</button>
      </div>
      <CallShare conversationId={props.conversationId} />
    </div>
  );
}
