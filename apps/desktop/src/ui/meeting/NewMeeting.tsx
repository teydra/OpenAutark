// "+ New meeting" (calls/CallsPage.tsx): the meeting's name and, when it is held elsewhere, its own Google Meet, Teams or
// Zoom link (CEO wish C35); then the new meeting's screen opens.
// Owns: this form. Never: changes a meeting that is there (MeetingSettings.tsx).

import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { OUTSIDE_LINK_HELP, outsideLinkOf } from '../../shared/model/meeting-addresses.ts';
import { Panel, PanelActions } from '../lib/panel.tsx';
import { rpc } from '../lib/rpc.ts';
import { upsertChat } from '../lib/store.ts';
import { openMeeting } from './open-meeting.ts';

/** Whether the form is open. */
export const newMeeting = signal(false);

export function NewMeeting() {
  const [title, setTitle] = useState('');
  const [typed, setTyped] = useState('');
  const [badLink, setBadLink] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const close = () => { newMeeting.value = false; };
  const create = async () => {
    if (!title.trim() || busy) return;
    const outsideLink = outsideLinkOf(typed);
    if (typed.trim() && !outsideLink) { setBadLink(true); return; }
    setProblem('');
    setBusy(true);
    try {
      const chat = await rpc.call('chats.create', { title: title.trim(), agentIds: [], room: true, ...(outsideLink ? { outsideLink } : {}) });
      const summary = await rpc.call('chats.get', { id: chat.id }).catch(() => null);
      if (summary) upsertChat(summary);
      close();
      openMeeting(chat.id);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Meeting could not be created');
      setBusy(false);
    }
  };
  return (
    <Panel open onClose={close} title="New meeting">
      <form id="new-meeting" class="new-meeting-form" onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <label class="field-label" for="new-meeting-name">Meeting name</label>
        <input id="new-meeting-name" class="input" maxLength={120} autoFocus value={title} onInput={(event) => setTitle(event.currentTarget.value)} />
        <label class="field-label" for="new-meeting-link">Google Meet, Teams or Zoom link (optional)</label>
        <input id="new-meeting-link" class="input" placeholder="Link, Meet code or Zoom number" value={typed} aria-invalid={badLink} onInput={(event) => { setTyped(event.currentTarget.value); setBadLink(false); }} />
        {badLink && <p class="new-meeting-problem" role="alert">{OUTSIDE_LINK_HELP}</p>}
        <PanelActions message={problem}>
          <button type="button" class="button secondary" onClick={close}>Cancel</button>
          <button form="new-meeting" type="submit" class="button primary" disabled={!title.trim() || busy}>Create</button>
        </PanelActions>
      </form>
    </Panel>
  );
}
