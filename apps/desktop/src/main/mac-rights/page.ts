// The page of the window for the Mac's rights (rights.ts): three rows that tick themselves off, one button each, and after the
// click a small picture of the list that opened, with the switch to press. The lists carry the names System Settings shows on
// this Mac, in its language; Autark's own words are English like the whole app.
// Owns: those words and that picture, as plain HTML from plain values. Never: imports electron, or decides what shows when.

import path from 'node:path';
import { MAC_RIGHTS, type MacRight, type MacRightState } from '../../shared/model/mac-rights.ts';
import { escapeHtml, PICK_URL } from '../box-in-window.ts';
import type { MacListNames } from './system.ts';

export interface GuideView {
  rights: Record<MacRight, MacRightState>;
  names: MacListNames;
  /** The right whose list the person opened last. */
  opened?: MacRight;
  /** Other Autark apps on this Mac. */
  copies: readonly string[];
  /** One of them could not be moved to the Trash. */
  stuck?: boolean;
  /** Autark's icon as a data address. */
  icon: string;
}

/** What a button of the page asks for. */
export type GuidePick = MacRight | 'restart' | 'copies' | 'close';

const PICKS: ReadonlySet<string> = new Set<GuidePick>([...MAC_RIGHTS, 'restart', 'copies', 'close']);

/** The button behind an address the page wanted to go to; undefined for any other address. */
export function guidePick(url: string): GuidePick | undefined {
  const name = url.startsWith(PICK_URL) ? url.slice(PICK_URL.length) : '';
  return PICKS.has(name) ? name as GuidePick : undefined;
}

const FOR: Record<MacRight, string> = {
  control: 'Use the mouse and keyboard',
  screen: 'See the screen',
  files: 'Open and change your files',
};

const button = (pick: GuidePick, label: string, main = false) =>
  `<button${main ? ' class="main"' : ''} onclick="location.href='${PICK_URL}${pick}'">${label}</button>`;

/** The list in System Settings as the person sees it, with the one switch to press. */
function picture(name: string, icon: string): string {
  const other = '<div class="line other"><i></i><u></u><s class="on"></s></div>';
  return `<div class="picture" role="img" aria-label="In the list ${name}, switch Autark on"><div class="name">${name}</div>${other}`
    + `<div class="line"><img src="${escapeHtml(icon)}" alt=""><span>Autark</span><em>Click here</em><s></s></div>${other}<div class="foot">+&ensp;−</div></div>`;
}

function guide(right: MacRight, view: GuideView): string {
  const name = escapeHtml(view.names[right]);
  const steps = [
    `Switch <b>Autark</b> on in System Settings › ${escapeHtml(view.names.place)} › ${name}. macOS may ask for your password or Touch ID.`,
    ...(right === 'screen' ? ['If macOS asks first, let it open System Settings.'] : []),
    ...(right === 'files' ? [`macOS then offers to quit and reopen Autark. Do that, or ${button('restart', 'Restart Autark')}`] : []),
    'Autark isn’t in the list? Press + below it and choose Autark.',
  ];
  return `<div class="guide">${picture(name, view.icon)}${steps.map(step => `<p>${step}</p>`).join('')}</div>`;
}

function row(right: MacRight, view: GuideView, next: MacRight | undefined): string {
  const state = view.rights[right], opened = view.opened === right && state === 'off';
  const end = state === 'on' ? '<span class="tick">✓ On</span>'
    : state === 'restart' ? button('restart', 'Restart Autark', !next) // the next switch first, so that one restart does
      : button(right, opened ? 'Open again' : 'Turn on', !opened && right === next);
  return `<li class="${state}"><div class="row"><div><b>${FOR[right]}</b><small>${escapeHtml(view.names[right])}</small></div>${end}</div>${opened ? guide(right, view) : ''}</li>`;
}

