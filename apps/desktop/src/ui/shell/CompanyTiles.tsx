// The companies that lie only on the person's other devices, as small tiles under the companies of this device in the profile
// menu (ProfileMenu.tsx; Stanislaus 23.12.2026), the same on the PC and the phone: two in a row, each with its picture and name
// only, grey because it is not here. A press marks one and opens a strip under its row of two: the device that has it and "Add to
// this device" – or, where that cannot be pressed now, only the line that says why. One that is in offers "Open". One that failed,
// or needs an Accept or its device turned on, stands open with that line if the answer came while the menu was closed.
// The one place for them (Stanislaus 24.12.2026: Settings › Devices belongs to the open company), so without a tile one quiet
// line says how it stands: looking, none found, or why the look failed – it looks again by itself.
// Owns: the tiles' look and which one is open. Never: who may add, what adding does or the words (settings/company-offers.ts).

import { Fragment } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Button, Spinner } from '../lib/ui.tsx';
import { loadNews, olderText } from '../settings/company-load.ts';
import { addingOne, addOffer, askForOffer, canAdd, oldOffer, missedOffer, offerLine, offersFailed, offerSteps, openAdded, stopOffer, type OfferRow } from '../settings/company-offers.ts';
import { act } from '../settings/controls.tsx';
import { Badge } from './LocalProfile.tsx';

const TITLE_ID = 'company-tiles-title';
const STRIP_ID = 'company-strip';
/** As the strip opens the menu grows upwards, and the second press of a double click lies on its button: one that soon is none. */
const SETTLE_MS = 400;

/** `rows`: none before the first answer. `close`: closes the menu, before a company opens. */
export function CompanyTiles(props: { rows: OfferRow[] | undefined; close: () => void }) {
  const [opened, setOpened] = useState(missedOffer);
  const tile = useRef<HTMLButtonElement>(null); // the opened one
  const rows = props.rows ?? [];
  const at = rows.findIndex((row) => row.key === opened);
  const under = at < 0 ? -1 : Math.min(at | 1, rows.length - 1); // the last tile of its row of two
  return (
    <>
      <div class="menu-title" id={TITLE_ID}>On your other devices</div>
      {!rows.length && <p class="company-tiles-none" role="status">{offersFailed.value ?? (props.rows ? 'No other companies found.' : <><Spinner inline label="" /> Looking on your other devices</>)}</p>}
      {rows.length > 0 && <div class="company-tiles" role="group" aria-labelledby={TITLE_ID}>
        {rows.map((row, index) => (
          <Fragment key={row.key}>
            <button ref={index === at ? tile : undefined} type="button" role="menuitem" class="company-tile" title={row.name}
              aria-expanded={index === at} aria-controls={index === at ? STRIP_ID : undefined}
              onClick={(event) => { if (event.detail < 2) setOpened(index === at ? undefined : row.key); }}>
              <Badge name={row.name} photo={row.icon} square /><span>{row.name}{row.load && (row.load.stage !== 'asking' || row.adding !== undefined) ? ' · Loading…' : ''}</span>
            </button>
            {index === under && <Strip key={opened} row={rows[at]!} close={props.close} onAdd={() => tile.current?.focus({ preventScroll: true })} />}
          </Fragment>
        ))}
      </div>}
      {loadNews.value.older?.filter((name) => !rows.some((row) => oldOffer(row) && row.on === name)).map((name) =>
        <p class="company-tiles-none">{olderText(name)}</p>)}
    </>
  );
}

/** Under the opened tile's row; `onAdd`: its button goes with the press, so the focus moves to the tile. */
function Strip({ row, close, onAdd }: { row: OfferRow; close: () => void; onAdd: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const since = useRef(Date.now());
  const now = offerSteps.value.get(row.key);
  const [stop, setStop] = useState<string>();
  const confirm = !!stop && stop === row.load?.operation && now?.at !== 'in';
  useLayoutEffect(() => { // in sight, where the menu scrolls
    const menu = ref.current?.closest('.popover');
    const beyond = menu ? ref.current!.getBoundingClientRect().bottom + 8 - menu.getBoundingClientRect().bottom : 0;
    if (beyond > 0) menu!.scrollTop += beyond;
  }, []);
  const press = (run: () => void) => (event: MouseEvent) => { if (!event.detail || Date.now() - since.current > SETTLE_MS) run(); }; // detail 0: by key
  return (
    <div ref={ref} id={STRIP_ID} class="company-strip">
      <span role="status">{confirm ? `Stop adding ${row.name}? Downloaded data goes to the recycle bin. This PC keeps an unanswered request for your next try.` : offerLine(row, now)}</span>
      {row.load?.operation && now?.at !== 'in' && <Button role="menuitem" class="small" disabled={row.load.stage === 'busy'} onClick={press(() => {
        if (!confirm) { since.current = Date.now(); setStop(row.load?.operation); return; }
        setStop(undefined);
        void act(() => stopOffer(row), 'Could not stop adding the company');
      })}>{confirm ? 'Stop adding' : 'Stop'}</Button>}
      {confirm && <Button role="menuitem" class="small" onClick={press(() => setStop(undefined))}>Keep loading</Button>}
      {!confirm && canAdd(row, now) && <Button role="menuitem" variant="primary" class="small" disabled={addingOne()} onClick={press(() => { onAdd(); void addOffer(row); })}>{oldOffer(row) ? 'Add with Accept' : 'Add to this device'}</Button>}
      {!confirm && now?.at === 'failed' && now.join && <Button role="menuitem" class="small" onClick={press(() => { onAdd(); void askForOffer(row); })}>Ask to join</Button>}
      {!confirm && now?.at === 'elsewhere' && <Button role="menuitem" class="small" onClick={press(() => { close(); void act(() => openAdded(now.company), 'Could not open the window'); })}>Show</Button>}
      {now?.at === 'in' && <Button role="menuitem" variant="primary" class="small" onClick={press(() => { close(); void act(() => openAdded(now.id), 'Could not open the company'); })}>Open</Button>}
    </div>
  );
}
