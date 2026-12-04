// Reading a side tab for an agent – its accessibility snapshot (with the page facts: human
// check, password fields whose values stay hidden), a screenshot (B-081: the CDP picture while a watcher's viewport is
// on, so image px stay CSS px), its visible text, the response body of a request, and eval in the page's own world
// (debugging only).
// Owns: those reads. Never: changes the page (eval is the agent's own expression, on request only).

import type { NativeImage } from 'electron';
import { SIDE_TEXT_MAX, type SideBrowserCall, type SideBrowserResult } from '../../shared/model/side-browser.ts';
import { SideError } from './cdp.ts';
import { isChallengeUrl } from './page-script.ts';
import { coveredPicture, electronBitmap, paintOver, type FromBitmap } from './redact.ts';
import { snapshotLines, type AXNode, type Look, type Snapshot } from './snapshot.ts';
import type { SideTab } from './tab.ts';

const AX_MS = 20_000;
const SCREENSHOT_EDGE = 1280;
const EVAL_MS = 5_000;

export function dialogError(tab: SideTab): SideError | undefined {
  return tab.dialog ? new SideError(`A ${tab.dialog.type} dialog is open (${JSON.stringify(tab.hidden?.redact(tab.dialog.message) ?? tab.dialog.message).slice(0, 160)}) – press Enter to accept or Escape to dismiss it (act with a press step).`) : undefined;
}

function origin(url: string): string | undefined {
  try { return new URL(url).origin; } catch { return undefined; }
}

/** Backend node ids of the page's secret fields – password, one-time code, card (page-script.ts SECRET_FIELDS); their values never show. */
async function passwordNodes(tab: SideTab): Promise<Set<number>> {
  const ids = new Set<number>();
  const group = 'wf-side-pw';
  try {
    const list = await tab.cdp.send('Runtime.evaluate', { expression: '__wfSide.passwords()', contextId: await tab.cdp.world(), objectGroup: group }) as { result?: { objectId?: string } };
    if (!list.result?.objectId) return ids;
    const props = await tab.cdp.send('Runtime.getProperties', { objectId: list.result.objectId, ownProperties: true }) as { result?: Array<{ name: string; value?: { objectId?: string } }> };
    for (const prop of props.result ?? []) {
      if (!/^\d+$/.test(prop.name) || !prop.value?.objectId) continue;
      const described = await tab.cdp.send('DOM.describeNode', { objectId: prop.value.objectId }) as { node?: { backendNodeId?: number } };
      if (typeof described.node?.backendNodeId === 'number') ids.add(described.node.backendNodeId);
    }
  } finally {
    void tab.cdp.send('Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});
  }
  return ids;
}

/** A fresh snapshot of the tab (its refs become the tab's known refs). */
export async function takeLook(tab: SideTab): Promise<{ snap: Snapshot; look: Look; human: boolean }> {
  const dialog = dialogError(tab);
  if (dialog) throw dialog;
  const url = tab.contents.getURL();
  const facts = await tab.cdp.inWorld<{ human?: boolean; passwords?: number }>('__wfSide.facts()').catch(() => ({ human: false, passwords: 0 }));
  const secret = facts.passwords ? await passwordNodes(tab).catch(() => new Set<number>()) : new Set<number>();
  const tree = await tab.cdp.send('Accessibility.getFullAXTree', {}, AX_MS) as { nodes?: AXNode[] };
  const snap = snapshotLines(tree.nodes ?? [], { origin: origin(url), secret });
  tab.refs = snap.refs;
  return { snap, look: { lines: snap.lines, url, title: tab.contents.getTitle(), doc: tab.doc }, human: facts.human === true || isChallengeUrl(url) };
}

/** B-076: the page's picture through CDP (Page.captureScreenshot), for when capturePage fails or (B-081) a watcher's viewport is on; undefined when it fails. */
async function cdpPicture(tab: SideTab, clip?: { x: number; y: number; width: number; height: number }): Promise<NativeImage | undefined> {
  try {
    const shot = await tab.cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) }) as { data?: string };
    if (!shot.data) return undefined;
    const { nativeImage } = await import('electron'); // loaded here: unit tests import this file without Electron
    return nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'));
  } catch {
    return undefined;
  }
}

/**
 * The visible page (or a region of it, viewport CSS px) as JPEG; 1 image px = 1 CSS px unless scaled down to maxEdge.
 * Password, card and code fields are black in it, or there is no picture (redact.ts).
 */
