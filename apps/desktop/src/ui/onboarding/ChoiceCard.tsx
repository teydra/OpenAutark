// B-085: the first run's first card (step 'tour', FirstRun.tsx), in place of the feedback video: "Set up a new company"
// (→ the AI card) or, where this window can connect, "Connect to an existing company" (→ the Connect card; identity-sync
// P5: one field "Enter a code" – the Company ID joins the company, a person's My ID joins as one of their devices).
// A quiet "Watch how it works" opens the feedback video in its dialog (ui/tour/open.ts – the shell mounts it); B-090
// (owner 13.11.2026): "Set up my team" plays it at once over the AI card, so everyone sees it. No
// "Step n of 2" here; the card has the cards' one frame (parts.tsx), so nothing jumps between the steps.
// 30.11.2026 (Felix, Konrad's decision on Mika's first-minute finding, task_mp9q72bg): one sentence above the choices says
// what Autark does and what access it needs for that, and points to step 2 (About you, AboutCard.tsx), where the mode is
// chosen; the first choice is "Set up my team" – "company" read like founding a firm. English on every Windows language
// (Konrad: no German out of the box).
// Round 2 (Mika's wording check): no "needs access" – it read as if there were no restricted way; the sentence names what
// the team works with and that step 2 limits it, still one sentence (Konrad). The first choice names every way to connect
// an AI the AI card offers (ModelSetup.tsx: Claude plan, Codex plan, API key, Local server); "paid" Claude plan because a
// Free-plan login runs no agents (settings/providers.ts claudeFreePlan).
// 04.12.2026: when this start set an old profile aside (main/old-profile.ts), one quiet line under the sentence says where
// the earlier data lies (onboarding.movedData).
// Owns: this card's sentence, its two choices and the video link. Never: the step rules (first-run-model.ts), the Connect card or the tour.

import { t } from '../lib/i18n.ts';
import { useEffect, useState } from 'preact/hooks';
import { oldProfileLine } from '../../shared/model/old-profile.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { toastError } from '../lib/toasts.ts';
import { openTour } from '../tour/open.ts';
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
  const WELCOME_TEXT = t('setup.intro');
  const SET_UP_TITLE = t('setup.setUp');
  const SET_UP_TEXT = t('setup.setUpHint');
  const [busy, setBusy] = useState(false);
  const moved = useMovedData();
  const setUp = () => {
    setBusy(true);
    openTour({ autoplay: true });
    goStep(nextStep(TOUR_STEP)).catch((error) => toastError(error, t('setup.continueError'))).finally(() => setBusy(false));
  };
  return (
    <Card id="first-run-choice" title={t('setup.welcome')} busy={busy} actions={
      <button type="button" class="first-run-link" onClick={() => openTour()}>{t('setup.watch')}</button>
    }>
      <p class="first-run-lead">{WELCOME_TEXT}</p>
      {moved && <p class="first-run-note first-run-moved" role="status">{moved}</p>}
      <div class="first-run-choices">
        <Choice primary title={SET_UP_TITLE} text={SET_UP_TEXT} disabled={busy} onClick={setUp} />
        {props.onConnect && <Choice title={t('setup.join')} text={t('setup.joinHint')} disabled={busy} onClick={props.onConnect} />}
      </div>
    </Card>
  );
}
