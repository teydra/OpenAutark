// B-085: the first run's first card (step 'tour', FirstRun.tsx): "Set up a new company"
// (→ the AI card) or, where this window can connect, "Connect to an existing company" (→ the Connect card; identity-sync
// P5: one field "Enter a code" – the Company ID joins the company, a person's My ID joins as one of their devices).
// Owns: this card's sentence, its two choices. Never: the step rules (first-run-model.ts), the Connect card or the tour.

import { useEffect, useState } from 'preact/hooks';
import { oldProfileLine } from '../../shared/model/old-profile.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { toastError } from '../lib/toasts.ts';
import { nextStep, TOUR_STEP } from './first-run-model.ts';
import { goStep } from './first-run.ts';
import { Card } from './parts.tsx';

function Choice(props: { title: string; text: string; primary?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" class={`first-run-choice${props.primary ? ' primary' : ''}`} disabled={props.disabled} onClick={props.onClick}>
      <span class="first-run-choice-title">{props.title}</span>
      <span class="first-run-choice-text">{props.text}</span>
    </button>
  );
}

/** The card's one sentence: what Autark does, what it works with, and that step 2 sets how far it goes on its own. */
export const WELCOME_TEXT = 'Autark is a team of AI agents that works for you on this computer with your files, apps and browser – in step 2 you choose how much they may do without asking.';
export const SET_UP_TITLE = 'Set up my team';
export const SET_UP_TEXT = 'Connect an AI you already have – a ChatGPT or paid Claude plan, an API key or a local model – then say who you are.';

/** 04.12.2026: where the earlier data lies when this start set an old profile aside (main/old-profile.ts); null: nothing moved. */
function useMovedData(): string | null {
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    if (!can('onboarding.movedData')) return;
    rpc.call('onboarding.movedData').then(({ moved }) => setLine(moved ? oldProfileLine(moved) : null), () => undefined);
  }, []);
  return line;
}

/** `onConnect`: opens the Connect card; absent where this window cannot connect (the row is not drawn). */
export function ChoiceCard(props: { onConnect?: () => void }) {
  const [busy, setBusy] = useState(false);
  const moved = useMovedData();
  const setUp = () => {
    setBusy(true);
    goStep(nextStep(TOUR_STEP)).catch((error) => toastError(error, 'Could not continue')).finally(() => setBusy(false));
  };
  return (
    <Card actions={null} id="first-run-choice" title="Welcome to Autark" busy={busy}>
      <p class="first-run-lead">{WELCOME_TEXT}</p>
      {moved && <p class="first-run-note first-run-moved" role="status">{moved}</p>}
      <div class="first-run-choices">
        <Choice primary title={SET_UP_TITLE} text={SET_UP_TEXT} disabled={busy} onClick={setUp} />
        {props.onConnect && <Choice title="Connect to an existing company" text="Enter its Company ID – or your My ID to add this device to your devices." disabled={busy} onClick={props.onConnect} />}
      </div>
    </Card>
  );
}
