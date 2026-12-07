// Calls rebuilt (P3 Android, 07.12.2026, owner: "speaker, earpiece or Bluetooth – one tap in the call"): where the call
// sounds on the Android phone. The app's port (pwa/native-port.ts) answers {t:'call.audioRoutes'} with
// {t:'call.audioRoutes', routes: ['earpiece'|'speaker'|'bluetooth'…], current, error?}, switches on
// {t:'call.audioRoute', route} and answers with the same message, and sends it again when a headset comes or goes;
// its 'status' says audioRoute:true where it can. The in-call screen's audio picker (AudioPicker.tsx) shows the routes
// as "Sound from" and the Audio control names the current one. A web view without the app, or an older app, offers
// none of this (the page cannot route audio itself).
// Owns: the routes signal, the asks over the port and their words. Never: routes audio itself or keeps a choice.

import { signal } from '@preact/signals';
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

/** The Audio control's word: the current route on the phone, else "Audio". */
export function audioControlLabel(routes: PhoneRoutes | null): string {
  return routes?.current ? routeLabel(routes.current) : 'Audio';
}

let listening = false;

/** Asks the app for its routes (and listens for every later answer) – nothing where the app cannot route. */
export function askPhoneRoutes(): boolean {
  if (!nativeCan('audioRoute')) return false;
  if (!listening) {
    listening = true;
    onNative('call.audioRoutes', (msg) => { const next = readRoutes(msg); if (next) phoneRoutes.value = next; });
  }
  return sendNative({ t: 'call.audioRoutes' });
}

/** Switches the call's sound to `route`; the app answers with the routes as they are then. */
export function setPhoneRoute(route: string): boolean {
  return nativeCan('audioRoute') && sendNative({ t: 'call.audioRoute', route });
}
