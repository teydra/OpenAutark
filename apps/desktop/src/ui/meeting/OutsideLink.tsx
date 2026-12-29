// The button that opens a meeting's own outside link (Google Meet, Teams, Zoom …) in the browser or that service's app:
// on the meeting's card with the service's name alone, on its screen before joining. A service without a known name shows its host.
// Beside it in the meeting: "Finish joining" brings the call's own window in that service to the screen, "Try again" joins anew.
// Owns: these buttons. Never: keeps the link (MeetingSettings.tsx, NewMeeting.tsx) or joins the outside meeting itself.

import { useState } from 'preact/hooks';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { meetingPlatform } from '../../shared/model/meeting-addresses.ts';
import { openExternal } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { meetingName } from './open-meeting.ts';

export function OutsideJoin(props: { label: string; conversationId: string; callId: string }) {
  const [busy, setBusy] = useState(false);
  const go = () => {
    setBusy(true);
    void rpc.call('calls.outsideJoin', { conversationId: props.conversationId, callId: props.callId })
      .then(({ shown }) => { if (shown) pushToast({ title: 'The meeting window is open on the PC that holds this call' }); },
        (error: unknown) => toastError(error, 'Could not go on'))
      .finally(() => setBusy(false));
  };
  return <button type="button" class="meeting-outside" disabled={busy} onClick={go}>{props.label}</button>;
}

export function OutsideLink(props: { chat: ConversationSummary; short?: boolean }) {
  const link = props.chat.settings.outsideLink;
  if (!link) return null;
  const platform = meetingPlatform(link) ?? link.split(/[/?#]/)[2];
  return (
    <button type="button" class="meeting-outside" aria-label={`Open in ${platform}: ${meetingName(props.chat)}`} title={link} onClick={() => openExternal(link)}>
      {props.short ? platform : `Open in ${platform}`}
    </button>
  );
}
