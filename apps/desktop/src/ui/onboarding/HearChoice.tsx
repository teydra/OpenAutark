// "What should turn your speech into text?" – shows where a tap on the mic finds nothing that hears (settings/hear-choice.ts): one press
// downloads the speech model that fits this PC and starts the dictation from here, the other opens the settings. It closes with its chat.
// Owns: this panel's words and buttons. Never: when it is asked, the download itself or the microphone.

import { useEffect } from 'preact/hooks';
import { Dialog, DialogActions } from '../lib/dialog.tsx';
import { go } from '../lib/router.ts';
import { blockedNote } from '../lib/session.ts';
import { Button } from '../lib/ui.tsx';
import { closeHearAsk, dictateNow, downloadChoice, hearAsk, hearPull, hearPulling, pullToHear, stillHere } from '../settings/hear-choice.ts';
import { localModels, speechPulls } from '../settings/speech-models.ts';
import { Choice, StatusLine } from './parts.tsx';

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
      <p class="dialog-text">{ready ? 'Ready. You can dictate now.' : 'Nothing is set up for it yet.'}</p>
      <div class="first-run-choices">
        {ready
          ? <Choice primary title="Start dictating" text="The microphone opens, and the text goes where your cursor was." onClick={() => dictateNow()} />
          : <Choice primary title="Download a speech model" text={download.text} disabled={!download.id} onClick={() => { if (download.id) void pullToHear(download.id); }} />}
        <Choice title="Open settings" text="Use a ChatGPT plan, an API key or another model." onClick={() => { closeHearAsk(); go.settings('models'); }} />
      </div>
      <StatusLine text={ready ? undefined : error} tone="error" />
      <DialogActions>
        {!ready && ask.keeps && <Button variant="ghost" onClick={() => dictateNow(true)}>Only record, without text</Button>}
        <Button onClick={closeHearAsk}>Cancel</Button>
      </DialogActions>
    </Dialog>
  );
}
