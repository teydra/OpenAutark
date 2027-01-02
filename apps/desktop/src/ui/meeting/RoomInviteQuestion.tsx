// Asked once per person, in the first company meeting that looks for people and agents who fit its topic and has a plan that can.
// The answer is a setting of theirs (Settings › Preferences), so no later meeting and no other device asks again.
// Owns: the question and its three answers. Never: listens (room-listening.ts) or answers for anyone else.

import { useState } from 'preact/hooks';
import type { Preferences } from '../../shared/model/system.ts';
import { can } from '../lib/session.ts';
import { settings, updatePreferences } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { invitesFrom, onlyThisCall } from './room-listening.ts';
import { roomTopic, useRoomTopics } from './room-topics.ts';

export function RoomInviteQuestion({ conversationId, callId }: { conversationId: string; callId: string }) {
  const [saving, setSaving] = useState(false);
  const topic = roomTopic(useRoomTopics(), conversationId, callId);
  // An older PC does not know this setting: there it is undefined, and nothing could keep the answer.
  if (settings.value?.preferences.meetingInvites !== 'ask' || invitesFrom(callId)
    || !can('settings.update') || !can('calls.roomSpeech') || !topic?.canMatch) return null;
  const answer = async (meetingInvites: NonNullable<Preferences['meetingInvites']>, here = false) => {
    setSaving(true);
    if (here) onlyThisCall.value = callId;
    try { await updatePreferences({ meetingInvites }); } catch (error) { toastError(error, 'Answer not saved'); } finally { setSaving(false); }
  };
  return (
    <div class="room-ask" role="group" aria-labelledby="room-ask-title">
      <p>
        <strong id="room-ask-title">Invite people and agents who fit the topic?</strong>
        <span>For this, your AI provider hears what you say in company meetings. You can change it later in Settings.</span>
      </p>
      <div>
        <button type="button" class="yes" disabled={saving} onClick={() => void answer('always')}>Yes, always</button>
        <button type="button" disabled={saving} onClick={() => void answer('never', true)}>Only this meeting</button>
        <button type="button" disabled={saving} onClick={() => void answer('never')}>No</button>
      </div>
    </div>
  );
}
