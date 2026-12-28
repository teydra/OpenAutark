// The buttons of a phone or app call in its meeting: Answer and Decline while it rings, Hang up once it is on – those the
// phone says it can do (settings.source.can) – and, on a call with the owner's chosen agent, letting that AI talk on
// it or taking the call back, also before that AI has answered it (settings.source.talk). Only for the person whose call it is.
// Owns: these buttons. Never: decides what the phone or the AI can do (runtime/calls/app/).

import { useState } from 'preact/hooks';
import type { AppCallAction, AppCallTalkAction } from '../../shared/model/app-calls.ts';
import type { Conversation } from '../../shared/model/chat.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { can } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { act } from '../settings/controls.tsx';

type Action = AppCallAction | AppCallTalkAction;
const LABEL: Record<Action, string> = { answer: 'Answer', decline: 'Decline', hangup: 'Hang up', talk: 'Let my AI talk', myself: 'Talk myself' };
const FAILED: Record<Action, string> = {
  answer: 'Could not answer the call', decline: 'Could not decline the call', hangup: 'Could not hang up the call',
  talk: 'Your AI could not take the call', myself: 'Could not give the call back to you',
};

export function AppCallBar({ chat }: { chat: Conversation }) {
  const [busy, setBusy] = useState<Action | null>(null);
  const talk = chat.settings.source?.talk;
  const actions: Action[] = [...(talk ? [talk === 'ready' ? 'talk' as const : 'myself' as const] : []), ...(chat.settings.source?.can ?? [])];
  // createdBy is 'human' in the view of the one whose phone rang, for this PC's person and for everyone else alike.
  if (!actions.length || chat.archivedAt || chat.createdBy !== HUMAN_ID || !can('appCalls.act')) return null;
  const rings = actions.includes('answer');
  const run = async (action: Action) => {
    setBusy(action);
    await act(() => rpc.call('appCalls.act', { meetingId: chat.id, action }), FAILED[action]);
    setBusy(null);
  };
  // While the AI is still taking the call, taking it back and hanging up stay possible.
  return (
    <div class="app-call-bar" role="group" aria-label="This call on your phone">
      {talk === 'connecting' && <span class="app-call-wait" role="status">{rings ? 'Your AI is about to answer' : 'Connecting your AI – you’re still on the line'}</span>}
      {actions.map((action) => (
        <button key={action} type="button" class={`app-call-${action}`} disabled={busy !== null && (busy !== 'talk' || action === 'talk')} onClick={() => void run(action)}>{LABEL[action]}</button>
      ))}
    </div>
  );
}
