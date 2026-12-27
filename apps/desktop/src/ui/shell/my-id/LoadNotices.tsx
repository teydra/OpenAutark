// Receipts and questions only. Remove always opens the normal review of this device.
// Owns: the notices under the person's devices. Never: removes a device by itself.
import type { MyDevice, MyId } from '../../../shared/model/my-id.ts';
import { Button } from '../../lib/ui.tsx';
import { loadedText, loadNews, mine, missedText, warningText } from '../../settings/company-load.ts';
import { act } from '../../settings/controls.tsx';

export function LoadNotices({ state, remove, show }: { state: MyId; remove(device: MyDevice): void; show?: () => void }) {
  const { loads, waiting } = loadNews.value;
  const device = (key: string) => state.devices.find((entry) => entry.key === key);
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
    {loads.filter((one) => !device(one.person)?.here).map((one) => <div key={one.holder + one.id} class="company-strip">
      <span>{loadedText(one)}{missedText(one).map((text) => <span> {text}</span>)}</span>
      {review(device(one.person))}
    </div>)}
  </>;
}
