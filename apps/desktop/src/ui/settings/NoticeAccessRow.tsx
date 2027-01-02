// "Notification access on this phone": the switch of Autark Control that lets Autark notice a ringing call. Its guide asks for it once and
// lets one skip it; here it is later, without another install: beside the phone's switch for agents and where calls are set up.
// Owns: that row. Never: shows without the add-on, or in a browser (lib/call-watch.ts says null).

import { openCallAccess, useCallWatch } from '../lib/call-watch.ts';
import { Row } from './controls.tsx';

export function NoticeAccessRow() {
  const access = useCallWatch();
  return access === null ? null : (
    <Row label="Notification access on this phone" hint={access ? 'On' : 'Off: calls on this phone are not noticed.'}>
      <button type="button" class="button secondary small" onClick={openCallAccess}>Open Android settings</button>
    </Row>
  );
}
