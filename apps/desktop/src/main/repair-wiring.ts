// Desktop half of the repair actions. Owns: Downloads (and Documents, for a browser's password export) and relaunching the same company (start fresh, bring back old data, and Try again without a
// keyring: Chromium keeps its keyring answer for the life of the app process, so only a new process checks again).
import path from 'node:path';
import { app } from 'electron';
import { WorkforceError } from '../shared/errors.ts';
import { startAfterQuit } from './app-relaunch.ts';
import { appCommand, companyArgs } from './companies.ts';
import type { HostServicesDeps } from './host-services.ts';
import { FRESH_FLAG, stageFreshStart, stageBringBack } from './old-profile.ts';
import { keyringStillClosed } from './linux-keyring.ts';

export function wireRepair(dataDir: string, company: string | null, testData: string | null, updating: () => boolean): Pick<HostServicesDeps, 'repairFresh' | 'repairBringBack' | 'repairDownloads' | 'userFolders' | 'repairRelaunch' | 'keyringStillClosed'> {
  let planned = false;
  const assertFree = () => { if (planned || updating()) throw new WorkforceError('conflict', 'Autark is already restarting.'); };
  const relaunch = (extra: string[]) => {
    // Pass on this launch's keyring backend (the person's switch, or the one linux-keyring.ts added); do not carry
    // '--launcher', update flags or other one-time commands into the new process.
    const passwordStore = app.commandLine.getSwitchValue('password-store');
    const startup = [
      ...(passwordStore ? [`--password-store=${passwordStore}`] : []),
      ...(app.commandLine.hasSwitch('no-sandbox') ? ['--no-sandbox'] : []),
    ];
    const [execPath, args] = appCommand([...startup, ...companyArgs(company), ...extra], {
      execPath: process.execPath, appImage: process.env.APPIMAGE, defaultApp: process.defaultApp, argv: process.argv,
    });
    startAfterQuit({ platform: process.platform, pid: process.pid, execPath, args, appImage: process.env.APPIMAGE }, options => app.relaunch(options));
    planned = true;
    // Let the RPC answer reach the window, then use the normal drain and quit.
    setTimeout(() => app.quit(), 150);
  };
  return {
    ...(process.platform === 'linux' ? { keyringStillClosed: () => keyringStillClosed() } : {}),
    repairDownloads: () => testData ? path.resolve(`${testData}-downloads`) : app.getPath('downloads'),
    userFolders: () => testData
      ? { downloads: path.resolve(`${testData}-downloads`), documents: path.resolve(`${testData}-documents`), desktop: path.resolve(`${testData}-desktop`) }
      : { downloads: app.getPath('downloads'), documents: app.getPath('documents'), desktop: app.getPath('desktop'), more: (['music', 'pictures', 'videos', 'home'] as const).map(name => app.getPath(name)) },
    repairFresh: schema => {
      assertFree();
      try {
        relaunch([`${FRESH_FLAG}${stageFreshStart(dataDir, app.getVersion(), schema)}`]);
      } catch {
        throw new WorkforceError('conflict', 'Could not prepare to start fresh. Your data folder was not moved.');
      }
    },
    repairBringBack: appSchema => {
      assertFree();
      try {
        relaunch([`${FRESH_FLAG}${stageBringBack(dataDir, app.getVersion(), appSchema)}`]);
      } catch {
        throw new WorkforceError('conflict', 'Could not prepare to bring back your old data. Nothing was moved.');
      }
    },
    repairRelaunch: () => {
      assertFree();
      relaunch([]);
    },
  };
}
