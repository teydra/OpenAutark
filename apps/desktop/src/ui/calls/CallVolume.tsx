// 8-1.18: the in-call volume – a slider for how loud the call sounds on this device (call-volume.ts), its own row above the
// call's buttons; while it shows, the person's own call line "leiser" / "lauter" in this chat moves it one step.
// Owns: the row and its listening. Never: the speaker route (phone-route.ts) or the ring's volume.

import { useEffect } from 'preact/hooks';
import { rpc } from '../lib/rpc.ts';
import { Icon } from '../lib/ui.tsx';
import { callVolume, hearVolumeWord, setCallVolume } from '../chat/call/call-volume.ts';

export function CallVolume(props: { conversationId: string }) {
  useEffect(() => {
    const hear = (message: Parameters<typeof hearVolumeWord>[0] & { conversationId: string }) => { if (message.conversationId === props.conversationId) hearVolumeWord(message); };
    const offs = [rpc.on('message.created', hear), rpc.on('message.updated', hear)];
    return () => { for (const off of offs) off(); };
  }, [props.conversationId]);
  const percent = Math.round(callVolume.value * 100);
  return (
    <label class="in-call-volume" title={`Call volume ${percent} % – or say “leiser” / “lauter”`}>
      <Icon name="speaker-high" size={18} />
      <input type="range" min={0} max={100} step={5} value={percent} aria-label="Call volume" aria-valuetext={`${percent} %`}
        onInput={(event) => setCallVolume(Number((event.currentTarget as HTMLInputElement).value) / 100)} />
      <span class="tabular">{percent} %</span>
    </label>
  );
}
