// The packaged helper sees the key bytes; Node receives only a status.
// Owns: launching the signed migration helper and interpreting its status. Never sees a password.
import { spawnSync } from '../host/child-process.ts';
import path from 'node:path';
import { appBundleOf, RELEASE_SIGNING_REQUIREMENT } from './updates/mac-self-update.ts';

export function copyMacKeyring(appRoot: string, executable: string): 'copied' | 'unavailable' | 'denied' {
  const bundle = appBundleOf(executable);
  if (!bundle || path.basename(appRoot) !== 'app.asar') return 'unavailable';
  const options = { stdio: 'ignore' as const, killSignal: 'SIGKILL' as const };
  // Only install an access rule for the stable Developer ID identity, never an ad-hoc build.
  const signature = spawnSync('/usr/bin/codesign', ['--verify', '--strict',
    '--test-requirement', '=' + RELEASE_SIGNING_REQUIREMENT, bundle], { ...options, timeout: 15_000 });
  if (signature.status !== 0) return 'unavailable';
  const helper = path.join(path.dirname(appRoot), 'app.asar.unpacked', 'resources', 'computer', 'darwin', 'autark-mac-helper');
  // Two macOS dialogs with a password: a real person needs minutes (the real-Mac test with 120 s failed when the clicks were slow).
  const copy = spawnSync(helper, ['--copy-autark-keyring'], { ...options, timeout: 300_000 });
  if (copy.error && (copy.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') return 'denied';
  return copy.status === 0 ? 'copied' : copy.status === 2 ? 'denied' : 'unavailable';
}
