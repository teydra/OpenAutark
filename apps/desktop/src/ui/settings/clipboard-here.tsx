// The shared clipboard's switch (30.12.2026), one per device: on a PC the RPC myId.clipboard (runtime/clipboard/ does the work),
// in the Android app its own (page → app {t:'clipboard', on?}, app → page {t:'clipboard', on}; NativePort, clipboard/).
// Owns: the row, shown only where the device has one. Never: a list of what was copied.

import { useEffect, useState } from 'preact/hooks';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { isAndroidApp } from '../pwa/native.ts';
import { askNative } from '../pwa/native-port.ts';
import { Group, Row, Toggle, useBusy } from './controls.tsx';

const LABEL = 'Shared clipboard';
const PC_HINT = 'Text and pictures you copy can be pasted on your other devices while they are connected. Passwords marked as secret stay here.';
const PHONE_HINT = 'What you copy on your other devices can be pasted here. To send from this phone, mark text and tap Autark, or share a picture to My clipboard.';

/** The switch as it stands, after setting it if `value` is given; undefined: this device has none, or did not say. */
function ask(value?: boolean): Promise<boolean | undefined> {
  const set = value === undefined ? {} : { on: value };
  if (isAndroidApp()) return askNative('clipboard', { t: 'clipboard', ...set }, 3_000, undefined, (msg) => (typeof msg.on === 'boolean' ? msg.on : undefined));
  return can('myId.clipboard') ? rpc.call('myId.clipboard', set).then((now) => now.on) : Promise.resolve(undefined);
}

export function ClipboardHere() {
  const [busy, run] = useBusy();
  const [on, setOn] = useState<boolean | undefined>(undefined);
  useEffect(() => { void ask().then(setOn, () => undefined); }, []);
  if (on === undefined) return null;
  const flip = async (value: boolean) => {
    const now = await run(() => ask(value));
    if (now !== undefined) setOn(now);
  };
  const row = (
    <Row label={LABEL} hint={isAndroidApp() ? PHONE_HINT : PC_HINT}>
      <Toggle checked={on} label={LABEL} disabled={busy} onChange={(value) => void flip(value)} />
    </Row>
  );
  return isAndroidApp() ? <Group>{row}</Group> : row;
}
