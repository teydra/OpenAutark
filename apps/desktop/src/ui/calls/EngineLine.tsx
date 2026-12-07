// Calls rebuilt (DESIGN 07.12.2026 §2.1, §2.4): which voice a call uses and whether it costs, one glance away. The sheet's
// engine line ("Voice: ChatGPT Live · your plan · unofficial ▾") opens a short list of the engines that can run now, with
// the same labels (an engine that cannot run shows why, greyed); the pick is the voice setting (Settings → Calls). Nothing here
// turns a paid or unofficial engine on – that lives in Settings. The in-call badge ("ChatGPT Live") opens the details:
// engine, model, account, plan or API key with the money so far, voice mode, words spoken.
// Owns: the line, its list, the badge and its details. Never: chooses an engine for the runtime (calls.start does).

import { useRef, useState } from 'preact/hooks';
import type { CallVoiceState, VoiceEngineId, VoiceEngineOffer } from '../../shared/model/call-live.ts';
import { Menu, Popover } from '../lib/popover.tsx';
import { Icon } from '../lib/ui.tsx';
import { engineLabel } from './call-sheet-model.ts';
import { engineBadge, engineDetails } from './in-call-model.ts';

/** The sheet's engine line and its list; `chosen` is what the call will take, `onPick(null)` = Auto. */
export function EngineLine(props: { engines: readonly VoiceEngineOffer[]; chosen: VoiceEngineOffer | undefined; auto?: VoiceEngineId; isAuto: boolean; onPick(id: VoiceEngineId | null): void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const chosen = props.chosen;
  const items = props.engines.map((offer) => ({
    label: engineLabel(offer),
    description: offer.available ? (offer.id === props.auto ? 'Auto picks this one' : undefined) : offer.why ?? 'Not available now',
    checked: !props.isAuto && offer.id === chosen?.id,
    disabled: !offer.available,
    onSelect: () => { props.onPick(offer.id); setOpen(false); },
  }));
  return (
    <>
      <button ref={anchor} type="button" class="call-engine-line" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class="muted">Voice:</span> <span class="call-engine-name" data-paid={chosen?.paid}>{chosen ? engineLabel(chosen) : 'No voice can run now'}</span>
        <Icon name="caret-down" size={12} />
      </button>
      <Menu anchor={anchor.current} open={open} onClose={() => setOpen(false)} placement="top-start" label="Voice for this call" width={320}
        sections={[{ title: 'Voice for this call', items }, { items: [{ label: 'Auto', description: 'The first that can run (Settings → Calls)', checked: props.isAuto, onSelect: () => { props.onPick(null); setOpen(false); } }] }]} />
    </>
  );
}

/** The in-call engine badge ("ChatGPT Live") and its details popover. */
export function EngineBadge(props: { voice: CallVoiceState | undefined; ranMs: number; perMinuteUsd?: number; conversation?: boolean }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const voice = props.voice;
  return (
    <>
      <button ref={anchor} type="button" class="call-engine-badge" data-paid={voice?.paid} data-unofficial={voice?.unofficial ? '' : undefined} aria-expanded={open}
        title="Voice, model and cost" onClick={() => setOpen(!open)}>
        {engineBadge(voice, props.conversation)}
      </button>
      <Popover anchor={anchor.current} open={open} onClose={() => setOpen(false)} placement="bottom-end" label="Voice of this call" width={300} class="call-engine-details">
        <dl>
          {engineDetails(voice, props.ranMs, props.perMinuteUsd, props.conversation).map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd data-unofficial={value.includes('unofficial') ? '' : undefined}>{value}</dd></div>
          ))}
        </dl>
        {voice?.unofficial && <p class="call-unofficial-note">Not an official OpenAI way – it may stop working. Turn it off in Settings → Models → your Codex account.</p>}
      </Popover>
    </>
  );
}
