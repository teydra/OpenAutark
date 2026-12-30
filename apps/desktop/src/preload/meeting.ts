// The preload of an agent's hidden meeting window (main/meeting-window.ts): puts meeting-page.ts into the page, and into
// its frames, before the meeting service's own code runs. site-passkeys.ts goes with it: nobody sees this window, so no page
// in it may open the system's passkey window by itself.
// Owns: that hand-over. Never: gives the page anything of Electron or Node.

import { contextBridge } from 'electron';
import { pictureMix } from '../shared/media/picture-mix.ts';
import { meetingPage } from './meeting-page.ts';
import { sitePasskeys } from './site-passkeys.ts';

const pictures = process.argv.includes('--autark-pictures');
if (pictures) contextBridge.executeInMainWorld({ func: pictureMix });
contextBridge.executeInMainWorld({ func: meetingPage, args: [process.argv.includes('--autark-camera'), pictures] });
contextBridge.executeInMainWorld({ func: sitePasskeys });
