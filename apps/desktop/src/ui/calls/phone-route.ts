// Calls rebuilt (P3 Android, 07.12.2026, owner: "speaker, earpiece or Bluetooth – one tap in the call"): where the call
// sounds on the Android phone. The app's port (pwa/native-port.ts) answers {t:'call.audioRoutes'} with
// {t:'call.audioRoutes', routes: ['earpiece'|'speaker'|'bluetooth'…], current, error?}, switches on
// {t:'call.audioRoute', route} and answers with the same message, and sends it again when a headset comes or goes;
// its 'status' says audioRoute:true where it can. 09.12.2026 (owner: "a quick tap for the speaker, not a menu"): the in-call
// screen's sound button showed the current route and one tap went to the next (nextRoute, today the meeting's button); the pre-call sheet's
// picker (AudioPicker.tsx) still lists them as "Sound from". 23.12.2026 (2.1.195): the in-call screen has a Speaker button, on or off (speakerButton). A web view without the app, or an older app, offers
// none of this (the page cannot route audio itself).
// Owns: the routes signal, the asks over the port and their words. Never: routes audio itself or keeps a choice.

import { signal } from '@preact/signals';
import { toastError } from '../lib/toasts.ts';
import { microphoneChanged } from '../chat/call/call-sound.ts';
import { nativeCan, onNative, sendNative } from '../pwa/native-port.ts';

export interface PhoneRoutes { routes: string[]; current?: string; error?: string }

/** The phone's routes as the app last said them; null until it did (or where it cannot). */
export const phoneRoutes = signal<PhoneRoutes | null>(null);

const WORDS: Record<string, string> = { earpiece: 'Phone', speaker: 'Speaker', bluetooth: 'Bluetooth' };

/** "Phone" (earpiece), "Speaker", "Bluetooth"; another route by its own name. */
export function routeLabel(route: string): string {
  return WORDS[route] ?? route.charAt(0).toUpperCase() + route.slice(1);
}

/** The app's message as routes, or null when it is none (a wrong shape is ignored, never shown). */
export function readRoutes(msg: Record<string, unknown>): PhoneRoutes | null {
  if (!Array.isArray(msg.routes)) return null;
  const routes = msg.routes.filter((route): route is string => typeof route === 'string' && route.length > 0);
  return {
    routes,
    ...(typeof msg.current === 'string' && msg.current ? { current: msg.current } : {}),
    ...(typeof msg.error === 'string' && msg.error ? { error: msg.error } : {}),
  };
}

/** The Audio control's word: the current route on the phone, else "Audio"; `beside` the Speaker button, which says speaker or not itself, only Bluetooth. */
export function audioControlLabel(routes: PhoneRoutes | null, beside = false): string {
  if (beside && routes?.current !== 'bluetooth') return 'Audio';
  return routes?.current ? routeLabel(routes.current) : 'Audio';
}

/**
 * The route one tap on the call's sound button goes to: the next of the phone's routes after the current one, in the app's order
 * (phone → speaker → Bluetooth when it is connected → phone). Null where there is nothing to switch to (one route, or none known).
 */
export function nextRoute(routes: PhoneRoutes | null): string | null {
  if (!routes || routes.routes.length < 2) return null;
  const at = routes.current ? routes.routes.indexOf(routes.current) : -1;
  return routes.routes[(at + 1) % routes.routes.length] ?? null;
}

/**
 * The call's Speaker button: is the loudspeaker on, and where one tap goes – to it, or from it to the headset that is there, else to the
 * phone's earpiece. Null where there is nothing to switch (no loudspeaker, or nothing else).
 */
export function speakerButton(routes: PhoneRoutes | null): { on: boolean; to: string } | null {
  if (!routes?.routes.includes('speaker')) return null;
  const quiet = routes.routes.includes('bluetooth') ? 'bluetooth' : routes.routes.find((route) => route !== 'speaker');
  if (!quiet) return null;
  return routes.current === 'speaker' ? { on: true, to: quiet } : { on: false, to: 'speaker' };
}

/** The sound button's word: where one more tap sends the sound ("Speaker" while on the phone), for the screen reader and the tooltip. */
export function routeToggleHint(routes: PhoneRoutes | null): string {
  const next = nextRoute(routes);
  return next ? `Sound: ${routeLabel(routes?.current ?? 'earpiece')} – tap for ${routeLabel(next)}` : 'Sound';
}

/** From the phone to a headset or back is another microphone; earpiece and loudspeaker share the phone's own. */
function otherMicrophone(from: string | undefined, to: string | undefined): boolean {
  const own = (route: string) => route === 'earpiece' || route === 'speaker';
  return !!from && !!to && from !== to && !(own(from) && own(to));
}

let listening = false;

/** Asks the app for its routes (and listens for every later answer) – nothing where the app cannot route. */
export function askPhoneRoutes(): boolean {
  if (!nativeCan('audioRoute')) return false;
  if (!listening) {
    listening = true;
    onNative('call.audioRoutes', (msg) => {
      const next = readRoutes(msg);
      if (!next) return;
      if (otherMicrophone(phoneRoutes.peek()?.current, next.current)) microphoneChanged();
      phoneRoutes.value = next;
      if (next.error) toastError(next.error, 'Sound not switched'); // a tap Android refused, for a meeting; the call screen lies over the status lines on a phone and says it itself (InCall)
    });
  }
  return sendNative({ t: 'call.audioRoutes' });
}

/** Switches the call's sound to `route`; the app answers with the routes as they are then. */
export function setPhoneRoute(route: string): boolean {
  return nativeCan('audioRoute') && sendNative({ t: 'call.audioRoute', route });
}
