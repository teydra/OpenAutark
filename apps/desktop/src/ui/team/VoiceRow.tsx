// The Voice row of the agent editor (3.4.24 faces & voices, PR B): the agent's voice now, the list of voices this company's calls can
// speak (shared/model/voice-catalog.ts – no "Automatic": every agent has its own), and a play button with one short sample. An older
// voice that is not on the list stays shown as the current one until another is picked.
// Owns: this row. Never: saves the agent (the editor sends the patch) or makes a sound by itself – the sample comes from agents.voiceSample.

import { useEffect, useRef, useState } from 'preact/hooks';
import { catalogVoice, companyVoiceProviders, offeredVoices } from '../../shared/model/voice-catalog.ts';
import { accounts } from '../lib/store.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { Select, type SelectOption } from '../lib/select.tsx';

/** How a tone reads in the list – "low" alone reads like quiet or poor. */
const TONE_WORDS = { low: 'deep voice', high: 'high voice' } as const;

/** The options of the list: the offered voices, and the voice the agent has now when it is none of them. */
export function voiceOptions(current: string | undefined, offered = offeredVoices(accounts.value)): Array<SelectOption<string>> {
  const several = new Set(offered.map((entry) => entry.provider)).size > 1;
  const options: Array<SelectOption<string>> = offered.map((entry) => ({
    value: entry.id,
    label: `${entry.label} · ${TONE_WORDS[entry.tone]}`,
    ...(several ? { hint: entry.provider === 'openai' ? 'OpenAI' : 'Google' } : {}),
  }));
  if (current && !offered.some((entry) => entry.id.toLowerCase() === current.toLowerCase())) {
    const known = catalogVoice(current);
    options.unshift({ value: current, label: known ? `${known.label} · ${TONE_WORDS[known.tone]}` : current });
  }
  return options;
}

export function VoiceRow(props: { id: string; value: string; onChange: (name: string) => void }) {
  const [busy, setBusy] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => { player.current?.pause(); }, []);
  const options = voiceOptions(props.value || undefined);
  const play = async () => {
    if (!props.value || busy) return;
    setBusy(true);
    try {
      const sample = await rpc.call('agents.voiceSample', { voice: props.value });
      const bytes = Uint8Array.from(atob(sample.audio), (char) => char.charCodeAt(0));
      player.current?.pause();
      const audio = new Audio(URL.createObjectURL(new Blob([bytes], { type: sample.mime })));
      player.current = audio;
      audio.onended = () => URL.revokeObjectURL(audio.src);
      await audio.play();
    } catch (error) {
      toastError(error, 'Could not play the voice');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="agent-field agent-voice">
      <label class="field-label" id={`${props.id}-voice`}>Voice</label>
      <div class="agent-voice-row">
        <Select class="set-select" value={props.value} label="Voice" placeholder="Not chosen yet" options={options} onChange={props.onChange} />
        <Button variant="secondary" icon="play" busy={busy} disabled={!props.value} aria-label="Play this voice" onClick={() => { void play(); }}>Play</Button>
      </div>
      <small class="agent-field-hint">{companyVoiceProviders(accounts.value).length > 1 ? 'The voice in calls and in speech files. On the other provider it sounds like the nearest voice there.' : 'The voice in calls and in speech files.'}</small>
    </div>
  );
}
