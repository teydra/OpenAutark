// Desktop half of the repair actions. Owns: Downloads and relaunching the same company.
import path from 'node:path';
import { app } from 'electron';
import { WorkforceError } from '../shared/errors.ts';
import { appCommand, companyArgs } from './companies.ts';
import type { HostServicesDeps } from './host-services.ts';
import { FRESH_FLAG, stageFreshStart } from './old-profile.ts';

export function wireRepair(dataDir: string, company: string | null, testData: string | null, updating: () => boolean): Pick<HostServicesDeps, 'repairFresh' | 'repairDownloads'> {
  let planned = false;
  return {
    repairDownloads: () => testData ? path.resolve(`${testData}-downloads`) : app.getPath('downloads'),
    repairFresh: schema => {
      if (planned || updating()) throw new WorkforceError('conflict', 'Autark is already restarting.');
      try {
        const token = stageFreshStart(dataDir, app.getVersion(), schema);
        // Preserve the keyring backend the user chose for this launch; do not carry
        // '--launcher', update flags or other one-time commands into a fresh profile.
        const passwordStore = app.commandLine.getSwitchValue('password-store');
        const startup = [
          ...(passwordStore ? [`--password-store=${passwordStore}`] : []),
          ...(app.commandLine.hasSwitch('no-sandbox') ? ['--no-sandbox'] : []),
        ];
        const [execPath, args] = appCommand([...startup, ...companyArgs(company), `${FRESH_FLAG}${token}`], {
          execPath: process.execPath, appImage: process.env.APPIMAGE, defaultApp: process.defaultApp, argv: process.argv,
        });
        app.relaunch({ execPath, args });
        planned = true;
        // Let the RPC answer reach the window, then use the normal drain and quit.
        setTimeout(() => app.quit(), 150);
      } catch {
        throw new WorkforceError('conflict', 'Could not prepare to start fresh. Your data folder was not moved.');
      }
    },
  };
}
