// The button that opens a meeting's own outside link (Google Meet, Teams, Zoom …) in the browser or that service's app:
// on the meeting's card with the service's name alone, on its screen before joining. A service without a known name shows its host.
// Owns: this button. Never: keeps the link (MeetingSettings.tsx, NewMeeting.tsx) or joins the outside meeting itself.

import type { ConversationSummary } from '../../shared/model/chat.ts';
import { meetingPlatform } from '../../shared/model/meeting-addresses.ts';
import { openExternal } from '../lib/platform.ts';
import { meetingName } from './open-meeting.ts';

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
