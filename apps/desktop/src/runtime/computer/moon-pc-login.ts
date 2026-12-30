// A saved login on this PC: whose window it is, which fields may take one, and the way a password gets into its field.
// Owns: reading the site from the browser's own address field – never from the page, which can write any address it likes – and
// that a password goes only into a real password field that still stands where it stood. In doubt: no login.
// Never: picks a login (moonwalk/saved-logins.ts), or tells back what a password field holds: only whether something is in it.

import { WorkforceError } from '../../shared/errors.ts';
import { hostInBar } from '../phone/moon-site.ts';
import { hostOf } from '../secrets/hosts.ts';
import type { ElementAction } from './element-act.ts';
import type { PcRow } from './moon-pc-screen.ts';
import { has, Refused } from './moon-pc-steps.ts';
import { BROWSERS, plain } from './moon-windows.ts';
import type { WindowNodes } from './service.ts';
import type { UiNode } from './tree.ts';

/** The pages an element lies in, from the inside out: a frame in a page is a document in a document. */
function pagesOf(nodes: readonly UiNode[], at: number): number[] {
  const pages: number[] = [];
  for (let i = at; i >= 0 && nodes[i]; i = nodes[i]!.p < i ? nodes[i]!.p : -1) if (nodes[i]!.role === 'document') pages.push(i);
  return pages;
}

/** The host a browser's window shows, `pc:<program>` for any other program, '' where it can't be told for sure. */
export function pcSite({ nodes }: Pick<WindowNodes, 'nodes'>, process: string): string {
  const program = plain(process);
  if (!program) return '';
  if (!BROWSERS.has(program)) return `pc:${program}`;
  const bars = nodes.flatMap((node, i) => {
    const host = node.role === 'edit' && !node.password && !pagesOf(nodes, i).length ? hostInBar(String(node.value ?? '')) : '';
    return host ? [{ host, focused: !!node.focused }] : [];
  });
  // While it is written in, it holds what is typed and not where the page is.
  if (bars.length !== 1 || bars[0]!.focused) return '';
  // After a typed address it names the new site at once, while the old page stands until the new one answers. The browser gives
  // the page's own address as the value of its document, so both have to name the same site.
  const pages = shownPages(nodes);
  const address = pages.length === 1 ? String(nodes[pages[0]!]!.value ?? '') : '';
  return /^https?:\/\//i.test(address) && hostOf(address) === hostOf(bars[0]!.host) ? bars[0]!.host : '';
}

/** The pages a browser's window shows right now: no other tab's, and no frame in a page. */
function shownPages(nodes: readonly UiNode[]): number[] {
  return nodes.flatMap((node, i) => (node.role === 'document' && !node.offscreen && pagesOf(nodes, i).length === 1 ? [i] : []));
}

/** Which elements may take a login: in a browser only those of the one page it shows, never those of a frame in it. A page in any
 *  other program can be any site's, so it gets none. */
export function pcTakesLogin({ nodes }: Pick<WindowNodes, 'nodes'>, process: string): (at: number) => boolean {
  const web = BROWSERS.has(plain(process));
  const shown = shownPages(nodes);
  return (at) => {
    const pages = pagesOf(nodes, at);
    return web ? pages.length === 1 && shown.length === 1 && shown[0] === pages[0] : !pages.length;
  };
}

/** A field of the browser itself, on no page: its question whether to save a password has one too, and that asks for no sign-in. */
export const browsersOwn = ({ nodes }: Pick<WindowNodes, 'nodes'>, process: string, at: number): boolean => BROWSERS.has(plain(process)) && !pagesOf(nodes, at).length;

/** What filling needs from the hands of a job (moon-side.ts). */
export interface LoginHands {
  /** Reads a window; a field this job filled counts as filled there, also where the field itself does not say so. */
  nodes: (hwnd: number) => Promise<WindowNodes>;
  /** The fields this job filled that do not say whether they hold something (keyOf). */
  filled: Set<string>;
  element: (row: PcRow, action: ElementAction, value?: string) => Promise<UiNode | undefined>;
  front: () => Promise<void>;
  cursor: (row: PcRow) => Promise<void>;
  /** `sure` runs right before the keys go, each time they are tried, and throws where they must not. */
  keys: (combo: string, sure: () => Promise<void>) => Promise<void>;
  type: (text: string, sure: () => Promise<void>) => Promise<void>;
}

const keyOf = (hwnd: number, node: UiNode): string => `${hwnd} ${node.rid}`;

/** A reading in which the fields this job filled hold something. */
export function withFilled(read: WindowNodes, filled: ReadonlySet<string>): WindowNodes {
  if (!filled.size) return read;
  return { ...read, nodes: read.nodes.map((node) => (node.password && !node.value && filled.has(keyOf(read.hwnd, node)) ? { ...node, value: '********' } : node)) };
}

/** Puts a password into its field. By itself where the field takes it: typed keys go wherever the cursor is at that moment. */
export async function fillPassword(row: PcRow, text: string, was: { site?: string; process: string }, hands: LoginHands): Promise<void> {
  /** The field as it is right now, while it is still a password field of the same site. */
  const now = async (): Promise<UiNode & { mute: boolean }> => {
    const read = await hands.nodes(row.hwnd);
    const at = read.nodes.findIndex((node) => !!node.rid && node.rid === row.node.rid);
    if (at < 0) throw new Refused('gone');
    if (!was.site || pcSite(read, was.process) !== was.site) throw new Refused('changed');
    if (!read.nodes[at]!.password || !pcTakesLogin(read, was.process)(at)) throw new Refused('forbidden');
    // A page's field says whether something is in it. A program's own often says nothing (WinForms, WPF): there no answer is no "empty".
    return { ...read.nodes[at]!, mute: !read.nodes[at]!.value && !pagesOf(read.nodes, at).length };
  };
  const field = await now();
  if (!text || field.readonly || field.disabled) throw new Refused('text');
  if (has(field, 'value')) {
    try {
      await hands.element(row, 'set_value', text);
      const set = await now();
      if (set.mute) hands.filled.add(keyOf(row.hwnd, set));
      if (set.mute || set.value) return;
    } catch (error) {
      if (!(error instanceof WorkforceError) || (error.code !== 'bad_request' && error.code !== 'unavailable')) throw error;
    }
  }
  await hands.front();
  await hands.cursor(row);
  /** The cursor stands in the field right now. A click may take a moment to put it there, so it looks more than once. */
  const sure = async (): Promise<void> => {
    for (let i = 0; i < 3; i += 1) if ((await now()).focused) return;
    throw new Refused('text');
  };
  await hands.keys('ctrl+a', sure);
  await hands.type(text, sure);
  const after = await now().catch((error: unknown) => { if (error instanceof Refused) return undefined; throw error; });
  if (after?.mute) hands.filled.add(keyOf(row.hwnd, after));
  else if (after && has(after, 'value') && !after.value) throw new Refused('text');
}