/** The whole page inside <body>. */
export function guideBody(view: GuideView): string {
  const open = MAC_RIGHTS.filter(right => view.rights[right] !== 'on');
  const off = open.filter(right => view.rights[right] === 'off');
  const done = open.length === 0;
  const guiding = view.opened !== undefined && view.rights[view.opened] === 'off';
  const copies = view.copies.length > 0
    ? `<div class="copies"><p><b>${view.copies.length === 1 ? 'Another Autark is on this Mac' : 'Other Autarks are on this Mac'}</b>. macOS can mix them up.</p>`
      + `${view.copies.map(copy => `<small title="${escapeHtml(copy)}">${escapeHtml(path.posix.basename(copy))} in ${escapeHtml(path.posix.dirname(copy))}</small>`).join('')}`
      + `${view.stuck ? '<p>macOS did not let Autark move it. It is shown in Finder: drag it to the Trash.</p>' : button('copies', 'Move to Trash')}</div>`
    : '';
  return `<h1>${done ? 'Agents can work on this Mac now' : 'Let agents work on this Mac'}</h1>`
    + (guiding ? '' : `<p>${done ? 'All three are on. You can close this window.' : 'Switch these on once, so macOS doesn’t ask in the middle of the work. Your security mode still decides what agents may do.'}</p>`)
    + `<ul>${MAC_RIGHTS.map(right => row(right, view, off[0])).join('')}</ul>`
    + (off.length > 0 && !guiding ? '<p class="quiet">Is Autark already switched on there? Then that is an older Autark’s entry. The button removes it, so just switch Autark on again.</p>' : '')
    + copies
    + `<div class="buttons">${done ? '' : '<span class="quiet">Later in Settings › General</span>'}${button('close', done ? 'Done' : 'Later', done)}</div>`;
}

const STYLE = ':root{color-scheme:light dark;--line:color-mix(in srgb,CanvasText 14%,transparent);--soft:color-mix(in srgb,CanvasText 62%,Canvas)}'
  + 'body{font:13px -apple-system,system-ui,sans-serif;margin:0;padding:18px 20px;line-height:1.4;background:Canvas;color:CanvasText;overflow-wrap:anywhere;cursor:default;user-select:none}'
  + 'h1{font-size:15px;margin:0 0 6px}p{margin:0 0 10px}small,.quiet{color:var(--soft);font-size:12px}ul{list-style:none;margin:0 0 12px;padding:0;border:1px solid var(--line);border-radius:10px}'
  + 'li{padding:10px 12px}li+li{border-top:1px solid var(--line)}.row{display:flex;align-items:center;justify-content:space-between;gap:12px}.row small{display:block}'
  + 'button{font:inherit;padding:4px 14px;border-radius:6px;white-space:nowrap;border:1px solid var(--line);background:color-mix(in srgb,CanvasText 7%,Canvas);color:inherit}button.main{background:#0a64d8;color:#fff;border-color:#0a64d8}'
  + '.tick{color:light-dark(#1a7f37,#4ac26b);font-weight:600;white-space:nowrap}.buttons{display:flex;justify-content:flex-end;align-items:center;gap:12px;margin-top:14px}'
  + '.guide{margin-top:10px}.guide p{margin:8px 0 0}.guide p button{padding:1px 8px}'
  + '.picture{border:1px solid var(--line);border-radius:8px;overflow:hidden;background:color-mix(in srgb,CanvasText 4%,Canvas)}.picture .name{padding:6px 10px;font-weight:600;border-bottom:1px solid var(--line)}'
  + '.line{display:flex;align-items:center;gap:8px;padding:7px 10px}.line+.line{border-top:1px solid var(--line)}.line img,.line i{width:20px;height:20px;border-radius:5px}.line i{background:var(--line)}'
  + '.line u{flex:1;max-width:90px;height:8px;border-radius:4px;background:var(--line)}.line span{flex:1;font-weight:600}.line s{margin-left:auto;width:30px;height:18px;border-radius:9px;background:color-mix(in srgb,CanvasText 26%,Canvas);position:relative;box-sizing:border-box}'
  + '.line s::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:7px;background:#fff}.line s.on::after{left:14px}.other{opacity:.45}'
  + '.line em{font-style:normal;background:#0a64d8;color:#fff;border-radius:6px;padding:2px 8px;position:relative}.line em::after{content:"";position:absolute;left:100%;top:50%;margin-top:-5px;border:5px solid transparent;border-left-color:#0a64d8}'
  + '.line em+s{outline:2px solid #0a64d8;outline-offset:2px}.foot{padding:4px 10px;border-top:1px solid var(--line);color:var(--soft)}'
  + '.copies{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:12px}.copies p{margin:0 0 4px}.copies small{display:block;margin-bottom:8px}';

/** The page the window loads once; later states only replace its body. Escape closes the window. */
export function guidePage(body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Autark</title><style>${STYLE}</style></head><body>${body}</body>`
    + `<script>addEventListener('keydown',e=>{if(e.key==='Escape')location.href='${PICK_URL}close'})</script></html>`;
}
