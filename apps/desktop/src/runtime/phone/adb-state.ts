// Owns: interpreting the read-only ADB window and power dumps (which aren't a public API).
// Never: treats an unknown keyguard or power state as unlocked.
import type { PhoneApp, PhoneState } from './driver.ts';

/** The person's own screen (display 0) in `dumpsys window displays`. Android lists the displays in no fixed order: with an
 *  agent at work on a second screen (second-screen.ts), that one can stand first, and its app was taken for the one in
 *  front of the person (seen on Android 14 and 16, 22 Dec 2026). A dump without display headers counts whole. */
const ownScreen = (dump: string): string => {
  const parts = dump.split(/^(?=\s*Display: mDisplayId=\d+\b)/m);
  return parts.length < 2 ? dump : parts.find((part) => /^\s*Display: mDisplayId=0\b/.test(part)) ?? '';
};
const focusOf = (dump: string): string => /^\s*mCurrentFocus=(Window[^\r\n]+)/m.exec(ownScreen(dump))?.[1] ?? '';
const packageOf = (focus: string): string | undefined => /\bu\d+\s+([A-Za-z0-9_.]+)\//.exec(focus)?.[1];

/** The app in front for the security gate: the focus line, then the default home activity (`cmd package resolve-activity
 *  --brief`, "pkg/.Activity"; Android's own chooser, package "android", means no default home). */
export function parseFrontApp(dump: string): PhoneApp | undefined {
  const pkg = packageOf(focusOf(dump));
  if (!pkg) return undefined;
  const home = /^([A-Za-z][A-Za-z0-9_.]*)\/\S+\s*$/m.exec(dump)?.[1];
  return { pkg, ...(home === pkg && home !== 'android' ? { home: true as const } : {}) };
}

export function parseAdbState(serial: string, dump: string): PhoneState | undefined {
  const power = /\bmWakefulness=(Awake|Asleep|Dreaming|Dozing)\b/.exec(dump)?.[1];
  const [policy, windows = policy] = dump.split('\nAutarkWindowFocus:\n');
  // AOSP places showing= as the first field of KeyguardServiceDelegate in dumpsys window policy.
  const delegate = /\bKeyguardServiceDelegate\s*:?[^\S\r\n]*\r?\n[\t ]+showing=(true|false)\b/.exec(policy)?.[1];
  const keyguards = [...policy.matchAll(/\b(?:mDreamingLockscreen|isKeyguardShowing|mShowingLockscreen|mKeyguardShowing|mKeyguardShowingAndNotOccluded)=(true|false)\b/g)];
  // Neither a false dream flag nor a false 'showing and not occluded' rules out the keyguard.
  const seen = keyguards.filter(([field, value]) => !/^(?:mDreamingLockscreen|mKeyguardShowingAndNotOccluded)=/.test(field) || value === 'true');
  if (!power || (!delegate && !seen.length)) return undefined;
  const focus = /^\s*mCurrentFocus=([^\r\n]+)/m.exec(ownScreen(windows))?.[1] ?? '';
  const pkg = /\bu\d+\s+([A-Za-z0-9_.]+)\//.exec(focus)?.[1];
  // Power says Awake as soon as one display is on, so also while the agent works on a second screen beside a dark
  // phone; the keyguard's own field follows the person's screen alone.
  const ownDark = /^\s*Display: mDisplayId=[1-9]/m.test(windows) && /\binteractiveState=INTERACTIVE_STATE_(?:SLEEP|GOING_TO_SLEEP)\b/.test(policy);
  return { serial, interactive: power === 'Awake' && !ownDark, locked: delegate === 'true' || seen.some(([, value]) => value === 'true'),
    biometric: /\bBiometricPrompt\b/i.test(focus) || pkg === 'com.samsung.android.biometrics.app.setting',
    ...(pkg ? { front: { pkg } } : {}) };
}
