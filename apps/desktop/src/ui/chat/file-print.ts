// "Drucken" on a file card (redesign PR 5, Gabi's flow S2: the flyer PDF from the answer to the printer in two clicks).
// The file's own bytes (lib/files.ts fileUrlReady, a blob: URL of this page) go into a hidden frame of this window and
// that frame prints: Chromium's PDF viewer prints the PDF's pages, a picture prints fitted to the page – both through
// the system's print dialog (printer, copies, size), so nothing goes to a printer the person did not pick. One frame at
// a time; it goes once the dialog closed.
// Owns: the hidden print frame. Never: decides which file prints (file-card.ts secondAction) or prints without the dialog.

import type { Attachment } from '../../shared/model/chat.ts';
import { fileUrlReady } from '../lib/files.ts';
import { cardKind } from './file-card.ts';

/** How long a PDF viewer may take to load before print() is called anyway. */
const LOAD_MS = 8_000;
/** The PDF viewer needs a moment after its load event before its pages print (else the dialog shows a blank page). */
const SETTLE_MS = 400;

let current: HTMLIFrameElement | null = null;

function drop(frame: HTMLIFrameElement): void {
  if (current === frame) current = null;
  frame.remove();
}

/** A page that shows one picture, fitted to the paper. */
function imagePage(url: string, name: string): string {
  const safe = name.replace(/[<>&"]/g, '');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${safe}</title><style>@page{margin:12mm}html,body{margin:0;height:100%}`
    + `body{display:flex;align-items:center;justify-content:center}img{max-width:100%;max-height:100vh;object-fit:contain}</style></head>`
    + `<body><img src="${url}" alt=""></body></html>`;
}

/** Opens the system print dialog for a PDF or picture of a message. Resolves when the dialog was shown. */
export async function printAttachment(file: Pick<Attachment, 'fileId' | 'name' | 'mime'>): Promise<void> {
  const url = await fileUrlReady(file.fileId);
  if (current) drop(current);
  const frame = document.createElement('iframe');
  current = frame;
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.className = 'print-frame';
  const loaded = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, LOAD_MS);
    frame.addEventListener('load', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
  if (cardKind(file) === 'image') frame.srcdoc = imagePage(url, file.name);
  else frame.src = url;
  document.body.appendChild(frame);
  await loaded;
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  const view = frame.contentWindow;
  if (!view) { drop(frame); throw new Error('The file could not be prepared for printing.'); }
  view.focus();
  view.print(); // blocks until the dialog closes (Chromium)
  setTimeout(() => { if (current === frame) drop(frame); }, 60_000); // a dialog that returned early still has its pages
}
