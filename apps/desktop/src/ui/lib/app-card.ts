// What the phone app itself holds of the company in front: its name, the person's name and both small pictures (its company
// list, pwa/phone-companies.ts). They stand in while the page does not know the profile yet or a picture did not load
// (lib/avatar.tsx) – never for someone whose profile says there is no picture.
// Owns: that one signal. Never: asks the app or a PC.

import { signal } from '@preact/signals';

export interface AppCard { name?: string; person?: string; avatar?: string; logo?: string }

/** Null outside a phone app and until its list came. */
export const appCard = signal<AppCard | null>(null);
