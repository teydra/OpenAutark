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
// Owns: the layer's frame and the card switch. Never: a card's choices (the cards), the step rules
// (first-run-model.ts) or the tour itself (ui/tour).
// A device whose user has no company yet (home.ts) asks first who uses it, and then shows the user's menu in this place;
// "New company" there leads to the same two cards, with Back to the menu.
// 23.12.2026: a company made by "Add to this device" shows the waiting card (AddingCard.tsx) until it is here.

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
import { AddingCard, useAdding } from './AddingCard.tsx';
import { AiCard } from './AiCard.tsx';
import { ChoiceCard } from './ChoiceCard.tsx';
import { ConnectCard } from './ConnectCard.tsx';
import { askAgain, myId } from '../shell/my-id/state.ts';
import { CreateCard, DeviceCard, HoldCard, WhoCard } from './HomeCards.tsx';
import { HomeMenu } from './HomeMenu.tsx';
import { useHome } from './home.ts';
import { isHome, isUnknown, type HomeStage } from './home-model.ts';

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

/** A home's own screens; undefined where today's cards stand (also the two of "New company"). */
function homeCard(stage: HomeStage, step: string, connect?: () => void) {
  if (stage === 'who') return <WhoCard key="who" />;
  if (stage === 'create') return <CreateCard key="create" linked={myId.value?.home?.needsName} />;
  if (stage === 'connect') return myId.value && <DeviceCard key="device" state={myId.value} />;
  if (stage !== 'home' || step !== TOUR_STEP) return undefined;
  return connect && connecting.value ? <ConnectCard key="connect" onClose={() => { connecting.value = false; }} /> : <HomeMenu key="home" onConnect={() => connect?.()} />;
}

export function FirstRun() {
  const home = useHome();
  const step = settings.value?.onboarding.step ?? 'ai';
  useEffect(() => { if (home === 'today') readPreset(); }, [home]);
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [step, home, connecting.value]);
  const connect = platform === 'desktop' && can('remote.connect') ? () => { connecting.value = true; } : undefined;
  const adding = useAdding();
  if (isUnknown(home) && !adding) return <HoldCard failed={home === 'away'} again={askAgain} />;
  const own = adding ? undefined : homeCard(home, step, connect);
  const card = adding ? <AddingCard key="adding" /> : own ? own : step === TOUR_STEP
    ? (connect && connecting.value ? <ConnectCard key="connect" onClose={() => { connecting.value = false; }} /> : <ChoiceCard key="choice" onConnect={connect} />)
    : step === 'ai' ? <AiCard key="ai" /> : <AboutCard key="about" />;
  return (
    <div class="first-run-view">
      {!isMobile.value && <Header zone="main" class="first-run-header" title={own ? 'Autark' : FIRST_RUN_TITLE} />}
      <div class="first-run-scroll" ref={scroll}>
        <div class="first-run-column">
          <p class="first-run-step" aria-live="polite">{adding || (isHome(home) && own) ? '' : stepText(step)}</p>
          {card}
        </div>
      </div>
    </div>
  );
}
