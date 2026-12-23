// The phone's own word on a call's sound (CallSound.java, 22.12.2026): the page sees only that its element plays, the app sees
// whether anyone can hear it – who has the audio focus, the sound mode, the route, the volumes. Its {t:'call.sound', …} goes to
// the PC's log (PHONE_SOUND in calls.voiceEvents), and {t:'call.sound', why} has the app take the call's sound back.
// Owns: those two messages. Never: when they are sent (media-leg.ts), or audio.

import { onNative, sendNative } from '../../pwa/native-port.ts';

export interface PhoneSound {
  /** `fn` gets each state the app says; returns the end of it. */
  watch(fn: (state: Record<string, unknown>) => void): () => void;
  /** The app takes the call's sound back and says how it stands; nothing without the app. */
  mend(why: 'connected' | 'still'): void;
}

export const phoneSound: PhoneSound = {
  watch: (fn) => onNative('call.sound', ({ t: _t, ...state }) => fn(state)),
  mend: (why) => { sendNative({ t: 'call.sound', why }); },
};
