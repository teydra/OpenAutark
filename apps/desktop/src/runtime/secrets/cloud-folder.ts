// Was a file in a folder that is copied to a cloud (security review 10.12.2026)? An exported password CSV saved there was
// uploaded, and deleting it here only moves the cloud copy to the cloud's own bin – the person has to empty that too.
// Windows: under a folder the OneDrive client names in its variables. macOS: iCloud Drive (~/Library/Mobile Documents),
// or a Desktop or Documents that iCloud syncs. Pure: paths and the one folder look are passed in.
// Owns: this check. Never: reads, writes or deletes a file.

import path from 'node:path';
import type { CloudName } from '../../shared/model/browser-export.ts';

export interface CloudPc {
  platform: NodeJS.Platform;
  home: string;
  env?: Record<string, string | undefined>;
  /** macOS: whether a folder exists (iCloud's own Desktop or Documents says that folder syncs). */
  exists?: (dir: string) => boolean;
}

const ONEDRIVE_VARS = ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial'];

export function cloudFolder(file: string, pc: CloudPc): CloudName | undefined {
  const paths = pc.platform === 'win32' ? path.win32 : path.posix;
  const under = (root: string) => {
    const rest = paths.relative(root, file);
    return rest !== '' && rest !== '..' && !rest.startsWith(`..${paths.sep}`) && !paths.isAbsolute(rest);
  };
  if (pc.platform === 'win32') return ONEDRIVE_VARS.some((name) => { const root = pc.env?.[name]; return Boolean(root) && under(root!); }) ? 'OneDrive' : undefined;
  if (pc.platform !== 'darwin') return undefined;
  const mobile = paths.join(pc.home, 'Library', 'Mobile Documents');
  const synced = (name: string) => under(paths.join(pc.home, name)) && Boolean(pc.exists?.(paths.join(mobile, 'com~apple~CloudDocs', name)));
  return under(mobile) || synced('Desktop') || synced('Documents') ? 'iCloud' : undefined;
}
