// My devices in the account view (AccountView.tsx): every device of this person, what happened to the list, "Add a device" and
// "Use another My ID" (design 1.5, 1.7). Remove asks once, in a view of its own, and shows what that device had let in: nothing
// is ticked, because a thief's back door must not stay by a careless press; ticked ones stay. When the list has become another
// one meanwhile, it asks anew with the new list; when this device may remove no more, it says so and offers nothing to press.
// Owns: these rows and the question before a removal. Never: a device out of a company – that is Settings › Devices.

import { useEffect, useState } from 'preact/hooks';
import type { MyDevice, MyId, MyIdFalls } from '../../../shared/model/my-id.ts';
import { dayMonth, seenTime } from '../../lib/format.ts';
import { Icon } from '../../lib/icons.tsx';
import type { IconName } from '../../lib/icons.tsx';
import { Button, Spinner } from '../../lib/ui.tsx';
import { loadedText, loadNews, missedText } from '../../settings/company-load.ts';
import { pcUsers } from '../../settings/settings-lists.ts';
import { errorText } from '../../lib/rpc-error.ts';
import { Row, useSubmit } from '../../settings/controls.tsx';
import { BackRow, ShowButton, whole } from './bar.tsx';
import type { Speaker } from './bar.tsx';
import { askMyId, onPhone } from './door.ts';
import { andLoad } from './state.ts';
import { behindLine, deviceLine, deviceName, EACH_USER, fallLine, fallsLine, LIST_CHANGED, newsLine, NOT_REMOVED, removeLabel } from './words.ts';

const NEWS_SHOWN = 3;
const iconOf = (device: Pick<MyDevice, 'kind'>): IconName => (device.kind === 'phone' ? 'device-mobile' : 'monitor');
const newestFirst = (state: MyId) => [...state.news].sort((a, b) => b.at - a.at);
const ownName = (state: MyId) => state.devices.find((device) => device.here)?.name;

/** The newest line of what happened, for the menu's first view; undefined once it is a day old. */
export function freshNews(state: MyId, now = Date.now()): string | undefined {
  const newest = newestFirst(state)[0];
  return newest && now - newest.at < 86_400_000 ? newsLine(newest, dayMonth, ownName(state)) : undefined;
}

/** What happened, without what a row above says already ("Left on 3 Dec"). */
function News(props: { state: MyId }) {
  const says = (name: string) => props.state.devices.some((device) => device.left && device.name === name);
  const news = newestFirst(props.state).filter((line) => line.what !== 'left' || !says(line.device)).slice(0, NEWS_SHOWN);
  const removal = news.findIndex((line) => line.what === 'removed');
  const behind = behindLine(props.state.devices, removal >= 0);
  const loads = loadNews.value.loads.filter((one) => !props.state.devices.some((device) => device.here && device.key === one.person)).slice(0, NEWS_SHOWN);
  if (!news.length && !behind && !loads.length) return null;
  return (
    <ul class="my-id-news" aria-label="What happened">
      {news.map((line, index) => (
        <li key={line.id}>{newsLine(line, dayMonth, ownName(props.state))}{line.what !== 'left' && <span> · {seenTime(line.at)}</span>}{index === removal && behind && <small>{behind}</small>}</li>
      ))}
      {removal < 0 && behind && <li>{behind}</li>}
      {loads.map((one) => <li key={one.holder + one.id}>{loadedText(one)}<span> · {seenTime(one.at)}</span>{missedText(one).map((text) => <small>{text}</small>)}</li>)}
    </ul>
  );
}

