// C38: recording on the meeting screen: the Record button (on any device of the person's in the meeting – a PC's window or,
// since 20.12.2026, the phone; where the page can record WebM/Opus – while nobody else records), the
// sheet it opens – who will see it, what the summary should hold –, and the sign everyone in or before the meeting reads. The
// status line carries the sign while another page is open. Guests have theirs on their own page (guest-page.ts).
// Owns: that markup. Never: audio (recorder.ts), who may record (runtime/calls/recording.ts).

import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { recordingNotice, type LiveCall } from '../../shared/model/call.ts';
import { SheetFrame } from '../calls/CallSheet.tsx';
import { inCallHere } from '../chat/call/CallHeader.tsx';
import { liveCalls } from '../chat/call/call-notices.ts';
import { navigate, route } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { conversationMap } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';
import { NOTICE_PRIORITY, type Notice } from '../shell/notices.ts';
import { Control } from './MeetingControls.tsx';
import { meetingName } from './open-meeting.ts';
import { canRecord, ownRecording, startingIn, startRecording, stopRecording } from './recorder.ts';

const callOf = (conversationId: string): LiveCall | undefined => liveCalls.value.find((call) => call.conversationId === conversationId && call.state === 'running');
/** Own also while this window's start is on its way (recorder.ts startingIn): the sign's push comes before the answer. */
const line = (call: LiveCall): string => {
  const recording = call.recording!;
  return ownRecording.value?.id === recording.id || startingIn.value === call.callId ? 'You are recording this meeting' : recordingNotice(recording.name);
};

/** Which meeting's sheet is open. */
const asking = signal<string | undefined>(undefined);

export function RecordingSign(props: { conversationId: string }) {
  const call = callOf(props.conversationId);
  return call?.recording ? <p class="meeting-notice recording" role="status">{line(call)}</p> : null;
}

export function RecordControl(props: { conversationId: string }) {
  const { conversationId } = props;
  const [busy, setBusy] = useState(false);
  const call = callOf(conversationId);
  if (!can('calls.recordStart') || !canRecord() || !call) return null; // owner 20.12.2026: on the phone too – the recording is made on the PC either way
  if (ownRecording.value?.conversationId === conversationId) {
    const stop = () => { setBusy(true); void stopRecording().catch((error: unknown) => toastError(error, 'Recording not stopped')).finally(() => setBusy(false)); };
    return <Control icon="stop-circle" label="Stop recording" word="Stop" on pressed disabled={busy} onClick={stop} />;
  }
  return call.recording ? null : <Control icon="record" label="Record this meeting" word="Record" disabled={busy} onClick={() => { asking.value = conversationId; }} />;
}

export function RecordSheet(props: { conversationId: string }) {
  const { conversationId } = props;
  const open = asking.value === conversationId;
  const [wish, setWish] = useState('');
  const [busy, setBusy] = useState(false);
  const call = callOf(conversationId);
  const close = () => { asking.value = undefined; };
  // the meeting ended, or somebody else was faster
  const late = open && (!call || !!call.recording) && !busy;
  useEffect(() => { if (late) close(); }, [late]);
  useEffect(() => close, [conversationId]);
  const start = () => {
    if (!call || busy) return;
    setBusy(true);
    void startRecording(conversationId, call.callId, wish)
      .then(() => { setWish(''); close(); }, (error: unknown) => toastError(error, 'Recording not started'))
      .finally(() => setBusy(false));
  };
  return (
    <SheetFrame open={open} onClose={close} label="Record this meeting">
      <header class="call-sheet-head">
        <strong>Record this meeting</strong>
        <button type="button" class="icon-button small" aria-label="Close" onClick={close}><Icon name="x" size={16} /></button>
      </header>
      <form class="guest-sheet" onSubmit={(event) => { event.preventDefault(); start(); }}>
        <p class="call-sheet-note">Everyone in the meeting sees that you are recording, guests too. Afterwards the recording, a transcript with who said what and a summary come into this chat. A copy of the recording and the transcript also goes into the workspace's media folder on the PC, where every agent of the company can read it, even after the message is deleted.</p>
        <label class="record-wish">
          <span>What should the summary hold? (optional)</span>
          <textarea
            class="input" rows={3} maxLength={2000} value={wish} placeholder="For example: decisions, open questions, who does what by when"
            onInput={(event) => setWish(event.currentTarget.value)}
          />
        </label>
        <button type="submit" class="button primary" disabled={busy}>{busy ? 'Starting…' : 'Start recording'}</button>
      </form>
    </SheetFrame>
  );
}

/** "Ann is recording Standup" in the status line of whoever is in that meeting with another page open. */
export function recordingNotices(): Notice[] {
  const at = route.value;
  return liveCalls.value.filter((call) => call.state === 'running' && call.recording && inCallHere(call.conversationId)
    && !(at.view === 'meeting' && at.chat === call.conversationId && !at.messages)).map((call) => {
    const chat = conversationMap.value.get(call.conversationId);
    return {
      id: `recording:${call.callId}`, tone: 'info' as const, priority: NOTICE_PRIORITY.voice, text: `${line(call)}${chat ? ` · ${meetingName(chat)}` : ''}`,
      actions: [{ label: 'Open', run: () => navigate({ view: 'meeting', chat: call.conversationId }) }],
    };
  });
}
