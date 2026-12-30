// Questions only: what a device loaded stands at the person's devices (devices.tsx). Remove always opens the normal review of this device.
// Owns: the questions about the person's devices in the menu. Never: removes a device by itself.
import type { MyDevice, MyId } from '../../../shared/model/my-id.ts';
import { Button } from '../../lib/ui.tsx';
import { loadNews, mine, warningText } from '../../settings/company-load.ts';
import { act } from '../../settings/controls.tsx';

const deviceOf = (state: MyId, key: string) => state.devices.find((entry) => entry.key === key);
/** The questions there are: without one the menu has no section for them. */
export const waitingLines = (state: MyId) => loadNews.value.waiting.filter(({ key }) => deviceOf(state, key));

export function LoadNotices({ state, remove, show }: { state: MyId; remove(device: MyDevice): void; show?: () => void }) {
  const review = (entry: MyDevice) => !entry.here &&
    <Button role="menuitem" class="small" onClick={() => remove(entry)}>Remove {entry.name || 'device'}</Button>;
  return <>
    {waitingLines(state).map(({ key, by, byName }) => {
      const row = deviceOf(state, key);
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
  </>;
}
