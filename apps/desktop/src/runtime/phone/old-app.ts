// An Autark app on the phone that is older than a step or a key: its refusal in words that say what helps.
// Owns: those sentences, which refusal they stand for, and the packages that app has. Never: hides any other error, or tries another way itself.

import type { PhoneUseOp } from '../../shared/api/methods-phone.ts';
import { WorkforceError } from '../../shared/errors.ts';

/** Autark's own app on the phone, its test build too. */
export const OWN_APP = /^com\.teydralab\.autark\.android(?:\.(?:preview|phonepc))?$/;

export const NEEDS_BUBBLE_APP = 'Seeing and tapping Autark’s bubble needs a newer Autark app on this phone (it updates itself).';
export const NEEDS_RECORD_APP = 'Input recordings and draw need a newer Autark app on this phone (it updates itself).';
export const NEEDS_SHORTCUTS_APP = 'Listing what this phone can open needs a newer Autark app on it (it updates itself).';
export const NEEDS_MOON_APP = 'Moonwalk needs a newer Autark app on this phone (it updates itself). Nothing was touched.';
export const NO_MOON = 'Moonwalk works through the Autark app with phone use on. This phone is reached over ADB only. Nothing was touched.';
/** The first version whose phone app and tools know phone.shortcuts and what it lists. */
export const SHORTCUTS_SINCE = '0.3.76-beta.8';
/** The first version whose phone app and tools know the key show. */
export const SHOW_SINCE = '0.3.76-beta.8';
const NO_SHOW = 'The Autark app on this phone does not know show yet; it needs an app newer than 0.3.76-beta.7. So I press lock, then wakeup: the cover goes, and the person unlocks the phone themselves.';
/** True for every phone that does not know the step: an older app from our site, and the Google Play edition, which never has it. */
export const NEEDS_CODE_APP = 'This version of Autark cannot run code on this phone. The Google Play edition has no code field. Nothing ran.';
/** The first version that has phone.script: an older PC that holds the phone gets no call. The one place that names it. */
export const SCRIPT_SINCE = '0.3.76-beta.8';

/** For a step's catch: an app that does not know `op` yet gives `message`; every other error stays as it is. */
export const tooOldFor = (op: PhoneUseOp, message: string) => (error: unknown): never => {
  if (error instanceof WorkforceError && new RegExp(`^Unknown step ${op}\\b`, 'i').test(error.message)) throw new WorkforceError('unavailable', message);
  throw error;
};

/** For the key show: an app before it answers with the keys it knows. */
export const tooOldForShow = (error: unknown): never => {
  if (error instanceof WorkforceError && error.code === 'bad_request' && /the keys are/.test(error.message)) throw new WorkforceError('unavailable', NO_SHOW);
  throw error;
};
