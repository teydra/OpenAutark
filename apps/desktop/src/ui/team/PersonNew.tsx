// Team › Add person (#/team/person/new; F13, owner 15.11.2026: no pop-up over everything): a page in the main zone, on
// the phone a pushed screen with Back. A plain form – the person fields (person-fields.tsx: name, title, the role the
// owner gives, whom they report to) and Add, which makes the person (people.save) and opens their page.
// identity-sync P5 (30.11.2026): no code, QR, link or request rows here any more – a device joins the company in one
// way only, "Enter a code" with the Company ID or a person's My ID, and Accept names whose device it is (Settings ›
// Devices, settings/connect-incoming.tsx).
// Owns: this page. Never: pairs a device.

import { useState } from 'preact/hooks';
import { Header, backCell } from '../lib/header.tsx';
import { upsertPerson } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';
import { back, navigate } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { isMobile } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Button, EmptyState } from '../lib/ui.tsx';
import { phoneFeedbackCells } from '../feedback/cell.tsx';
import { newPersonOf } from './people-model.ts';
import { NEW_PERSON_FORM, PersonFields, type PersonForm } from './person-fields.tsx';

export function PersonNew() {
  const [form, setForm] = useState<PersonForm>(NEW_PERSON_FORM);
  const [busy, setBusy] = useState(false);
  const lead = isMobile.value ? backCell(back) : undefined;
  const header = <Header zone="main" class="person-header" lead={lead} title="Add person" cells={phoneFeedbackCells()} />;
  if (!can('people.save')) {
    return <div class="team-view person-view">{header}<div class="agent-scroll"><div class="agent-column"><EmptyState>People are added on a device of the company’s CEO.</EmptyState></div></div></div>;
  }
  const fresh = newPersonOf(form);
  const add = async () => {
    if (!fresh || busy) return;
    setBusy(true);
    try {
      const person = await rpc.call('people.save', { name: fresh.name, title: fresh.title ?? '', ...(fresh.managerId ? { managerId: fresh.managerId } : {}), ...(fresh.role ? { role: fresh.role } : {}) });
      upsertPerson(person);
      navigate({ view: 'team', personId: person.id }, { replace: true });
    } catch (error) {
      toastError(error, 'Could not add the person');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="team-view person-view person-new-view">
      {header}
      <div class="agent-scroll">
        <div class="agent-column">
          <form class="person-new" aria-label="Add person" onSubmit={(event) => { event.preventDefault(); void add(); }}>
            <PersonFields id="person-new" value={form} onChange={setForm} autoFocus />
            <div class="person-new-actions">
              <Button type="submit" variant="primary" busy={busy} disabled={!fresh}>Add</Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
