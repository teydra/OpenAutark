// Where Settings is open: in the PC's own window, or away from it – on a phone or in a browser that uses that PC. settings.json
// lives on the PC, so everything in it that counts for one device (shared/model/settings-scope.ts 'device', 'here') is the PC's;
// what a phone or browser keeps for itself is never in there. Away from the PC its settings therefore stand apart, under
// "Your PC" (sections.ts), and their texts name it so.
// Owns: the place and the words for it. Never: reads a setting or decides who may change one (session.ts).

import { isMobile, platform } from '../lib/platform.ts';
import { isPhoneApp } from '../pwa/native.ts';

export type SettingsPlace = 'pc' | 'away';
export const PLACE: SettingsPlace = platform === 'desktop' ? 'pc' : 'away';

/** The PC in a sentence, seen from here. */
export const thePc = PLACE === 'pc' ? 'this PC' : 'your PC';
/** Where the PC is, as one word seen from here: "here" in its own window, "there" on a phone or in a browser. */
export const pcThere = PLACE === 'pc' ? 'here' : 'there';
/** The PC as a title, seen from here: "This PC – Studio", on a phone "Your PC – Studio". */
export const pcTitle = (name?: string, place: SettingsPlace = PLACE): string => `${place === 'pc' ? 'This' : 'Your'} PC${name ? ` – ${name}` : ''}`;
/** The phone or browser Settings is open on, where it is not the PC. */
export const hereTitle = (): string => (isMobile.value || isPhoneApp() ? 'This phone' : 'This browser');
