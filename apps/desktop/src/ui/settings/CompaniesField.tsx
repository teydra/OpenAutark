// "Companies" at the bottom of Settings › Devices, folded (Stanislaus 23.12.2026): every company the person has on their
// other devices and not on this one, each with its icon, the device that has it and "Add to this device" – one tap, no code.
// A new company no longer comes to the other devices by itself; here it is picked. One whose device is offline, or that
// needs an Accept, says so in its one line (company-offers.ts). The profile menu shows the same ones as tiles (shell/CompanyTiles.tsx).
// Owns: the field's look. Never: how an offer comes or what a tap does (company-offers.ts).

import { useState } from 'preact/hooks';
import { Icon } from '../lib/icons.tsx';
import { Spinner } from '../lib/ui.tsx';
import { Badge } from '../shell/LocalProfile.tsx';
import { addingOne, addOffer, canAdd, isAdding, offerLine, offerRows, offersFailed, offersHere, offerSteps, openAdded, useOffers, type OfferRow } from './company-offers.ts';
import { act, ActionButton, Row } from './controls.tsx';

export function CompaniesField() {
  return offersHere() ? <Field /> : null;
}

function Field() {
  const [open, setOpen] = useState(false);
  useOffers(true, open); // folded it looks once: the "N to add" beside its title
  const rows = offerRows.value;
  const left = rows?.filter((row) => offerSteps.value.get(row.key)?.at !== 'in').length ?? 0;
  return (
    <section class="set-group" id="settings-companies">
      <h3 class="fold-head">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'caret-down' : 'caret-right'} size={14} /><span>Companies</span>
          {left > 0 && <span class="fold-count">{left} to add</span>}
        </button>
      </h3>
      {open && <>
        <p class="set-group-hint">On your other devices and not on this device yet</p>
        <div class="set-rows">
          {rows?.map((row) => <CompanyOffer key={row.key} row={row} />)}
          {!rows?.length && <p class="companies-none" role="status">{offersFailed.value ?? (rows ? 'No other companies found.' : <><Spinner inline label="" /> Looking on your other devices</>)}</p>}
        </div>
      </>}
    </section>
  );
}

function CompanyOffer({ row }: { row: OfferRow }) {
  const now = offerSteps.value.get(row.key);
  const busy = isAdding(row, now);
  return (
    <Row class="company-offer" label={<><Badge name={row.name} photo={row.icon} square size={28} /><span class="company-offer-name">{row.name}</span></>}
      hint={<span role="status">{offerLine(row, now)}</span>}>
      {(busy || canAdd(row, now)) && <ActionButton label="Add to this device" variant="secondary" busy={busy} disabled={!busy && addingOne()} onClick={() => void addOffer(row)} />}
      {now?.at === 'in' && <ActionButton label="Open" variant="secondary" onClick={() => void act(() => openAdded(now.id), 'Could not open the company')} />}
    </Row>
  );
}
