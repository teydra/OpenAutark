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
// 08.12.2026: a key billed per use got no reply after the first run – paid use is off by default (runtime
// accounts/paid-lock.ts) and the setup never said so. While such a key is connected, one row asks; Yes switches it on.
// 10.12.2026 (Sara, 0.3.44): people went on past that row and their first message waited for paid use. While it is
// unanswered the button says "Continue without AI" and the status line points to the Yes.
// 08.12.2026 (Sara's first-setup finding): what was added with a key or a server address has a row here, one that does
// not answer says so on it (ModelSetup `connections`), and while Continue is grey a visible line says why – not a
// tooltip. The line's place is always there, so nothing moves when it goes.
// Owns: this card, its two lines, that question and that line. Never: another settings write (the uses stay as they are;
// Settings › Models picks one).

import { useState } from 'preact/hooks';
import { accounts, models, settings, updateSettings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { ActionButton, Row, useBusy } from '../settings/controls.tsx';
import { ModelSetup } from '../settings/ModelSetup.tsx';
import { asksPaidUse, CONTINUE_WITHOUT_AI, continueWithoutAi, nextStep, noUsableModel, previousStep } from './first-run-model.ts';
import { goStep } from './first-run.ts';
import { Card, StatusLine } from './parts.tsx';

/** Where a task's content goes (the AI you connect) and where dictation and calls go (their own route): a lead-in and its text. */
export const PROVIDER_HEAD = 'Where your content goes:';
export const PROVIDER_TEXT = 'Your messages and whatever agents read for a task – files, images, web pages – go to the AI you connect: OpenAI (ChatGPT plan), Anthropic (Claude plan), Google (Google plan) or your API service. A model server you run yourself receives them instead.';
export const VOICE_HEAD = 'Dictation and calls:';
export const VOICE_TEXT = 'With a ChatGPT plan connected, recordings go to OpenAI, which keeps a copy – even if you work with Claude. Without one, this computer transcribes them; if it can\'t, a connected AI may get the audio. You can change this in Settings › Models.';

export const PAID_KEY_QUESTION = 'This key is billed per use. Allow Autark to use it?';
/** Why Continue is grey. */
export const CONTINUE_WAITS = 'Continue needs one AI that answers.';
/** 09.12.2026 (Sara): a plan sign-in is open and nothing else answers. */
export const CONTINUE_UNSIGNED = 'No AI is signed in yet – your team cannot answer until one is.';
/** 10.12.2026: the paid-use question above is still open. */
export const CONTINUE_UNPAID = 'Say Yes above, or your team cannot answer.';

export function AiCard() {
  const [busy, setBusy] = useState<'next' | 'back' | null>(null);
  const [allowing, allow] = useBusy();
  const silent = noUsableModel(models.value, accounts.value);
  const unsigned = continueWithoutAi(models.value, accounts.value);
  const unpaid = !silent && asksPaidUse(accounts.value, settings.value, models.value);
  const move = (which: 'next' | 'back') => {
    setBusy(which);
    goStep(which === 'next' ? nextStep('ai') : previousStep('ai'))
      .catch((error) => toastError(error, which === 'next' ? 'Could not continue' : 'Could not go back')).finally(() => setBusy(null));
  };
  return (
    <Card id="first-run-ai" title="AI" status={<StatusLine text={silent ? CONTINUE_WAITS : unpaid ? CONTINUE_UNPAID : unsigned ? CONTINUE_UNSIGNED : undefined} />} actions={<>
      <Button variant="secondary" busy={busy === 'back'} disabled={busy !== null} onClick={() => move('back')}>Back</Button>
      <Button variant="primary" busy={busy === 'next'} disabled={silent || busy !== null} onClick={() => move('next')}>{unpaid || unsigned ? CONTINUE_WITHOUT_AI : 'Continue'}</Button>
    </>}>
      <div class="first-run-rows">
        <ModelSetup connections />
        {unpaid && (
          <Row label={PAID_KEY_QUESTION}>
            <ActionButton variant="primary" label="Yes" busy={allowing} onClick={() => void allow(() => updateSettings({ routing: { allowPaidFallback: true } }))} />
          </Row>
        )}
      </div>
      <p class="first-run-note"><span class="first-run-note-head">{PROVIDER_HEAD}</span> {PROVIDER_TEXT}</p>
      <p class="first-run-note"><span class="first-run-note-head">{VOICE_HEAD}</span> {VOICE_TEXT}</p>
    </Card>
  );
}
