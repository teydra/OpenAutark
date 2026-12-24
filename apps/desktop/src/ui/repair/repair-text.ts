// Wording of the start notice (23.10.2026; one notice without buttons since 20.12.2026, D2), pure so tests can check it:
// a title and one or two plain sentences per start problem that say what waits on the PC and that the next start tries
// again by itself. Data the update could not carry never lands here: it is kept aside and the Manager gets a task.
// Owns: the texts. Never: renders or calls the runtime (RepairScreen.tsx does).

import type { StartProblem } from '../../shared/model/repair.ts';

export interface ProblemText { title: string; body: string[] }

/** The small Help link of the keyring notice: the README says how to get an unlocked keyring on Linux. */
export const KEYRING_HELP_URL = 'https://github.com/teydra/OpenAutark#installing';

const AGAIN = 'Close Autark and open it again – it tries again on its own. Nothing was deleted.';

export function problemText(problem: StartProblem, linux = false): ProblemText {
  switch (problem.code) {
    case 'backup_failed':
      return { title: 'Autark needs more free disk space', body: ['Autark copies your data before it updates it, and there is not enough room for that copy. Your data was not changed.', `Free some disk space. ${AGAIN}`] };
    case 'backup_not_opened':
      return { title: 'Autark could not open this backup', body: ['Your other companies and the backup were not changed.', 'Check that the backup folder is still there and that there is enough free disk space, then close Autark and open this company again. Or import another backup.'] };
    case 'device_key_unavailable':
      return {
        title: 'Autark could not open this device’s identity key',
        body: [
          'Open Autark under the original account with its secure storage unlocked. This key cannot be re-entered like a password.',
          ...(linux ? ['Set up under KDE? Start Autark in KDE again.'] : []),
        ],
      };
    case 'keyring_unavailable':
      return {
        title: 'Autark can’t open your computer’s password store',
        body: ['Autark keeps your saved logins and keys there, so it needs one to start. It hasn’t opened your data.', 'If you’ve used Autark before, unlock the same keyring. For a new setup, enable GNOME Keyring or KWallet, then open Autark again.'],
      };
    case 'keyring_locked':
      return { title: 'Autark is waiting for your password', body: ['Follow the instructions in your computer’s password window.', 'Autark opens on its own once your password store is ready.'] };
    case 'crash_loop':
      return { title: 'Autark stopped while starting', body: [`It stopped ${problem.attempts ?? 'several'} times in a row before it was ready. It starts again by itself in two minutes.`, 'Nothing was deleted.'] };
    default:
      return { title: 'Autark could not open your company this time', body: [AGAIN] };
  }
}
