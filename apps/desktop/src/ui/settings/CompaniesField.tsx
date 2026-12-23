// "Companies" at the bottom of Settings › Devices, folded (Stanislaus 23.12.2026): every company the person has on their
// other devices and not on this one, each with its icon, the device that has it and "Add to this device" – one tap, no code.
// A new company no longer comes to the other devices by itself; here it is picked. One whose device is offline, or that
// needs an Accept, says so in its one line (company-offers.ts).
// Owns: the field's look. Never: how an offer comes or what a tap does (company-offers.ts).

import { useEffect, useState } from 'preact/hooks';
import { deviceList } from '../lib/devices.ts';
import { Icon } from '../lib/icons.tsx';
import { platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { Badge, knownUser } from '../shell/LocalProfile.tsx';
import { addingOne, addOffer, here, isAdding, lookForOffers, offerLine, offerRows, offersFailed, offerSteps, openAdded, phoneOffers, startOffers, type OfferRow } from './company-offers.ts';
import { act, ActionButton, Row } from './controls.tsx';

/** While the field is open it looks again this often: nothing tells this device what changes on another one. */
const LOOK_MS = 20_000;
/** … and this often while a company is on its way that was tapped before this page opened. */
const ADDING_LOOK_MS = 5_000;

/** The join of shell/LocalProfile.tsx with the code filled in: a window of its own opens and asks a device of the company. */
async function askToJoin(code: string): Promise<void> {
  const known = knownUser((await rpc.call('companies.list', { facts: true })).companies);
  await rpc.call('profiles.createCompany', { start: 'join', code, ...(known ? { profileId: known.id } : { name: settings.peek()?.profile.name ?? '' }) });
}

export function CompaniesField() {
  return (platform === 'desktop' ? can('companies.offers') : phoneOffers()) ? <Field /> : null;
}

function Field() {
  const [open, setOpen] = useState(false);
  const online = deviceList.items.value.filter((device) => device.status === 'online').map((device) => device.id).join();
  useEffect(startOffers, []);
  useEffect(() => { void lookForOffers(); }, [online, open]);
  const rows = offerRows.value;
  const adding = rows?.some((row) => row.adding !== undefined) ?? false;
  useEffect(() => {
    if (!open) return undefined;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void lookForOffers(); }, adding ? ADDING_LOOK_MS : LOOK_MS);
    return () => clearInterval(timer);
  }, [open, adding]);
  const left = rows?.filter((row) => offerSteps.value.get(row.key)?.at !== 'in').length ?? 0;
  return (
    <section class="set-group" id="settings-companies">
      <h3 class="companies-head">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'caret-down' : 'caret-right'} size={14} /><span>Companies</span>
          {left > 0 && <span class="companies-left">{left} to add</span>}
        </button>
      </h3>
      {open && <>
        <p class="set-group-hint">On your other devices and not on this {here()} yet.</p>
        <div class="set-rows">
          {rows?.map((row) => <CompanyOffer key={row.key} row={row} />)}
          {!rows?.length && <p class="companies-none" role="status">{offersFailed.value ?? (rows ? 'No other companies found.' : 'Looking on your other devices…')}</p>}
        </div>
      </>}
    </section>
  );
}

function CompanyOffer({ row }: { row: OfferRow }) {
  const now = offerSteps.value.get(row.key);
  const busy = isAdding(row, now);
  const taps = busy || (!row.off && now?.at !== 'asking' && now?.at !== 'in');
  return (
    <Row class="company-offer" label={<><Badge name={row.name} photo={row.icon} square size={28} /><span class="company-offer-name">{row.name}</span></>}
      hint={<span role="status">{offerLine(row, now)}</span>}>
      {taps && <ActionButton label={`Add to this ${here()}`} variant="secondary" busy={busy} disabled={!busy && addingOne()} onClick={() => void addOffer(row, askToJoin)} />}
      {now?.at === 'in' && <ActionButton label="Open" variant="secondary" onClick={() => void act(() => openAdded(now.id), 'Could not open the company')} />}
    </Row>
  );
}
