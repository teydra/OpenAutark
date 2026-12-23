// 22.12.2026 "Agents may work on this phone" (2.1.101; the website's full Android app only): the phone's own switch, one for the
// phone itself and all companies on it, with everything beneath it – its screen and apps, shared files, agents that run on it. The
// app holds the choice and refuses by itself (apps/android AgentsHere); this page shows it and passes the person's taps on, and each
// company's PC is told (RPC phoneUse.agents), so its Devices list says it too. page → app {t:'agentsHere'} (ask), {on}, {screen};
// app → page {t:'agentsHere', on, asks, screen, screenAsks} (replayed), never from the Lite app: no message, no rows.
// Owns: the signal, reading the message, the words of both places. Never: decides whether an agent may (the phone does).

import { signal } from '@preact/signals';
import type { Device } from '../../shared/model/devices.ts';
import { isAndroidApp } from '../pwa/native.ts';
import { onNative, sendNative } from '../pwa/native-port.ts';

const SCREENS = ['on', 'off', 'step'] as const;

export interface PhoneAgentsState {
  on: boolean;
  /** Off because nobody decided yet: an agent that wants the phone shows its person a request there. */
  asks: boolean;
  /** Its screen and apps: 'step' when only Android's own Accessibility switch for Autark is missing. */
  screen: typeof SCREENS[number];
  /** Its screen is off because they never agreed to that: an agent may still ask for it there. */
  screenAsks?: true;
}

/** Null before the app said it, and in an app without the switch. */
export const phoneAgents = signal<PhoneAgentsState | null>(null);
let listening = false;

export function readPhoneAgents(msg: Record<string, unknown>): PhoneAgentsState | null {
  const screen = SCREENS.find((one) => one === msg.screen);
  return typeof msg.on === 'boolean' && screen ? { on: msg.on, asks: !msg.on && msg.asks === true, screen, ...(msg.on && screen === 'off' && msg.screenAsks === true ? { screenAsks: true as const } : {}) } : null;
}

export function usePhoneAgents(): PhoneAgentsState | null {
  if (!isAndroidApp()) return null;
  if (!listening) {
    listening = true;
    onNative('agentsHere', (msg) => { const state = readPhoneAgents(msg); if (state) phoneAgents.value = state; });
    sendNative({ t: 'agentsHere' });
  }
  return phoneAgents.value;
}

/** The person's tap; the app answers with its new state. False without a port. */
export const letAgentsWork = (on: boolean): boolean => sendNative({ t: 'agentsHere', on });
export const letAgentsUseScreen = (on: boolean): boolean => sendNative({ t: 'agentsHere', screen: on });

/** The line under the switch. `runs`: agents run on this phone (the row below), which counts as much as its screen. `own`: the company on the screen lives here and runs either way. */
export function agentsHint(state: PhoneAgentsState, runs: boolean, own = false): string {
  if (state.asks) return 'Off. An agent that wants to use this phone has to ask you here first.';
  if (!state.on && own) return 'Off. No agent can see or tap anything on this phone. This company lives here, so its agents still work inside Autark.';
  if (!state.on) return 'Off. No agent can see, tap or run anything on this phone, whatever your PC says.';
  return state.screen === 'on' || runs ? 'On for what is on below, in all your companies on this phone.' : 'On, but nothing below is on yet.';
}

export function screenHint(state: PhoneAgentsState): string {
  if (state.screenAsks) return 'Off. An agent that wants to see the screen, tap and type has to ask you here first.';
  if (state.screen === 'step') return 'One step is left: turn on Autark in Android’s Accessibility settings.';
  return state.screen === 'on' ? 'Agents can see the screen, tap and type. A bubble shows it, and its ✕ ends it.' : 'Agents can see the screen, tap and type';
}

type Listed = Pick<Device, 'id' | 'kind' | 'caps' | 'commOnly'>;

/** The switch for this device is on the phone, not in this list: a phone that says so itself, and the PC inside one unless an "Agents off" of this list still holds it. */
export function switchedOnPhone(device: Listed, all: ReadonlyArray<Pick<Device, 'caps'>>): boolean {
  if (device.kind === 'phone') return all.some((entry) => entry.caps.switchPhones?.includes(device.id));
  return Boolean(device.caps.onPhone) && device.commOnly !== true;
}

/** Where that is changed; "Agents off" when it is off there. Not off says no more than that: what is on beneath it, only the phone knows. */
export function phoneSwitchHint(device: Pick<Device, 'kind' | 'commOnly'>): string {
  if (device.kind !== 'phone') return 'Turned on and off on the phone';
  return device.commOnly ? 'Agents off – change it on the phone' : 'What agents may do on it is set on the phone';
}
