// What an agent's second screen says (second-screen.ts): the words of its answers, and what its name tells of the company.
// Owns: those. Never: decides which of them applies.

import { createHash } from 'node:crypto';

export const WHERE = 'the agent\'s second screen, not the one the person holds';
export const AGAIN = 'phone.open opens the app again.';
export const SECURE = 'In Secure mode an agent works only on the screen the person holds, where they see it and can stop it.';
export const SECURE_NOW = 'The second screen was closed: the company is in Secure mode now, and there an agent works only on the screen the person holds.';
export const OLD_APP = 'The Autark app on this phone needs its update first: from then on it runs on a second screen too.';
export const DISMISSED = 'The person ended the second screen from its notification. I leave the phone alone for the rest of this turn and tell them what is still open.';
export const NO_ADB = 'A second screen needs ADB to this phone. The person switches on Full access in the settings of the Autark app on the phone (Settings, Meetings), once; then it works from anywhere. This PC has no certain ADB link of its own to it either (USB or wireless debugging).';
export const PROTECTED = 'This app is protected: on a second screen Android shows it black and lets no touch or key into it. phone.ui_tree still reads it; phone.open with screen "main" opens it in front of the person.';

/** What a second screen's name says of the company whose agent works there: a hash of its own of the company key's public half. The Autark app
 *  knows its companies by it (Companies.java bySign; second-screen.test.ts and CompaniesTest.java hold the same example). */
export const companySign = (pub: string): string => createHash('sha256').update(`autark-second-screen|${pub}`).digest('hex').slice(0, 16);
