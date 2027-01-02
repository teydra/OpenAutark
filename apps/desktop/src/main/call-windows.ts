// The hidden windows of a call, as desktop.ts opens them: the seat in another service's meeting (meeting-window.ts) and what an
// agent shows of itself in the call (picture-window.ts). Both capture this PC's screens through the same sources.
// Owns: their making and their end. Never: what they do.

import { readFileSync } from 'node:fs';
import type { AppPaths } from './app-paths.ts';
import type { CaptureSourceDeps } from './capture-source.ts';
import type { ElectronAnalyzerDeps } from './media-analyzer-window.ts';
import { MeetingWindows } from './meeting-window.ts';
import { PictureWindows } from './picture-window.ts';

export function callWindows(deps: ElectronAnalyzerDeps & CaptureSourceDeps, paths: Pick<AppPaths, 'meetingPreload' | 'bridgePage' | 'picturePage' | 'seatPage'>) {
  const meetings = new MeetingWindows({ ...deps, preload: paths.meetingPreload, bridgeScript: () => readFileSync(paths.bridgePage, 'utf8'), seatScript: () => readFileSync(paths.seatPage, 'utf8'), platform: process.platform }); // 19.12.2026
  const pictures = new PictureWindows({ ...deps, pictureScript: () => readFileSync(paths.picturePage, 'utf8') }); // 22.12.2026
  const asks: { meeting: MeetingWindows['ask']; picture: PictureWindows['ask'] } = { meeting: (ask) => meetings.ask(ask), picture: (ask) => pictures.ask(ask) };
  return {
    asks,
    /** The runtime exited: nobody can stop or steer what is shown any more. */
    endPictures: () => pictures.dispose(),
    dispose(): void { meetings.dispose(); pictures.dispose(); },
  };
}
