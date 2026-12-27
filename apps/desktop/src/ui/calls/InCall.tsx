// Calls rebuilt (DESIGN 07.12.2026 §2.4, owner: "rebuild these screens so they are open at every stage but clean, intuitive –
// also for the AI itself"): the in-call screen, drawn only from the call's one live state (call-live-store.ts). On a phone
// it fills the screen over the stack (▾ or Back shrinks it to the pill, CallPill.tsx); on a PC it is a panel docked at the
// right of the call's chat (chat/call/CallCard.tsx mounts it there when the window is wide enough). Top to bottom: the
// chat's name and the clock, the voice switch (EngineLine.tsx VoiceSwitch: the voices with why one cannot run, then engine,
// model, cost, plan state) and a small + Add, the AI voice notice; who is in (big faces, a ring on who speaks, what each
// does now), who listens, who knocks; the caption's last three lines (the person's partial words greyed; a voice line the person cut short shows the unheard
// rest greyed); while this device shows its screen or camera, a red strip with Stop and the preview (ShareStrip.tsx, started
// from the Audio menu); and 1.4.7679 (owner 07.12.2026, calm like Dot) only three controls – Mute, Audio, End. The Android app's
// fourth, the sound button (09.12.2026), went again on 20.12.2026 (6S3, owner #25 "the speaker button is still there"): a call
// there starts on the loudspeaker without a headset (CallAudioRoute.begin), and the route stays in the Audio menu, its word the route now.
// 23.12.2026 (2.1.195, owner: "not that you have to go to the extra menu [...] like in a meeting, direct button") it is back: Speaker,
// lit while the loudspeaker is on, one tap on and off. Only the Android app has it; every route stays in the Audio menu.
// 11.12.2026 (Sara's #509 desktop proof): under the title it says "Listening" or "Speaking" once this device's voice is up
// (the floating card, which said so, draws nothing while a call's live state is known).
// Owns: the screen's markup and its clock. Never: starts or ends audio (the chat header's start and end), changes state
// itself (call-live-store.ts actions).

