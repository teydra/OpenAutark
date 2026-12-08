// Screen and window capture for the runtime (computer use) and the renderer (feedback screenshots).
// Displays are full resolution (physical pixels via desktopCapturer thumbnails); the app window via
// webContents.capturePage. B-055: the feedback shot
// (windowDataUrl) shows what the person sees – the page plus the visible native views over it (the
// side browser's tab: a WebContentsView the page's own capture leaves out), copied into the page's
// bitmap at their bounds (blit, windowLayers).
// Owns: display listing, source ↔ display matching, PNG/JPEG encoding, compositing the window shot,
// and where each screen lies in the pixels computer.click takes (screens()). A screen's number is the
// computer-use helpers' (primary first, then left to right, top to bottom). 08.12.2026: a screen picture
// names the rectangle it shows – one of three screens read as if at 0,0, so every click landed elsewhere.
// Never: records video, keeps images, or imports electron (objects injected).

import { WorkforceError } from '../shared/errors.ts';
import type { ScreenArea, ScreenRect } from '../shared/api/host-bridge.ts';

export interface ImageLike {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
  toPNG(): Uint8Array;
  toJPEG(quality: number): Uint8Array;
  toDataURL(): string;
  /** Raw pixels, 4 bytes each, rows packed (nativeImage.toBitmap). */
  toBitmap?(): Uint8Array;
  resize?(options: { width: number; height: number }): ImageLike;
}

export interface LayerRect { x: number; y: number; width: number; height: number }

/** The app window's visible native views over its page (DIP bounds) and the page's width in DIP. */
export interface WindowLayers {
  width: number;
  views: Array<{ bounds: LayerRect; capturePage(): Promise<ImageLike> }>;
}

/** The structural part of a BrowserWindow that windowLayers reads (no electron import here). */
export interface LayeredWindow {
  isDestroyed(): boolean;
  getContentBounds(): LayerRect;
  webContents: { id: number };
  contentView: { children: readonly unknown[] };
}

interface ViewLike {
  getVisible?(): boolean;
  getBounds(): LayerRect;
  webContents: { id: number; isDestroyed(): boolean; capturePage(): Promise<ImageLike> };
}

const isWebView = (view: unknown): view is ViewLike =>
  typeof view === 'object' && view !== null && 'webContents' in view && typeof (view as ViewLike).getBounds === 'function';

/** The window's visible web views besides its own page (the side browser's shown tab), in stacking order. */
export function windowLayers(window: LayeredWindow | null): WindowLayers | null {
  if (!window || window.isDestroyed()) return null;
  const views = window.contentView.children.filter(isWebView).filter((view) =>
    view.webContents && view.webContents.id !== window.webContents.id && !view.webContents.isDestroyed() && (view.getVisible?.() ?? true));
  return {
    width: window.getContentBounds().width,
    views: views.map((view) => ({ bounds: view.getBounds(), capturePage: () => view.webContents.capturePage() })),
  };
}

export interface Bitmap { data: Uint8Array; width: number; height: number }

/** Copies `layer` into `base` with its top-left at (x, y), clipped to `base` (4 bytes per pixel, packed rows). */
export function blit(base: Bitmap, layer: Bitmap, x: number, y: number): void {
  if (layer.data.length < layer.width * layer.height * 4 || base.data.length < base.width * base.height * 4) return;
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const right = Math.min(base.width, x + layer.width);
  const bottom = Math.min(base.height, y + layer.height);
  if (right <= left || bottom <= top) return;
  const bytes = (right - left) * 4;
  for (let row = top; row < bottom; row++) {
    const from = ((row - y) * layer.width + (left - x)) * 4;
    base.data.set(layer.data.subarray(from, from + bytes), (row * base.width + left) * 4);
  }
}

export interface DisplayLike {
  id: number;
  size: { width: number; height: number }; // DIP
  scaleFactor: number;
  bounds?: LayerRect; // DIP
  /** X11: the screen's place in real pixels. */
  nativeOrigin?: { x: number; y: number };
}

