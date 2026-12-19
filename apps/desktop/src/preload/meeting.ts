// The preload of an agent's hidden meeting window (main/meeting-window.ts): puts meeting-page.ts into the page, and into
// its frames, before the meeting service's own code runs.
// Owns: that hand-over. Never: gives the page anything of Electron or Node.

import { contextBridge } from 'electron';
import { meetingPage } from './meeting-page.ts';

contextBridge.executeInMainWorld({ func: meetingPage, args: [process.argv.includes('--autark-camera')] });
