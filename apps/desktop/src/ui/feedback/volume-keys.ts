// The phone's quick way into feedback (owner 16.11.2026, F15): volume up and down pressed together. The Android app tells
// the page {t:'feedback', down} when the pair goes down and when it is let go (apps/android VolumePair). Going down opens
// the feedback form with its screenshot; still held after HOLD_MS, the form's dictation runs until the keys are let go and
// the words go into the draft. During a call, or where dictation gives no text, holding only opens the form: a dictation
// would end the call's voice.
// Owns: that press. Never: the form, the draft or the microphone itself.

import { realtimeChat } from '../chat/call/realtime-call.ts';
import { fieldTake } from '../chat/composer/field-words.ts';
import { cancelDictation, dictating, dictationStarting, startDictation } from '../chat/composer/voice.ts';
import { dictationNote } from '../lib/dictation.ts';
import { voiceSessions } from '../lib/shell-state.ts';
import { onNative } from '../pwa/native-port.ts';
import { dropHearLookup } from '../settings/hear-choice.ts';
import { stopFieldTake } from '../tasks/use-dictation.ts';

export const HOLD_MS = 300;
/** The form's field (FeedbackPanel.tsx), so its mic button shows this take, too. */
const FIELD = 'feedback';

const microphoneFree = (): boolean => !voiceSessions.peek().length && !realtimeChat.peek() && !dictating.peek() && !dictationStarting.peek();

/** Listens to the app's keys: `open` takes the screenshot and opens the form, `append` gets what was said. */
export function listenVolumeKeys(open: () => Promise<void>, append: (said: string) => void): () => void {
  let release: (() => void) | null = null;
  const press = (): void => {
    let talking = false;
    const opened = open();
    let held = true;
    const timer = setTimeout(() => {
      void opened.then(() => { // the screenshot is taken before the microphone shows
        if (!held || dictationNote() || !microphoneFree()) return;
        talking = true;
        void startDictation(FIELD, undefined, { attach: false });
      });
    }, HOLD_MS);
    release = () => {
      release = null;
      held = false;
      clearTimeout(timer);
      if (!talking) return;
      dropHearLookup(FIELD); // what hears was still being looked up: no microphone opens after the keys are up
      if (dictationStarting.peek() === FIELD) void cancelDictation(); // let go before the microphone was open: nothing was said
      else if (dictating.peek() === FIELD) void fieldTake(FIELD, stopFieldTake(FIELD, append), append);
    };
  };
  const stop = onNative('feedback', (message) => {
    release?.(); // also a press whose release never came
    if (message.down === true) press();
  });
  return () => { stop(); release?.(); };
}
