// My ID large, in the place of the menu's rows (23. and 26.12.2026): the QR code, the number under it, and Copy. On a PC the
// code's link can be copied as text, for a new device without a camera; who comes with it needs a yes here (own.tsx).
// While My ID has no QR code in this build (door.ts qrOn) the number stands alone and nothing speaks of a code. While this
// view is open, a new device's request shows at once in its place (menu.tsx). A code that can't be had is said in its place.
// Owns: this view. Never: the code itself – the runtime or the phone app makes it, and it runs out once it leaves the screen.

import { useEffect, useState } from 'preact/hooks';
import type { MyIdAsking } from '../../../shared/model/my-id.ts';
import { shortcutHint } from '../../lib/hotkeys.ts';
import { Icon } from '../../lib/icons.tsx';
import { toastError } from '../../lib/toasts.ts';
import { groupDigits } from '../../settings/connect-text.ts';
import { useSubmit } from '../../settings/controls.tsx';
import { BackRow, OldRow, whole } from './bar.tsx';
import { askMyId, onPhone, qrOn } from './door.ts';
import { qrFailed } from './state.ts';
import { COPY_LINK, largeLine, LINK_COPIED, NO_CODE, NO_LINK, tooMany } from './words.ts';

/** Every press makes a link of its own; the one on the screen is never the one that travels through chats. */
function CopyLink() {
  const [copied, setCopied] = useState(false);
  const form = useSubmit();
  const copy = async () => {
    setCopied(false);
    const link = await askMyId('myId.link');
    if (!link) throw new Error(NO_LINK);
    await navigator.clipboard.writeText(link.url);
    setCopied(true);
  };
  return <>
    <button type="button" class="menu-item my-id-copy-link" disabled={form.busy} onClick={() => void form.submit(copy)}><Icon name={copied ? 'check' : 'copy'} size={16} /><span class="menu-label">{COPY_LINK}</span></button>
    <p class="my-id-line" role="status" hidden={!copied && !form.error}>{copied ? LINK_COPIED : whole(form.error)}</p>
  </>;
}

const COPIED_MS = 1600;

/** `coming`: the code stands here or is on its way, so the sentence already speaks of it. `onOld`: to the code an older app asks for. */
export function QrView(props: { number: string; qr?: string; coming: boolean; full?: MyIdAsking['kind']; onBack: () => void; onOld?: () => void; onSettings: () => void }) {
  const [copied, setCopied] = useState(false);
  const fallback = !props.coming && props.full ? tooMany(props.full, false) : '';
  const digits = groupDigits(props.number);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => { navigator.clipboard.writeText(digits).then(() => setCopied(true), (cause: unknown) => toastError(cause, 'Could not copy')); };
  const keys = shortcutHint('mod+,');
  return (
    <>
      <BackRow onBack={props.onBack} />
      <div class="my-id-body">
        <p data-first tabIndex={-1} class="my-id-lead">{whole(fallback || largeLine(props.coming))}</p>
        {qrOn.value && <div class="my-id-code">{props.qr && <img src={props.qr} alt="QR code of My ID" />}<p role="status">{!props.qr && !fallback && qrFailed.value ? NO_CODE : ''}</p></div>}
        <div class="my-id-large">
          <span>My ID</span>
          <span class="my-id-number">{digits}</span>
          <button type="button" class="icon-button small" aria-label="Copy My ID" title="Copy My ID" onClick={copy}><Icon name={copied ? 'check' : 'copy'} size={16} /></button>
          <span class="sr-only" role="status">{copied ? 'Copied' : ''}</span>
        </div>
      </div>
      <div class="menu-section my-id-steps">
        {props.qr && !onPhone() && <CopyLink />}
        {props.onOld && <OldRow onPress={props.onOld} />}
        <button type="button" class="menu-item" onClick={props.onSettings}><span class="menu-label">Settings</span>{keys && <span class="menu-hint">{keys}</span>}</button>
      </div>
    </>
  );
}