export function MyDevices(props: { state: MyId; speaker?: Speaker; onAdd: () => void; onOther: () => void; onRemove: (device: MyDevice) => void }) {
  const { state, speaker } = props;
  return (
    <>
      <div role="group" aria-label="My devices">
        <div class="menu-title">My devices</div>
        {state.devices.map((device) => (
          <Row key={device.key} class="own-device"
            label={<><Icon name={iconOf(device)} size={18} class="device-icon" /><span class="own-device-name">{deviceName(device)}</span></>}
            hint={<span class="device-state"><span class={`dot ${device.here || (device.online && !device.left) ? 'online' : 'offline'}`} aria-hidden="true" /><span>{deviceLine(device, seenTime, dayMonth)}</span></span>}>
            {!device.here && !speaker && <button type="button" class="button secondary small" aria-label={`Remove ${deviceName(device)}`} onClick={() => props.onRemove(device)}>Remove</button>}
          </Row>
        ))}
        <News state={state} />
        {!onPhone() && pcUsers.value && <p class="my-id-news">{EACH_USER}</p>}
      </div>
      <div class="menu-section my-id-steps">
        {state.number && <button type="button" class="menu-item" onClick={props.onAdd}><Icon name="plus" size={18} /><span class="menu-label">Add a device</span></button>}
        {speaker
          ? <div class="my-id-row"><span>{speaker.name ? `To change this, open ${speaker.name}` : 'To change this, open the other window'}</span><ShowButton speaker={speaker} /></div>
          : <button type="button" class="menu-item" onClick={props.onOther}><Icon name="user" size={18} /><span class="menu-label">Use another My ID</span></button>}
      </div>
    </>
  );
}

function Fall(props: { fall: MyIdFalls; removed: string; ticked: boolean; disabled: boolean; onTick: (ticked: boolean) => void }) {
  return (
    <label class="my-id-fall">
      <input type="checkbox" checked={props.ticked} disabled={props.disabled} onChange={(event) => props.onTick(event.currentTarget.checked)} />
      <span><span class="own-device-name">{deviceName(props.fall)}</span><small>{fallLine(props.fall, dayMonth, props.removed)}</small></span>
    </label>
  );
}

/** The button that had the focus is gone: its answer takes it. */
const takesFocus = (line: HTMLElement | null) => line?.focus({ preventScroll: true });

export function RemoveView(props: { device: MyDevice; onBack: () => void; onRemoved: () => void }) {
  const { key } = props.device;
  const name = deviceName(props.device);
  const [falls, setFalls] = useState<MyIdFalls[]>();
  const [mine, setMine] = useState<ReadonlySet<string>>(new Set());
  const [changed, setChanged] = useState(false);
  const [full, setFull] = useState(false);
  const [failed, setFailed] = useState('');
  const form = useSubmit();
  const load = async () => {
    setFalls(undefined); setMine(new Set()); setFailed('');
    try { setFalls((await askMyId('myId.falls', { key })).falls); } catch (cause) { setFailed(errorText(cause)); }
  };
  useEffect(() => { void load(); }, [key]);
  const remove = () => void form.submit(async () => {
    if (!falls) return;
    const answer = await andLoad(askMyId('myId.remove', { key, asked: falls.map((fall) => fall.key), mine: falls.filter((fall) => mine.has(fall.key)).map((fall) => fall.key) }));
    if ('ok' in answer) { props.onRemoved(); return; }
    if (answer.no === 'full') { setFull(true); return; }
    setChanged(true);
    await load();
  });
  const tick = (fall: string, ticked: boolean) => setMine((now) => { const next = new Set(now); if (ticked) next.add(fall); else next.delete(fall); return next; });
  if (full) {
    return (
      <>
        <BackRow onBack={props.onBack} />
        <div class="my-id-body">
          <p class="my-id-question">Remove {name}?</p>
          <p ref={takesFocus} tabIndex={-1} role="alert">{whole(NOT_REMOVED)}</p>
        </div>
      </>
    );
  }
  return (
    <>
      <BackRow onBack={props.onBack} />
      <div class="my-id-body">
        <p data-first tabIndex={-1} class="my-id-question">Remove {name}?</p>
        {changed && <p role="alert">{LIST_CHANGED}</p>}
        {!falls && !failed && <Spinner size={16} />}
        {falls && falls.length > 0 && (
          <div role="group" aria-label={`Let in by ${name}`}>
            <p>{fallsLine(name, falls.length)}</p>
            {falls.map((fall) => <Fall key={fall.key} fall={fall} removed={name} ticked={mine.has(fall.key)} disabled={form.busy} onTick={(ticked) => tick(fall.key, ticked)} />)}
          </div>
        )}
        <p class="my-id-small">{whole('It keeps the companies it has. Remove it in Settings › Devices too.')}</p>
        {(failed || form.error) && <p class="my-id-error" role="alert">{failed || form.error}</p>}
        {failed ? <Button onClick={() => void load()}>Try again</Button>
          : <Button variant="danger" busy={form.busy} disabled={!falls} onClick={remove}>{removeLabel(1 + (falls ? falls.length - mine.size : 0))}</Button>}
      </div>
    </>
  );
}
