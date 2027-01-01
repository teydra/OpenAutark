// The first run's AI card: the same model setup as Settings › Models (settings/ModelSetup.tsx – found logins, the nine
// tiles, My plans; `connections` only names plans as people know them and gives a failed key or server Enter again /
// Remove), without the use rows. Continue goes to the next card, always: while no model can answer it says "Continue
// without AI" (01.01.2027, 3.1.125: a stranger with no plan was stuck on "Step 1 of 2"), and a line under the setup
// names the free way, a local model. What is missing then stands in the chat (ai-notice.ts, runtime agents/held-line.ts).
// B-085: Back returns to the choice
// card (ChoiceCard.tsx) – not for a company started with "New company" (#281), which has no choice card.
// 30.11.2026 (Felix, Konrad's decision on Mika's first-minute finding, task_mp9q72bg: "Your data lives on your PC" must not
// read as "nothing leaves it"): two quiet lines under the setup say where content goes before anyone presses Start.
// PROVIDER_TEXT: a turn's messages, attached files' text (runtime/context/attachments.ts) and images (engines/claude/engine.ts,
// engines/http/anthropic.ts) and every tool result go to the engine's provider – Claude Code to Anthropic, Codex to
// OpenAI, an API key to its service, a local server goes to the address the person gave it (engines/http/compatible.ts, models/functions.ts).
// VOICE_TEXT: dictation is routed apart from chat (runtime/voice/transcribe.ts run()): with a ChatGPT plan login and
// routing.stt "auto" the recording goes to chatgpt.com first, whatever model does the work (plan-transcribe.ts; the
// answer's asset_ttl: kept 30 days); else this PC's speech model (when the person or an AI downloaded one), and only
// when it cannot, a transcription service or a listening model on a free or plan account. Change a route, change the words.
// 16.12.2026 (CEO: no long explanations): one short sentence each; calls take the same way as dictation.
// 08.12.2026: a key billed per use got no reply after the first run – paid use is off by default (runtime
// accounts/paid-lock.ts) and the setup never said so. While such a key is connected, one row asks; Yes switches it on.
// 08.12.2026 (Sara's first-setup finding): what was added with a key or a server address has a row here, one that does
// not answer says so on it (ModelSetup `connections`), and while no AI answers a visible line says so – not a
// tooltip. The line's place is always there, so nothing moves when it goes.
// Owns: this card, its lines and that question. Never: another settings write (the uses stay as they are;
// Settings › Models picks one).

import { useState } from 'preact/hooks';
import { openExternal, platform } from '../lib/platform.ts';
import { accounts, models, settings, updateSettings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { ActionButton, Row, useBusy } from '../settings/controls.tsx';
import { ModelSetup } from '../settings/ModelSetup.tsx';
import { asksPaidUse, CONTINUE_WITHOUT_AI, continueWithoutAi, nextStep, previousStep } from './first-run-model.ts';
import { goStep, newCompany } from './first-run.ts';
import { Card, StatusLine } from './parts.tsx';

/** Where a task's content goes (the AI you connect) and where dictation and calls go (their own route): a lead-in and its text. */
export const PROVIDER_HEAD = 'Where your content goes:';
export const PROVIDER_TEXT = 'Messages, files and web pages your agents read go to the AI you connect.';
export const VOICE_HEAD = 'Dictation and calls:';
export const VOICE_TEXT = 'With a ChatGPT plan, OpenAI gets and keeps recordings, even if you use Claude; otherwise the device your company runs on or a connected AI transcribes.';

export const PAID_KEY_QUESTION = 'This login is billed per use. Allow Autark to use it?';
/** While nothing can answer: what going on means. */
export const NO_AI_YET = 'No AI answers yet. Your team can start once one does.';
/** The way without a plan or a key. "Can use tools": the Manager cannot work with another one (first-run-model.ts cannotUseTools). */
export const FREE_HEAD = 'Free, without a plan:';
export const OLLAMA_DOWNLOAD = 'https://ollama.com/download';
export const OLLAMA_TOOL_MODELS = 'https://ollama.com/search?c=tools';

export function AiCard() {
  const [busy, setBusy] = useState<'next' | 'back' | null>(null);
  const [allowing, allow] = useBusy();
  const without = continueWithoutAi(models.value, accounts.value);
  const move = (which: 'next' | 'back') => {
    setBusy(which);
    goStep(which === 'next' ? nextStep('ai') : previousStep('ai'))
      .catch((error) => toastError(error, which === 'next' ? 'Could not continue' : 'Could not go back')).finally(() => setBusy(null));
  };
  return (
    <Card id="first-run-ai" title="AI" status={<StatusLine text={without ? NO_AI_YET : undefined} />} actions={<>
      {!newCompany.value && <Button variant="secondary" busy={busy === 'back'} disabled={busy !== null} onClick={() => move('back')}>Back</Button>}
      <Button variant={without ? 'secondary' : 'primary'} busy={busy === 'next'} disabled={busy !== null} onClick={() => move('next')}>{without ? CONTINUE_WITHOUT_AI : 'Continue'}</Button>
    </>}>
      <div class="first-run-rows">
        <ModelSetup connections />
        {asksPaidUse(accounts.value, settings.value) && (
          <Row label={PAID_KEY_QUESTION}>
            <ActionButton variant="primary" label="Yes" busy={allowing} onClick={() => void allow(() => updateSettings({ routing: { allowPaidFallback: true } }))} />
          </Row>
        )}
      </div>
      {without && platform === 'desktop' && ( // installed on the PC itself; a phone has nothing to install
        <p class="first-run-note first-run-free"><span class="first-run-note-head">{FREE_HEAD}</span> Install{' '}
          <button type="button" class="first-run-link" onClick={() => openExternal(OLLAMA_DOWNLOAD)}>Ollama</button> and load a{' '}
          <button type="button" class="first-run-link" onClick={() => openExternal(OLLAMA_TOOL_MODELS)}>model that can use tools</button>. It shows up here by itself. On a small PC it answers slowly.
        </p>
      )}
      <p class="first-run-note"><span class="first-run-note-head">{PROVIDER_HEAD}</span> {PROVIDER_TEXT}</p>
      <p class="first-run-note"><span class="first-run-note-head">{VOICE_HEAD}</span> {VOICE_TEXT}</p>
    </Card>
  );
}
