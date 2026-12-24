// The QR view of the profile menu: the code large, and the number with Copy (Stanislaus's drawing, 23.12.2026). While it is
// open, a new device's request shows at once in its place (menu.tsx).
// Owns: this view. Never: the code itself – the runtime or the phone app makes it, and it runs out once the menu is closed.

import { useEffect, useState } from 'preact/hooks';
import { shortcutHint } from '../../lib/hotkeys.ts';
import { Icon } from '../../lib/icons.tsx';
import { toastError } from '../../lib/toasts.ts';
import { groupDigits } from '../../settings/connect-text.ts';
import { BackRow, whole } from './bar.tsx';
import { myIdQr } from './state.ts';

const COPIED_MS = 1600;

export function QrView(props: { number: string; onBack: () => void; onSettings: () => void }) {
  const [copied, setCopied] = useState(false);
  const digits = groupDigits(props.number);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => { navigator.clipboard.writeText(digits).then(() => setCopied(true), (cause: unknown) => toastError(cause, 'Could not copy')); };
  const code = myIdQr.value;
  const keys = shortcutHint('mod+,');
  return (
    <>
      <BackRow onBack={props.onBack} />
      <div class="my-id-body">
        <p class="my-id-lead">{whole('On the new device, scan this or type My ID.')}</p>
        <div class="my-id-code">{code && code.number === props.number && <img src={code.qrDataUrl} alt="QR code of My ID" />}</div>
        <div class="my-id-copy">
          <span>My ID</span><span class="my-id-number">{digits}</span>
          <button type="button" class="icon-button small" aria-label="Copy My ID" title="Copy My ID" onClick={copy}><Icon name={copied ? 'check' : 'copy'} size={16} /></button>
          <span class="sr-only" role="status">{copied ? 'Copied' : ''}</span>
        </div>
      </div>
      <div class="menu-section my-id-steps">
        <button type="button" class="menu-item" onClick={props.onSettings}><span class="menu-label">Settings</span>{keys && <span class="menu-hint">{keys}</span>}</button>
      </div>
    </>
  );
}
