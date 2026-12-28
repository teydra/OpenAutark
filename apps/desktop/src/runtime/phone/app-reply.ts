// Values received from the app on the phone.
// Owns: normalizing reply fields and rendering a bounded tree. Never: requests or acts on a screen.
import type { PhoneTree } from './driver.ts';
import { renderDump, screenOf, type PhoneNode } from './uiautomator.ts';

const ANDROID_NODE_MAX = 1500; // the app stops walking here (ScreenTree.java): a reply this long may be cut, however few rows render

export function treeReply(device: string, tree: { nodes?: unknown; screen?: { width?: unknown; height?: unknown } }): PhoneTree {
  const sent = Array.isArray(tree?.nodes) ? tree.nodes : [];
  const nodes = sent.slice(0, 3000).map(safeNode);
  const rendered = renderDump(nodes);
  const screen = tree?.screen && num(tree.screen.width) ? { width: num(tree.screen.width), height: num(tree.screen.height) } : screenOf(nodes);
  return { serial: device, text: rendered.text, count: rendered.count, truncated: rendered.truncated || sent.length >= ANDROID_NODE_MAX, nodes, ...(screen ? { screen } : {}) };
}

/** Text cut to `max`; a pair half left at the end (cut here or already on the phone) goes. */
export const str = (value: unknown, max = 300) => (typeof value === 'string' ? value.slice(0, max).replace(/[\uD800-\uDBFF]$/, '') || undefined : undefined);
export const woke = (value: unknown): { woke?: true } => ((value as { woke?: unknown } | undefined)?.woke === true ? { woke: true } : {});
const flag = (value: unknown) => (typeof value === 'boolean' ? value : undefined);

/** One node of the phone's tree (apps/android phoneuse/ScreenTree) as uiautomator.ts renders it: order and parents checked. */
export function safeNode(value: unknown, index: number): PhoneNode {
  const node = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const parent = Number.isInteger(node.parent) && (node.parent as number) >= 0 && (node.parent as number) < index ? node.parent as number : -1;
  const b = Array.isArray(node.bounds) && node.bounds.length === 4 && node.bounds.every((n) => Number.isFinite(n)) ? node.bounds.map((n) => Math.round(n as number)) : undefined;
  const out: PhoneNode = { index, depth: Number.isInteger(node.depth) ? Math.max(0, node.depth as number) : 0, parent };
  const fields: Array<[keyof PhoneNode, unknown]> = [
    ['text', str(node.text)], ['desc', str(node.desc)], ['id', str(node.id, 200)], ['cls', str(node.cls, 80)], ['pkg', str(node.pkg, 200)],
    ['clickable', flag(node.clickable)], ['scrollable', flag(node.scrollable)], ['checkable', flag(node.checkable)], ['checked', flag(node.checked)],
    ['enabled', flag(node.enabled)], ['focused', flag(node.focused)], ['selected', flag(node.selected)], ['password', flag(node.password)],
  ];
  for (const [key, field] of fields) if (field !== undefined) (out as unknown as Record<string, unknown>)[key] = field;
  if (b && b[2] > b[0] && b[3] > b[1]) out.bounds = [b[0], b[1], b[2], b[3]];
  return out;
}

export function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}