export interface CaptureDeps {
  screen: {
    getAllDisplays(): DisplayLike[];
    getPrimaryDisplay(): DisplayLike;
    /** Windows only. */
    dipToScreenRect?(window: null, rect: LayerRect): LayerRect;
  };
  platform?: NodeJS.Platform;
  /** desktopCapturer.getSources */
  getSources(options: { types: Array<'screen'>; thumbnailSize: { width: number; height: number } }): Promise<Array<{ display_id: string; thumbnail: ImageLike }>>;
  /** Our window's webContents, null when the window is closed. */
  appContents(): { capturePage(): Promise<ImageLike> } | null;
  /** B-055: the native views over the page (windowLayers); missing = the page alone. */
  appLayers?(): WindowLayers | null;
  /** nativeImage.createFromBitmap – the composited window shot; missing = the page alone. */
  fromBitmap?(data: Uint8Array, size: { width: number; height: number }): ImageLike;
}

export interface DisplayInfo { index: number; width: number; height: number; scale: number; primary: boolean }
export interface Shot { data: Uint8Array; width: number; height: number; mime: string; area?: ScreenRect; screens?: ScreenArea[] }

const JPEG_QUALITY = 85;

function physical(display: DisplayLike): { width: number; height: number } {
  return { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) };
}

/**
 * Real pixels of one side of an X11 screen. Electron's DIP box is the smallest whole one around the native pixels, so a
 * screen that starts between two DIP reads too large (live: 2880 px from y 1825 at scale 2 read as 1441 DIP high).
 */
function span(dip: number, from: number, at: number, scale: number): number {
  const over = at - from * scale;
  const pixels = Math.round(dip * scale - over);
  return over > 0 ? pixels - (pixels % 2) : pixels;
}

/**
 * The rectangle a display covers in the coordinates computer use clicks with: X11 = real pixels of the whole X screen,
 * Windows = physical virtual-screen pixels, macOS = points × the main screen's scale (the helper's Screen.px).
 */
function placed(display: DisplayLike, deps: CaptureDeps, mainScale: number): ScreenRect {
  const { bounds, nativeOrigin, scaleFactor: scale } = display;
  if (!bounds) return { x: 0, y: 0, ...physical(display) };
  // Where there are no real positions (Wayland), nativeOrigin reads 0,0 for a screen whose DIP box lies elsewhere.
  if (deps.platform === 'linux' && nativeOrigin && (nativeOrigin.x || nativeOrigin.y || (!bounds.x && !bounds.y))) {
    return {
      x: nativeOrigin.x, y: nativeOrigin.y,
      width: span(bounds.width, bounds.x, nativeOrigin.x, scale), height: span(bounds.height, bounds.y, nativeOrigin.y, scale),
    };
  }
  if (deps.platform === 'win32' && deps.screen.dipToScreenRect) return deps.screen.dipToScreenRect(null, bounds);
  const factor = deps.platform === 'darwin' ? mainScale : scale;
  return { x: Math.round(bounds.x * factor), y: Math.round(bounds.y * factor), width: Math.round(bounds.width * factor), height: Math.round(bounds.height * factor) };
}

type Placed = { display: DisplayLike; area: ScreenRect };
type Sources = Array<{ display_id: string; thumbnail: ImageLike }>;

/**
 * Bytes that own their whole ArrayBuffer. Structured clone (postMessage to the runtime) copies the
 * entire underlying buffer of a view – a slice of Node's shared Buffer pool would leak along.
 */
export function ownBytes(data: Uint8Array): Uint8Array {
  if (data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) return new Uint8Array(data.buffer);
  return new Uint8Array(data); // copy out of a shared pool
}

function encode(image: ImageLike, format: 'png' | 'jpeg'): Shot {
  if (image.isEmpty()) throw new WorkforceError('unavailable', 'The screen could not be captured.');
  const { width, height } = image.getSize();
  const data = format === 'jpeg' ? image.toJPEG(JPEG_QUALITY) : image.toPNG();
  return { data: ownBytes(data), width, height, mime: format === 'jpeg' ? 'image/jpeg' : 'image/png' };
}

