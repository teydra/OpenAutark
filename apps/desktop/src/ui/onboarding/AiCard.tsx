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
// Owns: this card and its two lines. Never: settings writes (the uses stay as they are; Settings › Models picks one).

import { useState } from 'preact/hooks';
import { accounts, models } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { ModelSetup } from '../settings/ModelSetup.tsx';
import { nextStep, noUsableModel, previousStep } from './first-run-model.ts';
import { goStep } from './first-run.ts';
import { Card } from './parts.tsx';

/** Where a task's content goes (the AI you connect) and where dictation goes (its own route). */
export const PROVIDER_TEXT = 'Your agents think with the AI you connect here: your messages and tasks, and whatever they read for them – files, attachments, images, web pages – go to that provider (Anthropic for a Claude plan, OpenAI for a Codex plan, the service behind an API key). Only a local server you run yourself keeps it in your hands.';
export const VOICE_TEXT = 'Dictation goes its own way: while a ChatGPT plan is connected, your recording goes to OpenAI (ChatGPT keeps it for 30 days), even if you work with Claude. Without one, this PC\'s own speech model writes it down, and only when it can\'t does a connected AI hear it.';

export function AiCard() {
  const [busy, setBusy] = useState<'next' | 'back' | null>(null);
  const silent = noUsableModel(models.value, accounts.value);
  const move = (which: 'next' | 'back') => {
    setBusy(which);
    goStep(which === 'next' ? nextStep('ai') : previousStep('ai'))
      .catch((error) => toastError(error, which === 'next' ? 'Could not continue' : 'Could not go back')).finally(() => setBusy(null));
  };
  return (
    <Card id="first-run-ai" title="AI" actions={<>
      <Button variant="secondary" busy={busy === 'back'} disabled={busy !== null} onClick={() => move('back')}>Back</Button>
      <Button variant="primary" busy={busy === 'next'} disabled={silent || busy !== null} title={silent ? 'Connect one AI first' : undefined} onClick={() => move('next')}>Continue</Button>
    </>}>
      <div class="first-run-rows"><ModelSetup /></div>
      <p class="first-run-note">{PROVIDER_TEXT}</p>
      <p class="first-run-note">{VOICE_TEXT}</p>
    </Card>
  );
}
