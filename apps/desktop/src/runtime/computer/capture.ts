// Screen images for computer use: from the Windows helper (GDI capture, downscaled JPEG, same
// physical coordinate space as UIA and SendInput – also on headless PCs) or from the host
// (Electron capture; PNGs are downscaled here without native image libraries). Either way the geometry
// is the real screen rectangle of the picture, also for a screen that does not start at 0,0.
// Owns: the Screenshot shape, both capture paths and the geometry they report.
// Never: decides when to capture (service.ts) or keeps images.

import type { Host } from '../host.ts';
import type { ScreenArea } from '../../shared/api/host-bridge.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { SECRET_LABEL } from '../../shared/secrets/secret-places.ts';
import type { Rect, ShotGeometry } from './geometry.ts';
import type { HelperClient } from './helper.ts';
import { isPng, pngSize, shrinkPng } from './png.ts';

export interface Screenshot extends ShotGeometry {
  data: Uint8Array;
  mime: string;
  source: 'helper' | 'host';
  at: number;
  ocr?: Array<{ text: string; rect: [number, number, number, number] }>;
  /** B-080: a window picture of a window that is behind another one or off the screen (it draws itself; a click by coordinates hits what is in front). */
  covered?: boolean;
  /** A window picture the window did not draw itself (PrintWindow failed): a copy of the screen at its place, where a window in front would show. */
  fromScreen?: boolean;
  /** Host captures on a PC with several screens: all of them (by number) and which one the picture shows. */
  screens?: ScreenArea[];
  shown?: number | 'all';
}

export interface HelperShotInput {
  display?: number | 'all';
  window?: number;
  region?: Rect;
  maxEdge: number;
  quality?: number;
  /** Default jpeg (cheap for the model); png keeps small text exact – computer.screenshot saveTo asks for it. */
  format?: 'png' | 'jpeg';
  ocr?: boolean;
  signal?: AbortSignal;
}

/** Screenshot through the helper; `ocr` adds recognised text lines in screen coordinates. */
export async function helperShot(helper: HelperClient, input: HelperShotInput, at: number): Promise<Screenshot> {
  const target = { screen: input.display, hwnd: input.window, region: input.region };
  const quality = Math.min(95, Math.max(30, Math.round(input.quality ?? 70)));
  const result = await helper.call<{ data: string; mime?: string; width: number; height: number; x: number; y: number; srcWidth: number; covered?: boolean; fromScreen?: boolean }>('screenshot', {
    ...target, maxEdge: input.maxEdge, quality, format: input.format ?? 'jpeg', secretLabel: SECRET_LABEL.source, // 22.11.2026: card, code and password fields painted black
  }, { signal: input.signal });
  const shot: Screenshot = {
    data: new Uint8Array(Buffer.from(String(result.data ?? ''), 'base64')),
    mime: result.mime ?? (input.format === 'png' ? 'image/png' : 'image/jpeg'),
    width: result.width,
    height: result.height,
    origin: { x: result.x ?? 0, y: result.y ?? 0 },
    scale: result.srcWidth && result.width ? result.srcWidth / result.width : 1,
    source: 'helper',
    at,
    ...(result.covered === true ? { covered: true } : {}),
    ...(result.fromScreen === true ? { fromScreen: true } : {}),
  };
  if (input.ocr) {
    const ocr = await helper.call<{ lines?: Array<{ text?: string; rect?: number[] }> }>('ocr', target, { signal: input.signal });
    shot.ocr = (ocr?.lines ?? [])
      .filter((line) => typeof line.text === 'string' && Array.isArray(line.rect) && line.rect.length === 4)
      .map((line) => ({ text: line.text!, rect: line.rect as [number, number, number, number] }));
  }
  return shot;
}

/**
 * Screenshot of a screen (or 'all') through the host. PNG (default) is downscaled to `maxEdge` here;
 * 'jpeg' is passed through as the host encoded it (previews – cheap, full size).
 */
export async function hostShot(host: Host, display: number | 'all' | undefined, maxEdge: number, at: number, format: 'png' | 'jpeg' = 'png'): Promise<Screenshot> {
  const capture = host.capture;
  if (!capture) throw new WorkforceError('unavailable', 'This PC has no screen to capture (headless runtime).');
  const shown = display ?? 0;
  const raw = await capture.screenshot({ display: shown }, format, shown === 'all' ? maxEdge : undefined);
  let data = raw.data instanceof Uint8Array ? raw.data : new Uint8Array(raw.data);
  let { width, height, mime } = raw;
  let scale = 1;
  if (mime === 'image/png' || isPng(data)) {
    const small = shrinkPng(data, maxEdge);
    const size = pngSize(small.data);
    ({ data, scale } = small);
    [width, height, mime] = [size?.width ?? width, size?.height ?? height, 'image/png'];
  }
  return {
    data, mime, width, height, source: 'host', at,
    origin: { x: raw.area?.x ?? 0, y: raw.area?.y ?? 0 },
    scale: raw.area && width ? raw.area.width / width : scale, // screen pixels per image pixel, whatever size the capture came in
    ...(raw.screens && raw.screens.length > 1 ? { screens: raw.screens, shown } : {}),
  };
}