export class Capture {
  private readonly deps: CaptureDeps;

  constructor(deps: CaptureDeps) {
    this.deps = deps;
  }

  /** Width/height are physical pixels (what a full-resolution screenshot has); scale = DPI factor. */
  displays(): DisplayInfo[] {
    const primary = this.deps.screen.getPrimaryDisplay().id;
    return this.screens().map((entry, index) => ({
      index, ...this.fullSize(entry), scale: entry.display.scaleFactor, primary: entry.display.id === primary,
    }));
  }

  /** The screen number of a display id (0 when it is gone). */
  indexOf(id: number): number {
    return Math.max(0, this.screens().findIndex((entry) => entry.display.id === id));
  }

  /** `display`: a screen number (undefined = primary) or 'all', then at most `maxEdge` long. */
  async screenshot(target: { display?: number | 'all'; window?: 'app' }, format: 'png' | 'jpeg' = 'png', maxEdge = 1600): Promise<Shot> {
    if (target.window === 'app') return encode(await this.windowImage(), format);
    const placedScreens = this.screens();
    const screens: ScreenArea[] = placedScreens.map(({ area }, index) => ({ index, ...area, primary: index === 0 }));
    if (target.display === 'all' && placedScreens.length > 1) {
      const { image, area } = await this.allImage(placedScreens, maxEdge);
      return { ...encode(image, format), area, screens };
    }
    const index = target.display === 'all' ? 0 : target.display ?? 0;
    const image = await this.displayImage(index);
    return { ...encode(image, format), area: placedScreens[index]?.area, screens };
  }

  /** The displays in screen-number order with their places. */
  private screens(): Placed[] {
    const main = this.deps.screen.getPrimaryDisplay();
    return this.deps.screen.getAllDisplays()
      .map((display) => ({ display, area: placed(display, this.deps, main.scaleFactor) }))
      .sort((a, b) => Number(b.display.id === main.id) - Number(a.display.id === main.id) || a.area.x - b.area.x || a.area.y - b.area.y);
  }

  /** Every screen at its place in one picture; what no screen covers stays black. */
  private async allImage(screens: Placed[], maxEdge: number): Promise<{ image: ImageLike; area: ScreenRect }> {
    const fromBitmap = this.deps.fromBitmap;
    if (!fromBitmap) throw new WorkforceError('unavailable', 'This app cannot put the screens into one picture.');
    const x = Math.min(...screens.map(({ area }) => area.x));
    const y = Math.min(...screens.map(({ area }) => area.y));
    const area = {
      x, y,
      width: Math.max(...screens.map((entry) => entry.area.x + entry.area.width)) - x,
      height: Math.max(...screens.map((entry) => entry.area.y + entry.area.height)) - y,
    };
    const factor = Math.min(1, maxEdge / Math.max(area.width, area.height));
    const size = { width: Math.round(area.width * factor), height: Math.round(area.height * factor) };
    const base: Bitmap = { data: new Uint8Array(size.width * size.height * 4), ...size };
    for (let alpha = 3; alpha < base.data.length; alpha += 4) base.data[alpha] = 255;
    // One capture, large enough for the longest screen side; each thumbnail is then sized to its place.
    const side = Math.ceil(Math.max(...screens.map((entry) => Math.max(entry.area.width, entry.area.height))) * factor);
    const sources = await this.deps.getSources({ types: ['screen'], thumbnailSize: { width: side, height: side } });
    for (const { display, area: at } of screens) {
      const thumbnail = this.sourceOf(sources, display);
      const small = thumbnail.isEmpty() ? undefined : thumbnail.resize?.({ width: Math.round(at.width * factor), height: Math.round(at.height * factor) });
      if (!small?.toBitmap) throw new WorkforceError('unavailable', 'The screen could not be captured.');
      blit(base, { data: small.toBitmap(), ...small.getSize() }, Math.round((at.x - x) * factor), Math.round((at.y - y) * factor));
    }
    return { image: fromBitmap(base.data, size), area };
  }

