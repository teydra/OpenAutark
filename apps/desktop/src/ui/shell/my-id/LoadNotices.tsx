// Receipts and questions only. Remove always opens the normal review of this device.
// Owns: the notices under the person's devices. Never: removes a device by itself.
import type { MyDevice, MyId } from '../../../shared/model/my-id.ts';
import { Button } from '../../lib/ui.tsx';
import { loadedText, loadNews, mine, missedText, warningText } from '../../settings/company-load.ts';
import { act } from '../../settings/controls.tsx';

const deviceOf = (state: MyId, key: string) => state.devices.find((entry) => entry.key === key);
/** What there is to say here: this device's own loads say nothing, and without a line the menu has no section for them. */
export function loadLines(state: MyId) {
  const { loads, waiting } = loadNews.value;
  return { loads: loads.filter((one) => !deviceOf(state, one.person)?.here), waiting: waiting.filter(({ key }) => deviceOf(state, key)) };
}

export function LoadNotices({ state, remove, show }: { state: MyId; remove(device: MyDevice): void; show?: () => void }) {
  const { loads, waiting } = loadLines(state);
  const device = (key: string) => deviceOf(state, key);
  const review = (entry?: MyDevice) => entry && !entry.here &&
    <Button role="menuitem" class="small" onClick={() => remove(entry)}>Remove {entry.name || 'device'}</Button>;
  return <>
    {waiting.map(({ key, by, byName }) => {
      const row = device(key);
      if (!row) return null;
      const name = row.name || 'This device';
      const source = byName || 'An old device';
      return <div key={key} class="company-strip">
        <span role="status">{warningText(source, name)}</span>
        {show ? <Button role="menuitem" class="small" onClick={show}>Show</Button> :
          <Button role="menuitem" class="small" onClick={() => void act(() => mine(state, key, by), 'Could not answer the question')}>It is mine</Button>}
        {review(row)}
      </div>;
    })}
    {loads.map((one) => <div key={one.holder + one.id} class="company-strip">
      <span>{loadedText(one)}{missedText(one).map((text) => <span> {text}</span>)}</span>
      {review(device(one.person))}
    </div>)}
  </>;
}
