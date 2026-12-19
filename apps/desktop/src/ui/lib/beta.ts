// "Beta versions" (owner 18.12.2026: one switch for the whole account – every company, PC and phone): the value is
// settings.preferences.betaVersions, the PC's updater follows it there (main/updates). The Android app updates itself, also
// before a page has loaded, so it keeps a copy: page → app {t:'beta', on}, app → page {t:'beta', on} as the answer.
// Where no beta is offered – a Mac, the iPhone app, a plain browser, an older Android app, which never answers – no switch shows.
// Owns: the app's copy and whether this device shows the switch (Settings › About). Never: decides what is a beta or updates.

import { effect, signal } from '@preact/signals';
import { onNative, sendNative } from '../pwa/native-port.ts';
import { bridge, os } from './platform.ts';
import { canEditOwnerSettings } from './session.ts';
import { settings } from './store.ts';

/** True once the Android app said that it follows the switch. */
export const appFollowsBeta = signal(false);

/** Whether Settings › About shows the switch here: this device takes betas and its person may set it. */
export function showsBetaSwitch(): boolean {
  return (bridge ? os === 'windows' || os === 'linux' : appFollowsBeta.value) && canEditOwnerSettings();
}

/** Keeps the app's copy true, from its port on and at every change; a member's page never speaks for the owner's value. */
export function watchBetaVersions(): () => void {
  const tell = (): void => {
    const preferences = settings.value?.preferences;
    if (preferences && canEditOwnerSettings()) sendNative({ t: 'beta', on: preferences.betaVersions === true });
  };
  const offs = [onNative('beta', () => { appFollowsBeta.value = true; }), onNative('port', tell), effect(tell)];
  return () => { for (const off of offs) off(); };
}
