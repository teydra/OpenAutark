// An open model page (ModelSetup.tsx: the first run's AI card, Settings › Models) notices a local model server that was
// started or stopped after the scan, or got its first model (01.01.2027, 3.1.125: an Ollama started after Autark never
// showed up, the person had to add it by hand). Every few seconds while the window is in view, and when the person comes
// back to it, the runtime looks at this PC's local ports only (accounts.detect { local }).
// Owns: when it looks and whether the answer is news. Never: a full scan, accounts, or anything drawn.

import { useEffect, useRef } from 'preact/hooks';
import type { DetectionReport } from '../../shared/model/providers.ts';
import { rpc } from '../lib/rpc.ts';

export const LOOK_EVERY_MS = 5_000;

/** Whether the servers, or the models they hold, differ. */
export const serversChanged = (before: DetectionReport | null, next: DetectionReport): boolean =>
  JSON.stringify(before?.localServers ?? []) !== JSON.stringify(next.localServers);

/** `where`: the PC the page speaks for; another one starts anew. `changed` gets the report that brings news. */
export function useServerLook(on: boolean, where: string, report: DetectionReport | null, changed: (next: DetectionReport) => Promise<void>): void {
  const latest = useRef({ report, changed });
  latest.current = { report, changed };
  useEffect(() => {
    if (!on) return undefined;
    let over = false;
    let looking = false;
    const look = async () => {
      if (looking || document.visibilityState !== 'visible') return;
      looking = true;
      try {
        const next = await rpc.call('accounts.detect', { local: true });
        if (!over && serversChanged(latest.current.report, next)) await latest.current.changed(next);
      } catch { /* the next look tries again */ } finally { looking = false; }
    };
    const timer = setInterval(() => void look(), LOOK_EVERY_MS);
    const back = () => void look();
    window.addEventListener('focus', back);
    return () => { over = true; clearInterval(timer); window.removeEventListener('focus', back); };
  }, [on, where]);
}
