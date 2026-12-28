// "What should turn your speech into text?" – shows where a tap on the mic finds nothing that hears (settings/hear-choice.ts): one press
// downloads the speech model that fits this PC and starts the dictation from here, one lets Claude Code listen (settings/claude-yes.ts), one
// opens the settings. Where what was chosen did not hear, it says why. It closes with its chat.
// Owns: this panel's words and buttons. Never: when it is asked, the download itself or the microphone.

import { useEffect } from 'preact/hooks';
import { Dialog, DialogActions } from '../lib/dialog.tsx';
import { go } from '../lib/router.ts';
import { blockedNote } from '../lib/session.ts';
import { toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { acceptClaude, CLAUDE_NOTICE } from '../settings/claude-yes.ts';
import { closeHearAsk, dictateNow, downloadChoice, hearAsk, hearPull, hearPulling, pullToHear, stillHere } from '../settings/hear-choice.ts';
import { PLACE } from '../settings/place.ts';
import { localModels, speechPulls } from '../settings/speech-models.ts';
import { Choice, StatusLine } from './parts.tsx';

async function useClaude(): Promise<void> {
  try { if (await acceptClaude(true)) dictateNow(); } catch (error) { toastError(error, 'Claude is not used'); }
}

/** Mounted once by the shell. */
export function HearChoice() {
  const ask = hearAsk.value;
  const here = !!ask && stillHere(ask);
  useEffect(() => { if (ask && !here) closeHearAsk(); }, [ask, here]);
  if (!ask || !here) return null;
  const ready = localModels.value?.hears === 'ready';
  const { busy, error } = hearPull.value;
  const download = downloadChoice(localModels.value, blockedNote('voice.pullLocal'), busy, hearPulling(speechPulls.value));
  return (
    <Dialog open onClose={closeHearAsk} title="What should turn your speech into text?">
      <p class="dialog-text">{ready ? ask.moon ? 'Ready. Moonwalk can hear you now.' : 'Ready. You can dictate now.' : ask.why ?? 'Nothing is set up for it yet.'}</p>
      <div class="first-run-choices">
        {ready
          ? !ask.moon && <Choice primary title="Start dictating" text="The microphone opens, and the text goes where your cursor was." onClick={() => dictateNow()} />
          : <Choice primary title="Download a speech model" text={download.text} disabled={!download.id} onClick={() => { if (download.id) void pullToHear(download.id); }} />}
        {!ready && !ask.why && PLACE === 'pc' && localModels.value?.claude?.can && <Choice title="Use Claude" text={CLAUDE_NOTICE} onClick={() => void useClaude()} />}
        {!(ready && ask.moon) && <Choice title="Open settings" text="Use a ChatGPT plan, an API key or another model." onClick={() => { closeHearAsk(); go.settings('models'); }} />}
      </div>
      <StatusLine text={ready ? undefined : error} tone="error" />
      <DialogActions>
        {!ready && ask.keeps && <Button variant="ghost" onClick={() => dictateNow(true)}>Only record, without text</Button>}
        <Button onClick={closeHearAsk}>{ready && ask.moon ? 'Close' : 'Cancel'}</Button>
      </DialogActions>
    </Dialog>
  );
}
