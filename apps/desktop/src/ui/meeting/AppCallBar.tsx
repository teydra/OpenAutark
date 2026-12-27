// The buttons of a phone or app call in its meeting: Answer and Decline while it rings, Hang up once it is on – those the
// phone says it can do (settings.source.can), and only for the person whose call it is. The sound stays on the phone.
// Owns: these buttons. Never: decides what the phone can do (runtime/calls/app/).

import { useState } from 'preact/hooks';
import type { AppCallAction } from '../../shared/model/app-calls.ts';
import type { Conversation } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { can } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { act } from '../settings/controls.tsx';

const LABEL: Record<AppCallAction, string> = { answer: 'Answer', decline: 'Decline', hangup: 'Hang up' };

export function AppCallBar({ chat }: { chat: Conversation }) {
  const [busy, setBusy] = useState(false);
  const actions = chat.settings.source?.can;
  // createdBy is 'human' in the view of the one whose phone rang, for this PC's person and for everyone else alike.
  if (!actions?.length || chat.archivedAt || chat.createdBy !== HUMAN_ID || !can('appCalls.act')) return null;
  const run = async (action: AppCallAction) => {
    setBusy(true);
    await act(() => rpc.call('appCalls.act', { meetingId: chat.id, action }), `Could not ${LABEL[action].toLowerCase()} the call`);
    setBusy(false);
  };
  return (
    <div class="app-call-bar" role="group" aria-label="This call on your phone">
      {actions.map((action) => (
        <button key={action} type="button" class={`app-call-${action}`} disabled={busy} onClick={() => void run(action)}>{LABEL[action]}</button>
      ))}
    </div>
  );
}
