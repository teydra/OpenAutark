// Settings › General › Behavior, Linux: one line when Autark runs without Chromium's sandbox (host/linux-sandbox.ts) – never
// silently (task 25.1.56) – and, where a command fixes it, that command to copy. A start is never blocked for it.
// Owns: that row. Never: runs the command.

import { systemInfo } from '../lib/store.ts';
import { act, ActionButton, Row } from './controls.tsx';
import { pushToast } from '../lib/toasts.ts';

export function SandboxRow() {
  const off = systemInfo.value?.sandboxOff;
  if (!off) return null;
  const fix = off.fix;
  return (
    <Row label="Browser sandbox is off" stack={fix !== undefined} hint={fix
      ? <>Websites in Autark's browser are not walled off from this PC. Run this once in a terminal, then quit Autark from its tray icon and open it again:<code class="set-command">{fix}</code></>
      : "Websites in Autark's browser are not walled off from this PC. Autark was started with --no-sandbox."}>
      {fix && <ActionButton label="Copy command" onClick={() => void act(async () => { await navigator.clipboard.writeText(fix); pushToast({ title: 'Copied' }); }, 'Could not copy')} />}
    </Row>
  );
}
