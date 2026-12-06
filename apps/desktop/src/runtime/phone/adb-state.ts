// Owns: interpreting the read-only ADB window and power dumps (which aren't a public API).
// Never: treats an unknown keyguard or power state as unlocked.
import type { PhoneState } from './driver.ts';

export function parseAdbState(serial: string, dump: string): PhoneState | undefined {
  const power = /\bmWakefulness=(Awake|Asleep|Dreaming|Dozing)\b/.exec(dump)?.[1];
  const [policy, windows = policy] = dump.split('\nAutarkWindowFocus:\n');
  // AOSP places showing= as the first field of KeyguardServiceDelegate in dumpsys window policy.
  const delegate = /\bKeyguardServiceDelegate\s*:?[^\S\r\n]*\r?\n[\t ]+showing=(true|false)\b/.exec(policy)?.[1];
  const keyguards = [...policy.matchAll(/\b(?:mDreamingLockscreen|isKeyguardShowing|mShowingLockscreen|mKeyguardShowing|mKeyguardShowingAndNotOccluded)=(true|false)\b/g)];
  // Neither a false dream flag nor a false 'showing and not occluded' rules out the keyguard.
  const seen = keyguards.filter(([field, value]) => !/^(?:mDreamingLockscreen|mKeyguardShowingAndNotOccluded)=/.test(field) || value === 'true');
  if (!power || (!delegate && !seen.length)) return undefined;
  const focus = /^\s*mCurrentFocus=([^\r\n]+)/m.exec(windows)?.[1] ?? '';
  const pkg = /\bu\d+\s+([A-Za-z0-9_.]+)\//.exec(focus)?.[1];
  return { serial, interactive: power === 'Awake', locked: delegate === 'true' || seen.some(([, value]) => value === 'true'),
    biometric: /\bBiometricPrompt\b/i.test(focus) || pkg === 'com.samsung.android.biometrics.app.setting',
    ...(pkg ? { front: { pkg } } : {}) };
}
