// The first run's AI card: the model setup Settings › Models shows too (settings/ModelSetup.tsx – the plans on this
// PC with their state and the four buttons Claude plan, Codex plan, API key, Local server – the API key button opens
// the one connection form, provider → key → Test), without the use rows. Continue goes to the next card and
// waits until a model can answer: a plan, an API key or a local server all count. B-085: Back returns to the choice
// card (ChoiceCard.tsx).
// 30.11.2026 (Felix, Konrad's decision on Mika's first-minute finding, task_mp9q72bg: "Your data lives on your PC" must not
// read as "nothing leaves it"): two quiet lines under the setup say where content goes before anyone presses Start.
// PROVIDER_TEXT: a turn's messages, attached files' text (runtime/context/attachments.ts) and images (engines/claude/engine.ts,
// engines/http/anthropic.ts) and every tool result go to the engine's provider – Claude Code to Anthropic, Codex to
// OpenAI, an API key to its service, a local server goes to the address the person gave it (engines/http/compatible.ts, models/functions.ts).
// VOICE_TEXT: dictation is routed apart from chat (runtime/voice/transcribe.ts run()): with a ChatGPT plan login and
// routing.stt "auto" the recording goes to chatgpt.com first, whatever model does the work (plan-transcribe.ts; the
// answer's asset_ttl: kept 30 days); else this PC's speech model (downloaded by itself, voice/local/auto.ts), and only
// when it cannot, a transcription service or a listening model on a free or plan account. Change a route, change the words.
// Round 2 (Mika's wording check, 30.11.2026): shorter, each with its lead-in in the text colour, 13 px like the choices;
// "ChatGPT plan" (how people know the plan Codex signs in with); no "30 days" – that is one measured asset_ttl
// (plan-transcribe.ts), no promise of OpenAI's. Calls take the same way as dictation: voice.realtime is 'off' out of the
// box (settings/schema.ts), so the call cell starts the voice conversation (ui/chat/call/CallHeader.tsx startCall), whose
// spoken lines go through voice.transcribe (rpc/handlers/app.ts) into transcribe.ts run(…, true) – the plan first, like a
// dictation – and whose replies this PC's voice or the device's own voice reads (ui/chat/composer/device-speech.ts).
// Realtime voice streams the call's audio to an OpenAI, Google or compatible API key (calls/realtime/setup.ts usable,
// adapters.ts) only after a Voice model is picked in Settings › Models (shared/model/models-uses.ts useWrite), so it is
// not on this card.
// Owns: this card and its two lines. Never: settings writes (the uses stay as they are; Settings › Models picks one).

import { t } from '../lib/i18n.ts';
import { useState } from 'preact/hooks';
import { accounts, models } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { ModelSetup } from '../settings/ModelSetup.tsx';
import { nextStep, noUsableModel, previousStep } from './first-run-model.ts';
import { goStep } from './first-run.ts';
import { Card } from './parts.tsx';

/** Where a task's content goes (the AI you connect) and where dictation and calls go (their own route): a lead-in and its text. */

export function AiCard() {
  const PROVIDER_HEAD = t('setup.dataHeading');
  const PROVIDER_TEXT = t('setup.data');
  const VOICE_HEAD = t('setup.voiceHeading');
  const VOICE_TEXT = t('setup.voiceData');
  const [busy, setBusy] = useState<'next' | 'back' | null>(null);
  const silent = noUsableModel(models.value, accounts.value);
  const move = (which: 'next' | 'back') => {
    setBusy(which);
    goStep(which === 'next' ? nextStep('ai') : previousStep('ai'))
      .catch((error) => toastError(error, which === 'next' ? t('setup.continueError') : t('setup.backError'))).finally(() => setBusy(null));
  };
  return (
    <Card id="first-run-ai" title={t('setup.ai')} actions={<>
      <Button variant="secondary" busy={busy === 'back'} disabled={busy !== null} onClick={() => move('back')}>{t('setup.back')}</Button>
      <Button variant="primary" busy={busy === 'next'} disabled={silent || busy !== null} title={silent ? t('setup.connectFirst') : undefined} onClick={() => move('next')}>{t('setup.continue')}</Button>
    </>}>
      <div class="first-run-rows"><ModelSetup /></div>
      <p class="first-run-note"><span class="first-run-note-head">{PROVIDER_HEAD}</span> {PROVIDER_TEXT}</p>
      <p class="first-run-note"><span class="first-run-note-head">{VOICE_HEAD}</span> {VOICE_TEXT}</p>
    </Card>
  );
}
