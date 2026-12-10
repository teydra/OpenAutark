// 09.12.2026 (22.4.6): the one Print button of an HTML page – in the file tab (a path) and the Media tab (a chat attachment).
// It opens the page as a PDF in a Media tab; that viewer's own toolbar prints it (so: two clicks, and the title says so).
// Owns: the button. Never: makes the PDF (files.print, via file-tabs.ts openAsPdf) or shows on a phone.

import { useState } from 'preact/hooks';
import { platform } from '../lib/platform.ts';
import { can } from '../lib/session.ts';
import { toastError } from '../lib/toasts.ts';
import { openAsPdf, type PrintSource } from './file-tabs.ts';
import { useSpace } from './space.ts';

export function PrintButton(props: { source: PrintSource; class?: string; disabled?: boolean }) {
  const space = useSpace();
  const [busy, setBusy] = useState(false);
  if (platform !== 'desktop' || !can('files.print')) return null;
  const print = () => {
    setBusy(true);
    openAsPdf(props.source, space).catch((error: unknown) => toastError(error, "Couldn't make the PDF to print")).finally(() => setBusy(false));
  };
  return <button type="button" class={props.class ?? 'button secondary pane-foot-button'} title="Opens the page as a PDF. Click Print there to print it." disabled={busy || props.disabled} onClick={print}>Print</button>;
}