export async function screenshot(tab: SideTab, call: SideBrowserCall, fromBitmap: FromBitmap = electronBitmap): Promise<Pick<SideBrowserResult, 'image' | 'text'>> {
  const contents = tab.contents;
  const zoom = contents.getZoomFactor?.() ?? 1;
  const metrics = await tab.cdp.send('Page.getLayoutMetrics') as { cssVisualViewport?: { clientWidth: number; clientHeight: number; scale?: number } };
  const view = { width: Math.round(metrics.cssVisualViewport?.clientWidth ?? 0), height: Math.round(metrics.cssVisualViewport?.clientHeight ?? 0) };
  const r = call.region;
  if (r && (r.x >= view.width || r.y >= view.height)) throw new SideError(`The region starts outside the visible page (${view.width}×${view.height} CSS px).`);
  const css = r ? { x: r.x, y: r.y, width: Math.min(r.width, view.width - r.x), height: Math.min(r.height, view.height - r.y) } : { x: 0, y: 0, ...view };
  // capturePage (not Page.captureScreenshot): it also draws a tab the person is not looking at. B-076 (live 05.11.: a global
  // pane tab answered "UnknownVizError"): when the compositor refuses, the page's own CDP picture is the second way.
  // With something to paint over, the picture must show exactly `css`: the rect is always named (the whole view would
  // include the scrollbars), and the CDP picture, whose frame may differ, is not taken.
  const { picture, boxes } = await coveredPicture(tab, { ...css, view: { ...view, scale: metrics.cssVisualViewport?.scale ?? 1 } }, async (cover) => {
    const rect = r || cover ? { x: Math.round(css.x * zoom), y: Math.round(css.y * zoom), width: Math.max(1, Math.round(css.width * zoom)), height: Math.max(1, Math.round(css.height * zoom)) } : undefined;
    let shot = await contents.capturePage(rect, { stayHidden: true }).catch(() => undefined);
    if (!cover && (!shot || shot.isEmpty())) shot = await cdpPicture(tab, r ? css : undefined);
    if (!shot || shot.isEmpty()) throw new SideError('This tab cannot be captured right now – it has not been shown yet; ask the person to open it once.');
    return shot;
  });
  let image = picture;
  const edge = call.maxEdge ?? SCREENSHOT_EDGE;
  const cssW = css.width || image.getSize().width, cssH = css.height || image.getSize().height;
  const scale = Math.min(1, edge / Math.max(cssW, cssH));
  const width = Math.max(1, Math.round(cssW * scale)), height = Math.max(1, Math.round(cssH * scale));
  const size = image.getSize();
  if (size.width !== width || size.height !== height) image = image.resize({ width, height, quality: 'good' });
  if (boxes.length) image = await paintOver(image, css, boxes, fromBitmap); // after resize: nothing bleeds out of a box
  const out = image.getSize();
  const note = scale < 1 ? `Scaled to ${Math.round(scale * 100)} %: a point in the image × ${(1 / scale).toFixed(3)} is the page's CSS px${r ? ` (from ${r.x},${r.y})` : ''}.` : `1 image px = 1 CSS px of the page${r ? ` (from ${r.x},${r.y})` : ''}.`;
  const covered = boxes.length ? ' Black areas cover password, card and code fields, and frames that hold one or cannot be checked.' : '';
  return { image: { data: image.toJPEG(72).toString('base64'), mime: 'image/jpeg', width: out.width, height: out.height }, text: `${note}${covered}` };
}

/** The page's visible text (innerText, read in the driver's world). */
export async function pageText(tab: SideTab): Promise<string> {
  const dialog = dialogError(tab);
  if (dialog) throw dialog;
  let raw: string;
  try { raw = await tab.cdp.inWorld<string>('__wfSide.text()'); }
  catch { throw new SideError('The page text could not be read. Wait for the page to finish loading.'); }
  const text = tab.hidden.redact(raw ?? '');
  if (!text?.trim()) return '(The page shows no text.)';
  return text.length > SIDE_TEXT_MAX ? `${text.slice(0, SIDE_TEXT_MAX - 80)}\n… (the text is longer – cut at ${SIDE_TEXT_MAX} characters)` : text;
}

interface EvalOut { result?: { type?: string; subtype?: string; value?: unknown; description?: string; unserializableValue?: string }; exceptionDetails?: { text?: string; exception?: { description?: string } } }

/** The agent's expression in the page's own world (debugging): its value as JSON, capped. */
export async function evaluate(tab: SideTab, expression: string): Promise<string> {
  const dialog = dialogError(tab);
  if (dialog) throw dialog;
  await tab.refreshHidden();
  const run = (byValue: boolean) => tab.cdp.send('Runtime.evaluate', { expression, returnByValue: byValue, awaitPromise: true, userGesture: false, replMode: true, timeout: EVAL_MS, objectGroup: 'wf-side-eval' }, EVAL_MS + 3000) as Promise<EvalOut>;
  let out: EvalOut;
  try { out = await run(true); } catch (error) {
    if (error instanceof SideError) throw error;
    out = await run(false); // a value that cannot travel as JSON (a node, a cycle): its description
  }
  void tab.cdp.send('Runtime.releaseObjectGroup', { objectGroup: 'wf-side-eval' }).catch(() => {});
  await tab.refreshHidden();
  if (out.exceptionDetails) {
    // Mask the whole description (after the second refresh above) before the four-line and 1000-character cuts.
    const described = tab.hidden.redact(out.exceptionDetails.exception?.description ?? out.exceptionDetails.text ?? 'error');
    throw new SideError(`The expression threw: ${described.split('\n').slice(0, 4).join('\n').slice(0, 1000)}`);
  }
  const result = out.result ?? {};
  let text: string;
  if (result.unserializableValue) text = result.unserializableValue;
  else if (result.value !== undefined) { try { text = JSON.stringify(result.value, null, 1) ?? String(result.value); } catch { text = String(result.value); } }
  else text = result.description ?? result.type ?? 'undefined';
  text = tab.hidden.redact(text);
  return text.length > SIDE_TEXT_MAX ? `${text.slice(0, SIDE_TEXT_MAX - 40)}\n… (cut)` : text;
}

/** A request's response body as the page received it, or why there is none. */
export async function responseBody(tab: SideTab, requestId: string): Promise<{ body: string; base64Encoded?: boolean } | undefined> {
  if (requestId.includes('~')) return undefined; // a redirect step has no body
  return tab.cdp.send('Network.getResponseBody', { requestId }).then((out) => out as { body: string; base64Encoded?: boolean }, () => undefined);
}