import { useEffect, useState } from 'preact/hooks';
import { AI_VOICE_NOTICE } from '../../shared/model/call.ts';
import type { CallLiveState } from '../../shared/model/call-live.ts';
import { chatTitle } from '../lib/chat-naming.ts';
import { voiceSessions } from '../lib/shell-state.ts';
import { messagesFor } from '../lib/chat-lines.ts';
import { can } from '../lib/session.ts';
import { conversationMap, settings, updateSettings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';
import { callMuted, setCallMuted } from '../chat/call/mute.ts';
import { CANNOT_SPEAK, cannotSpeak } from '../chat/composer/device-speech.ts';
import { statusLine } from '../chat/call/call-card-model.ts';
import { callPhaseOf } from '../chat/call/call-phase.ts';
import { callLinkLost } from '../chat/call/call-link.ts';
import { playMeter } from '../chat/call/levels.ts';
import { legConnecting, liveMiss } from '../chat/call/realtime-call.ts';
import { AddSheet } from './AddSheet.tsx';
import { AudioPicker } from './AudioPicker.tsx';
import { CallVolume } from './CallVolume.tsx';
import { VoiceSwitch } from './EngineLine.tsx';
import { captionView, knockingAgents, paidOffNote, titleLine, UNHEARD } from './in-call-model.ts';
import { KnockChip } from './KnockChip.tsx';
import { askPhoneRoutes, audioControlLabel, phoneRoutes, setPhoneRoute, speakerButton } from './phone-route.ts';
import { Roster } from './Roster.tsx';
import { AgentPictures } from './AgentPicture.tsx';
import { ShareStrip } from './ShareStrip.tsx';
import { FloorQueue } from './FloorQueue.tsx';

/** The clock of a running screen, once a second. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function InCall(props: { state: CallLiveState; layout: 'phone' | 'panel'; onHangUp(): void; onMinimize?: () => void }) {
  const { state } = props;
  const now = useNow();
  const [adding, setAdding] = useState(false);
  const chat = conversationMap.value.get(state.conversationId);
  const title = chat ? chatTitle(chat) : 'Call';
  const knocking = knockingAgents(state);
  const caption = captionView(state.caption);
  const muted = callMuted.value;
  const conversation = voiceSessions.value.some((session) => session.conversationId === state.conversationId); // the chat's plain voice conversation runs here
  const connecting = legConnecting(state.conversationId) || (!state.voice && !conversation); // nobody hears the person yet: the title says so, not a clock
  // the word under the title once this device's voice is up: Listening / Speaking, or that the microphone gives no sound (call-card-model.ts has the words); with the link down
  // it is none (the card says "Connection lost"). Speaking follows the screen's 1 s clock above – the word may lag the voice by a second.
  const phase = callLinkLost.value ? 'lost' : connecting ? 'connecting' : callPhaseOf(state.conversationId, playMeter.playing(performance.now()));
  const unheard = voiceSessions.value.some((session) => session.conversationId === state.conversationId && session.unheard);
  const word = (phase === 'listening' && !unheard) || phase === 'speaking' || phase === 'deaf' ? statusLine(phase, undefined, now) : undefined;
  // 3.1.100: the live voice the person switched on did not start here – the one line why, under the voice (calls.voiceMiss)
  const miss = liveMiss.value?.conversationId === state.conversationId && state.voice?.transport !== 'webrtc' ? liveMiss.value.line : undefined;
  // 3.4.69: no model can answer because paid use is off – the card's note (runtime/calls/no-lane.ts) with the Allow of the AI notice, until paid use is on
  const paid = paidOffNote(messagesFor(state.conversationId).value, state.callId, settings.value?.routing.allowPaidFallback === true);
  // the Android app: where the call sounds, for the Audio control's word – asked again once the voice is up, as the phone may
  // have moved the call to its loudspeaker then (CallAudioRoute.begin)
  useEffect(() => { askPhoneRoutes(); }, [connecting]);
  const routes = phoneRoutes.value;
  const speaker = speakerButton(routes);
  return (
    <section class={`in-call ${props.layout}${state.voice?.mode === 'quiet' ? ' quiet' : ''}`} aria-label={`Call in ${title}`} data-call={state.callId}>
      <header class="in-call-head">
        {props.onMinimize && <button type="button" class="icon-button small" aria-label="Shrink the call" title="Shrink the call" onClick={props.onMinimize}><Icon name="caret-down" size={18} /></button>}
        <span class="in-call-title tabular">{titleLine(title, state.startedAt, now, connecting)}</span>
        <VoiceSwitch conversationId={state.conversationId} voice={state.voice} ranMs={now - state.startedAt} conversation={conversation} />
        <button type="button" class="icon-button small" aria-label="Add to the call" title="Add to the call" onClick={() => setAdding(!adding)}>
          <Icon name="plus" size={18} />
        </button>
      </header>
      {word && <p class="in-call-notice in-call-phase" role="status">{word}</p>}
      {miss && <p class="in-call-notice in-call-miss" role="status">{miss}</p>}
      {unheard && <p class="in-call-notice in-call-unheard" role="status">{UNHEARD}</p>}
      {paid && <p class="in-call-notice in-call-paid" role="status">{paid}{can('settings.update') && <> <button type="button" class="text-button" onClick={() => void updateSettings({ routing: { allowPaidFallback: true } }).catch((error: unknown) => toastError(error, 'Could not allow paid use'))}>Allow</button></>}</p>}
      {routes?.error && <p class="in-call-notice" role="status">Sound not switched: {routes.error}</p>}
      <p class="call-ai-voice in-call-notice">{AI_VOICE_NOTICE}{state.voice?.mode === 'quiet' ? ' · the voice listens quietly' : ''}</p>
      <ShareStrip conversationId={state.conversationId} />
      <AgentPictures conversationId={state.conversationId} />
      <div class="in-call-body">
        <Roster state={state} now={now} compact={props.layout === 'panel'} />
        {knocking.map((agent) => <KnockChip key={agent.agentId} callId={state.callId} agent={agent} />)}
      </div>
      <FloorQueue state={state} />
      <div class="in-call-caption" aria-live="polite">
        {cannotSpeak.value && conversation && <p class="in-call-notice">{CANNOT_SPEAK}</p>}
        {caption.map((line) => (
          <p key={line.key} class={`in-call-line${line.partial ? ' partial' : ''}`} data-side={line.side}>
            <strong>{line.name}:</strong> “{line.heard}{line.unheard && <span class="unheard">{line.unheard}</span>}”
          </p>
        ))}
      </div>
      <CallVolume conversationId={state.conversationId} />
      <div class="in-call-controls">
        <button type="button" class="call-control" aria-pressed={muted} aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'} onClick={() => setCallMuted(!muted)}>
          <Icon name="microphone" size={20} /><span>{muted ? 'Unmute' : 'Mute'}</span>
        </button>
        {speaker && (
          <button type="button" class="call-control sound" aria-pressed={speaker.on} aria-label="Speaker" title="Speaker" onClick={() => setPhoneRoute(speaker.to)}>
            <Icon name="speaker-high" size={20} /><span>Speaker</span>
          </button>
        )}
        <span class="call-control audio"><AudioPicker compact share={state.conversationId} icon={speaker ? 'gear-six' : undefined} /><span>{audioControlLabel(routes, !!speaker)}</span></span>
        <button type="button" class="call-control hang-up" aria-label="Hang up" title="Hang up" onClick={props.onHangUp}>
          <Icon name="phone-disconnect" size={20} /><span>End</span>
        </button>
      </div>
      <AddSheet state={state} open={adding} onClose={() => setAdding(false)} />
    </section>
  );
}