  /** PNG data URL of our window as the person sees it – with the side browser's view (feedback screenshot). */
  async windowDataUrl(): Promise<string> {
    // The views are read and captured together with the page, right now: what is shown at the press
    // (a menu opening a moment later hides the side browser's view – native-surface.ts).
    const layers = this.deps.appLayers?.() ?? null;
    const start = (view: WindowLayers['views'][number]): Promise<ImageLike> => { try { return view.capturePage(); } catch (error) { return Promise.reject(error); } };
    const views = (layers?.views ?? []).map((view) => ({ bounds: view.bounds, image: start(view) }));
    for (const view of views) view.image.catch(() => undefined); // never an unhandled rejection
    const image = await this.windowImage();
    if (image.isEmpty()) throw new WorkforceError('unavailable', 'The window could not be captured.');
    return (await this.withViews(image, layers?.width ?? 0, views).catch(() => image)).toDataURL();
  }

  /** The page's image with the visible native views copied in at their bounds (scaled DIP → pixels). */
  private async withViews(page: ImageLike, width: number, views: Array<{ bounds: LayerRect; image: Promise<ImageLike> }>): Promise<ImageLike> {
    const fromBitmap = this.deps.fromBitmap;
    if (!views.length || !fromBitmap || !page.toBitmap) return page;
    const shots = await Promise.all(views.map(async (view) => ({ bounds: view.bounds, image: await view.image })));
    const size = page.getSize();
    const scale = size.width / Math.max(1, width);
    const base: Bitmap = { data: page.toBitmap(), ...size };
    let copied = false;
    for (const { bounds, image } of shots) {
      if (image.isEmpty() || !image.toBitmap) continue;
      blit(base, { data: image.toBitmap(), ...image.getSize() }, Math.round(bounds.x * scale), Math.round(bounds.y * scale));
      copied = true;
    }
    return copied ? fromBitmap(base.data, size) : page;
  }

  /** PNG data URL of the primary display. */
  async screenDataUrl(): Promise<string> {
    const image = await this.displayImage(undefined);
    if (image.isEmpty()) throw new WorkforceError('unavailable', 'The screen could not be captured.');
    return image.toDataURL();
  }

  private async windowImage(): Promise<ImageLike> {
    const contents = this.deps.appContents();
    if (!contents) throw new WorkforceError('unavailable', 'The app window is closed.');
    return contents.capturePage();
  }

  /** `index` is a screen number; undefined = primary display. */
  private async displayImage(index: number | undefined): Promise<ImageLike> {
    const screens = this.screens();
    if (index !== undefined && (!Number.isSafeInteger(index) || index < 0 || index >= screens.length)) {
      throw new WorkforceError('bad_request', `There is no display with this number (this PC has ${screens.length}, counted from 0).`);
    }
    const chosen = screens[index ?? 0];
    const display: DisplayLike = chosen?.display ?? this.deps.screen.getPrimaryDisplay();
    // Thumbnails are scaled to fit this box: the chosen display's physical size = full resolution.
    const box = chosen ? this.fullSize(chosen) : physical(display);
    return this.sourceOf(await this.deps.getSources({ types: ['screen'], thumbnailSize: box }), display);
  }

  /** The size of a display's full-resolution picture (X11: its real rectangle, which Electron's DIP size can overstate). */
  private fullSize({ display, area }: Placed): { width: number; height: number } {
    return this.deps.platform === 'linux' ? { width: area.width, height: area.height } : physical(display);
  }

  /** The capture of `display`: by its id, else by its place in Electron's own display list. */
  private sourceOf(sources: Sources, display: DisplayLike): ImageLike {
    const all = this.deps.screen.getAllDisplays();
    const source = sources.find(item => item.display_id === String(display.id))
      ?? (sources.length === all.length ? sources[all.findIndex(item => item.id === display.id)] : undefined)
      ?? (all.length === 1 ? sources[0] : undefined);
    if (!source) throw new WorkforceError('unavailable', 'The screen could not be captured.');
    return source.thumbnail;
  }
}
