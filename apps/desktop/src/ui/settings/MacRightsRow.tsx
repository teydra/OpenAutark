// Settings › General › Behavior in the Mac's own window (22.12.2026): what macOS still keeps from Autark, and the button that
// opens Autark's window for it (main/mac-rights/) – the way back after the person closed that window.
// Owns: that row. Never: opens System Settings itself.

import { bridge } from '../lib/platform.ts';
import { macRights } from '../shell/mac-rights-notice.ts';
import { act, ActionButton, Row } from './controls.tsx';
import { macRightsRow } from './mac-rights-view.ts';

export function MacRightsRow() {
  const view = macRightsRow(macRights.value);
  if (!view) return null;
  return (
    <Row label="macOS permissions" hint={view.hint}>
      {view.open && <ActionButton label="Turn on" onClick={() => void act(async () => bridge?.macRights?.show(), 'Could not open the window')} />}
    </Row>
  );
}
