// The call card: a compact dark overlay of fixed size at one spot of the chat column while this device talks in the chat
// (call.css); it never pushes or resizes anything and covers only the messages under it. CallHeader.tsx mounts it into
// the chat column of its chat view (a portal).
// Content: the agent's face with the speaking ring (live levels of levels.ts written on the DOM – no re-render), the name,
// status + clock ("Listening · 1:23", call-card-model.ts), the newest line as the caption, Mute (mute.ts) and the red Hang up.
// With several people the status names who is in; the foot says "AI voice (machine-generated)"; with no voice for a line
// (device-speech.ts cannotSpeak) the status says so once. Link down (call-link.ts): "Connection lost", no clock, the ring rests.
// When the call's live state is known the global call bar shows it (calls/CallPill.tsx) and this card draws nothing.
// Owns: the card's markup, its clock and its level loop. Never: starts or ends audio itself, or decides a call's state.

import { createPortal } from 'preact/compat';
import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { AI_VOICE_NOTICE, callDeviceNames, callDevices } from '../../../shared/model/call.ts';
import type { ConversationSummary } from '../../../shared/model/chat.ts';
import { ChatFace, chatTitle } from '../../lib/chat-face.tsx';
import { voiceSessions } from '../../lib/shell-state.ts';
import { knownAgentMap, messagesFor } from '../../lib/store.ts';
import { AgentAvatar, Icon } from '../../lib/ui.tsx';
import { callSince, captionOf, runningCall, statusLine } from './call-card-model.ts';
import { callPhaseOf } from './call-phase.ts';
import { micMeter, playMeter, ringScale, speakerOf } from './levels.ts';
import { callMuted, setCallMuted } from './mute.ts';
import { realtimeChat } from './realtime-call.ts';
import { callLinkLost } from './call-link.ts';
import { useNow } from '../../calls/InCall.tsx';
import { CANNOT_SPEAK, cannotSpeak } from '../composer/device-speech.ts';

const LEVEL_MS = 90;
const FACE = 36;

/** The chat column of the chat view `anchor` sits in (the card's place), else null. */
function chatColumnOf(anchor: Element | null): HTMLElement | null {
  return anchor?.closest('.chat-view')?.querySelector<HTMLElement>(':scope > .chat-body > .chat-column') ?? null;
}

/** Realtime voice: the ring follows the live levels, the side heard colours it; `playing` flips only when it changes. */
function useLevels(card: RefObject<HTMLElement>, on: boolean, onPlaying: (playing: boolean) => void): void {
  useEffect(() => {
    if (!on) return;
    const tick = () => {
      const root = card.current;
      if (!root) return;
      const now = performance.now();
      const mic = micMeter.read(now);
      const out = playMeter.read(now);
      const speaker = speakerOf(mic, out);
      root.style.setProperty('--call-ring', String(ringScale(Math.max(mic, out))));
      if (speaker) root.dataset.speaker = speaker; else delete root.dataset.speaker;
      onPlaying(playMeter.playing(now));
    };
    const timer = setInterval(tick, LEVEL_MS);
    return () => {
      clearInterval(timer);
      card.current?.style.removeProperty('--call-ring');
      if (card.current) delete card.current.dataset.speaker;
    };
  }, [on]);
}

export function CallCard(props: { chat: ConversationSummary; anchor: RefObject<Element>; onHangUp(): void }) {
  const { chat } = props;
  const card = useRef<HTMLElement>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const now = useNow();
  const [playing, setPlaying] = useState(false);
  const realtime = realtimeChat.value === chat.id;
  useLayoutEffect(() => { setHost(chatColumnOf(props.anchor.current)); }, []);
  const lost = callLinkLost.value; // the link is down: the PC's state of this call is unknown – no phase, no clock, no moving ring
  useLevels(card, realtime && !lost, setPlaying);
  const voice = voiceSessions.value.find((session) => session.conversationId === chat.id);
  const phase = lost ? 'lost' : callPhaseOf(chat.id, playing);
  // the voice conversation has no levels here: its phase colours the ring (realtime: useLevels writes it; its cleanup runs first)
  const agentSpeaks = !realtime && phase === 'speaking';
  useEffect(() => {
    const root = card.current;
    if (realtime || !root) return;
    if (agentSpeaks) root.dataset.speaker = 'agent'; else delete root.dataset.speaker;
  }, [realtime, agentSpeaks, host]);
  const call = runningCall(messagesFor(chat.id).value, now);
  const devices = call ? callDevices(call) : [];
  if (!host) return null;

  const agentId = call?.ring?.by ?? call?.agents?.[0];
  const name = (agentId && knownAgentMap.value.get(agentId)?.name) || chatTitle(chat);
  const caption = captionOf(call?.lines[call.lines.length - 1]);
  const people = call && new Set(devices.map((device) => device.person ?? '')).size > 1 ? callDeviceNames(call) : ''; // Team-Call: who is in
  const muted = callMuted.value; // B-082 gates the voice conversation's capture too (composer/conversation-audio.ts)

  return createPortal(
    <section ref={card} class={`call-card phase-${phase}${realtime ? ' metered' : ''}`} aria-label={`Call with ${name}`}>
      <span class="call-face">{agentId ? <AgentAvatar agentId={agentId} size={FACE} /> : <ChatFace chat={chat} size={FACE} />}</span>
      <span class="call-who">
        <span class="call-name">{name}</span>
        <span class="call-status tabular">{voice && cannotSpeak.value && <span class="call-muted">{CANNOT_SPEAK} · </span>}{muted && <span class="call-muted">Microphone off · </span>}{statusLine(phase, call ? callSince(call) : undefined, now)}{people && ` · ${people}`}</span>
      </span>
      <span class="call-controls">
        <button type="button" class="call-control" aria-pressed={muted} aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'} onClick={() => setCallMuted(!muted)}>
          <Icon name="microphone" size={18} />
        </button>
        <button type="button" class="call-control hang-up" aria-label="Hang up" title="Hang up" onClick={props.onHangUp}>
          <Icon name="phone-disconnect" size={18} />
        </button>
      </span>
      <p class="call-caption" data-side={caption?.side}>{caption && <><strong>{caption.name}</strong> {caption.text}</>}</p>
      <p class="call-ai-voice">{AI_VOICE_NOTICE}</p>
    </section>,
    host,
  );
}
