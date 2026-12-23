// Which picture of this PC an agent means when it shows something: a whole screen, one app's window by the words of its
// title, or an area in computer.act's pixels. Used by its picture in Autark's calls (picture-window.ts) and by an outside
// meeting's seat (meeting-window.ts).
// Owns: that choice and the area's part of its screen. Never: captures anything (the window that got the source does), or
// imports electron values (desktop.ts injects them).

import type { DesktopCapturerSource, SourcesOptions } from 'electron';
import { WorkforceError } from '../shared/errors.ts';
import type { ScreenRect } from '../shared/api/host-bridge.ts';
import type { PictureCrop, ScreenChoice } from '../shared/model/call-picture.ts';
import type { Placed } from './capture.ts';

export interface CaptureSourceDeps {
  /** Capture.screens(): the displays by number, in computer.act's pixels. */
  screens(): Placed[];
  /** desktopCapturer.getSources */
  getSources(options: SourcesOptions): Promise<DesktopCapturerSource[]>;
}

const SMALLEST = 16;
const refuse = (text: string) => new WorkforceError('bad_request', text);
const rect = ({ x, y, width, height }: ScreenRect) => `${width}×${height} at ${x},${y}`;
const titles = (windows: readonly DesktopCapturerSource[]) => windows.slice(0, 15).map((one) => one.name.slice(0, 60)).join(' | ');

/** The screen an area lies on and the part of its picture to show. An area over an edge is cut there. */
export function cropOf(area: ScreenRect, screens: readonly ScreenRect[]): { screen: number; crop: PictureCrop } {
  const cut = screens.map((screen) => {
    const x = Math.max(area.x, screen.x);
    const y = Math.max(area.y, screen.y);
    return { x, y, width: Math.min(area.x + area.width, screen.x + screen.width) - x, height: Math.min(area.y + area.height, screen.y + screen.height) - y };
  });
  const size = (one: ScreenRect) => (one.width >= SMALLEST && one.height >= SMALLEST ? one.width * one.height : 0);
  const screen = cut.reduce((best, one, index) => (size(one) > size(cut[best]) ? index : best), 0);
  if (!cut[screen] || !size(cut[screen])) throw refuse(`That area is on no screen or smaller than ${SMALLEST} pixels. Screens: ${screens.map((one, index) => `${index}: ${rect(one)}`).join('; ')}.`);
  const whole = screens[screen];
  const part = cut[screen];
  return { screen, crop: { x: (part.x - whole.x) / whole.width, y: (part.y - whole.y) / whole.height, width: part.width / whole.width, height: part.height / whole.height } };
}

/** The screen, window or area an agent named, as this PC can capture it. Words that fit several windows choose none: more than meant would be shown. */
export async function pickSource(deps: CaptureSourceDeps, picture: ScreenChoice): Promise<{ source: DesktopCapturerSource; crop: PictureCrop | null; shown: string }> {
  const thumbnailSize = { width: 0, height: 0 };
  if (picture.window !== undefined) {
    const open = (await deps.getSources({ types: ['window'], thumbnailSize })).filter((one) => one.name.trim());
    const wanted = picture.window.trim().toLowerCase();
    const named = open.filter((one) => one.name.toLowerCase() === wanted);
    const fits = named.length ? named : open.filter((one) => one.name.toLowerCase().includes(wanted));
    const [source] = fits;
    if (wanted && fits.length > 1) throw refuse(`Several open windows have "${picture.window}" in their title: ${titles(fits)}. Name one by more of its title, or give an area of the screen.`);
    if (!wanted || !source) throw refuse(`No open window has "${picture.window}" in its title (a minimized one cannot be shown). Open: ${titles(open) || 'none'}.`);
    return { source, crop: null, shown: `the window "${source.name.slice(0, 80)}"` };
  }
  const screens = deps.screens();
  const part = picture.area ? cropOf(picture.area, screens.map(({ area }) => area)) : null;
  const index = part?.screen ?? picture.screen ?? 0;
  const screen = screens[index];
  if (!screen) throw refuse(`There is no screen ${index} (this PC has ${screens.length}, counted from 0).`);
  const sources = await deps.getSources({ types: ['screen'], thumbnailSize });
  const source = sources.find((one) => one.display_id === String(screen.display.id)) ?? (screens.length === 1 ? sources[0] : undefined);
  if (!source) throw new WorkforceError('unavailable', 'This screen could not be captured.');
  return { source, crop: part?.crop ?? null, shown: `${part ? 'an area of ' : ''}screen ${index}` };
}
