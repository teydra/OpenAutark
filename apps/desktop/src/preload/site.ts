// The preload of the person's website tabs (main/workspace-browser.ts): puts site-passkeys.ts into the page, and into its
// frames, before the site's own code runs.
// Owns: that hand-over. Never: gives a site anything of Electron, Node or Autark.

import { contextBridge } from 'electron';
import { sitePasskeys } from './site-passkeys.ts';

contextBridge.executeInMainWorld({ func: sitePasskeys });
