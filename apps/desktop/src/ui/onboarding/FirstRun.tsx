// The first-run layer: while settings.onboarding.step is not 'done' it is the main zone's content in
// the Tasks page's place (shell/views.ts asks first-run.ts firstRunActive) – no route or window of its own, the
// frame and the header row stay where they are; the sidebar is hidden while it shows (CEO 17.12.2026 #281, Shell.tsx). B-085: a new install starts with the choice card
// (ChoiceCard.tsx, step 'tour', no "Step n of 2"): "Set up my team" leads to the cards – AI (AiCard.tsx), then
// About you (AboutCard.tsx), one at a time in a fixed column; the last ends the layer (onboarding.start opens the
// Manager's chat with the app's start text as the person's line). On the computer "Connect to an existing company" opens
// the Connect card (ConnectCard.tsx: "Enter a code", identity-sync P5) in the same column; its Back returns to the
// choice. B-078: a company started from the company menu's "+" to join (companies.list current entry's `start`
// 'join') opens that card at once – one card, no role; the code typed decides. CEO 17.12.2026 (#281): one started with
// "New company" (`start` 'new') skips the choice and opens the AI card, without Back to the choice (startPreset). The phone stack draws its own top row
// (shell/views.ts tabTitle), so the layer draws its header row on the desktop only.
// 11.12.2026: under the choice card, the app's open old-data questions (OldDataChoices.tsx) – the Tasks page that lists them
// is not drawn until the first run is through.
// Owns: the layer's frame and the card switch. Never: a card's choices (the cards), the step rules
// (first-run-model.ts) or the tour itself (ui/tour).

import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { Header } from '../lib/header.tsx';
import { platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { isMobile, settings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { FIRST_RUN_TITLE, TOUR_STEP, madeForKnownUser, nextStep, startPreset, stepText } from './first-run-model.ts';
import { goStep, newCompany } from './first-run.ts';
import { AboutCard } from './AboutCard.tsx';
import { AiCard } from './AiCard.tsx';
import { ChoiceCard } from './ChoiceCard.tsx';
import { ConnectCard } from './ConnectCard.tsx';
import { OldDataChoices } from './OldDataChoices.tsx';

/** The Connect card is open over the choice (outlives a remount across the phone layout). */
const connecting = signal(false);
/** B-078: the start this company was asked for (company menu "+", `--start=`) opens the card once. */
let presetRead = false;

function readPreset(): void {
  if (presetRead || platform !== 'desktop' || !can('companies.list')) return;
  presetRead = true;
  rpc.call('companies.list').then(({ companies }) => {
    const start = companies.find((company) => company.current)?.start;
    const step = settings.value?.onboarding.step ?? TOUR_STEP;
    // A reload mid-setup (past the choice) keeps the new company's AI card without Back to the choice.
    if (madeForKnownUser(companies) && step !== 'done') newCompany.value = true;
    const preset = startPreset(start, step);
    if (preset === 'connect') connecting.value = true;
    if (preset === 'setup') { newCompany.value = true; goStep(nextStep(TOUR_STEP)).catch((error) => toastError(error, 'Could not continue')); }
  }, () => undefined);
}

export function FirstRun() {
  const step = settings.value?.onboarding.step ?? 'ai';
  useEffect(readPreset, []);
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [step, connecting.value]);
  const connect = platform === 'desktop' && can('remote.connect') ? () => { connecting.value = true; } : undefined;
  const card = step === TOUR_STEP
    ? (connect && connecting.value ? <ConnectCard key="connect" onClose={() => { connecting.value = false; }} /> : <ChoiceCard key="choice" onConnect={connect} />)
    : step === 'ai' ? <AiCard key="ai" /> : <AboutCard key="about" />;
  return (
    <div class="first-run-view">
      {!isMobile.value && <Header zone="main" class="first-run-header" title={FIRST_RUN_TITLE} />}
      <div class="first-run-scroll" ref={scroll}>
        <div class="first-run-column">
          <p class="first-run-step" aria-live="polite">{stepText(step)}</p>
          {card}
          {step === TOUR_STEP && !connecting.value && <OldDataChoices />}
        </div>
      </div>
    </div>
  );
}
