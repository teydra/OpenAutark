// Calls rebuilt (DESIGN 07.12.2026 §2.1, §2.4): which voice a call uses and whether it costs, one glance away. The sheet's
// engine line ("Voice: ChatGPT Live · your plan · unofficial ▾") opens a short list of the engines that can run now, with
// the same labels (an engine that cannot run shows why, greyed); the pick is the voice setting (Settings → Calls). Nothing here
// turns a paid or unofficial engine on – that lives in Settings. The in-call voice switch ("ChatGPT Live ▾") opens the same
// voices and the details: engine, model, account, plan or API key with the money so far, voice mode, words spoken.
// Owns: the line, its list, the switch and its details. Never: chooses an engine for the runtime (calls.start does).

import { t } from '../lib/i18n.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { CallVoiceState, VoiceEngineId, VoiceEngineOffer } from '../../shared/model/call-live.ts';
import { Menu, Popover } from '../lib/popover.tsx';
import { Icon } from '../lib/ui.tsx';
import { loadEngines, pickEngine, pickedEngine } from './call-live-store.ts';
import { engineLabel } from './call-sheet-model.ts';
import { engineBadge, engineDetails } from './in-call-model.ts';

/** The sheet's engine line and its list; `chosen` is what the call will take, `onPick(null)` = Auto. */
export function EngineLine(props: { engines: readonly VoiceEngineOffer[]; chosen: VoiceEngineOffer | undefined; auto?: VoiceEngineId; isAuto: boolean; onPick(id: VoiceEngineId | null): void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const chosen = props.chosen;
  const items = props.engines.map((offer) => ({
    label: engineLabel(offer),
    description: offer.available ? (offer.id === props.auto ? t('calls.autoPick') : undefined) : offer.why ?? t('calls.unavailable'),
    checked: !props.isAuto && offer.id === chosen?.id,
    disabled: !offer.available,
    onSelect: () => { props.onPick(offer.id); setOpen(false); },
  }));
  return (
    <>
      <button ref={anchor} type="button" class="call-engine-line" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class="muted">{t('calls.voiceLabel')}</span> <span class="call-engine-name" data-paid={chosen?.paid}>{chosen ? engineLabel(chosen) : t('calls.noVoice')}</span>
        <Icon name="caret-down" size={12} />
      </button>
      <Menu anchor={anchor.current} open={open} onClose={() => setOpen(false)} placement="top-start" label={t('calls.chooseVoice')} width={320}
        sections={[{ title: t('calls.chooseVoice'), items }, { items: [{ label: t('calls.auto'), description: t('calls.firstAvailable'), checked: props.isAuto, onSelect: () => { props.onPick(null); setOpen(false); } }] }]} />
    </>
  );
}

/**
 * The in-call voice switch (1.4.7679, owner 07.12.2026: "im Anrufscreen … umstellen von dem Free Model zu dem ChatGPT"): the
 * badge ("ChatGPT Live ▾") opens the voices a call can use – one that cannot run greyed with why ("limit until 10 Dec
 * 08:38") – then this call's details. A pick is the one voice setting (pickEngine → settings.voice.engine), never a copy;
 * the voice of a running call stays until its next start, and the list says so when the pick differs.
 */
export function VoiceSwitch(props: { conversationId: string; voice: CallVoiceState | undefined; ranMs: number; perMinuteUsd?: number; conversation?: boolean }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [offers, setOffers] = useState<{ engines: VoiceEngineOffer[]; auto?: VoiceEngineId; note?: string } | undefined>(undefined);
  const voice = props.voice;
  useEffect(() => { if (open) void loadEngines(props.conversationId).then(setOffers); }, [open, props.conversationId]);
  // the person's pick, else the default – the first in Auto's order, ChatGPT ("standardmäßig ausgewählt"); one that can't
  // run stays ticked with its why, and the voice that talks meanwhile is named under the list
  const chosen = pickedEngine() ?? offers?.engines[0]?.id;
  const chosenOffer = offers?.engines.find((offer) => offer.id === chosen);
  return (
    <>
      <button ref={anchor} type="button" class="call-engine-badge" data-paid={voice?.paid} data-unofficial={voice?.unofficial ? '' : undefined} aria-expanded={open}
        aria-haspopup="dialog" title={t('calls.voice')} onClick={() => setOpen(!open)}>
        {engineBadge(voice, props.conversation)}<Icon name="caret-down" size={12} />
      </button>
      <Popover anchor={anchor.current} open={open} onClose={() => setOpen(false)} placement="bottom-end" label={t('calls.callVoice')} width={300} class="call-engine-details">
        <div class="call-voice-list" role="radiogroup" aria-label={t('calls.voice')}>
          {!offers && <p class="muted">{t('calls.loadingVoices')}</p>}
          {offers?.note && <p class="muted">{offers.note}</p>}
          {offers?.engines.map((offer) => (
            <button key={offer.id} type="button" role="radio" class="call-voice-option" aria-checked={offer.id === chosen} disabled={!offer.available}
              onClick={() => pickEngine(offer.id)}>
              <span>{engineLabel(offer)}</span>
              {!offer.available && <span class="muted">{offer.why ?? t('calls.unavailable')}</span>}
            </button>
          ))}
          {voice && chosenOffer && chosenOffer.id !== voice.engine && <p class="muted">
            {chosenOffer.available ? t('calls.nextVoice') : `Meanwhile: ${engineBadge(voice)}.`}
          </p>}
        </div>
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
