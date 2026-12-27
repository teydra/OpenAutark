// Where a dashboard's document comes from, the three ways a mini-tool's does too (blocks/app-src.ts): its own address in the
// desktop window, the document over the link in a phone app, a short-lived address in a browser.
// Owns: that address for one mount. Never: draws the frame, or builds the document (runtime/plugins).

import { useEffect, useRef, useState } from 'preact/hooks';
import { sandboxSrc } from '../blocks/host.ts';
import { platform } from '../lib/platform.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { onPhoneLink, phoneFrame } from '../pwa/phone-link.ts';
import { frameKey } from './frame-key.ts';

export function useDashboardSrc(id: string) {
  const desktop = platform === 'desktop';
  const [fetched, setFetched] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [request, setRequest] = useState(0);
  const expiresAt = useRef(0);
  const loads = useRef(0);
  const src = desktop ? `wf-sandbox://plugin/${encodeURIComponent(id)}` : fetched;

  useEffect(() => {
    if (desktop) return undefined;
    let cancelled = false;
    const address = onPhoneLink()
      ? rpc.call('plugins.open', { id })
        .then((doc) => phoneFrame(frameKey(id), doc.html, doc.policy))
        .then((url) => ({ url, until: Number.MAX_SAFE_INTEGER }))
      : rpc.call('plugins.link', { id })
        .then((link) => ({ url: new URL(link.url, new URL(sandboxSrc('x', 0), location.href)).href, until: link.expiresAt }));
    address.then(
      (next) => { if (!cancelled) { expiresAt.current = next.until; loads.current = 0; setError(undefined); setFetched(next.url); } },
      (failure: unknown) => { if (!cancelled) setError(errorText(failure)); },
    );
    return () => { cancelled = true; };
  }, [id, request]);

  const refetch = () => { setError(undefined); setFetched(undefined); setRequest((n) => n + 1); };
  /** Each load of the frame: one that reloaded itself after its address ended gets a new one. */
  const loaded = () => { if (!desktop && ++loads.current > 1 && Date.now() >= expiresAt.current - 5_000) refetch(); };
  return { src, error, refetch, loaded };
}
