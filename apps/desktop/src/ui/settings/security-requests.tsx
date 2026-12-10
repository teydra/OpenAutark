// Settings › Security › Waiting requests (owner 19.11.2026: "Er kann entweder akzeptieren für dieses Mal oder halt
// standardmäßig diese Einstellung akzeptieren oder diesen Ort standardmäßig akzeptieren"): the approval requests still
// waiting for the person (security.requests) – who, what, which switch holds it – with the to-do's answers (Allow once,
// Always: <switch>, Always: <place>, Decline) sent to security.answer. Each request is also a to-do on the Tasks page; the list
// loads again on the to-do and settings events and after a reconnect (never on a timer), so an answer given there
// leaves here too.
// Owns: this group and the window's one waiting-request list (useRequests; the ask card's trust-switch.tsx reads it
// too). Never: decides a request (the runtime does), or posts a chat line.

import { useState } from 'preact/hooks';
import type { ApprovalRequest } from '../../shared/api/methods-security-mode.ts';
import type { ApprovalAnswer } from '../../shared/model/security-settings.ts';
import { fullDate, logTime } from '../lib/format.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { Button } from '../lib/ui.tsx';
import { liveList } from '../lib/use-load.ts';
import { act, Group, Note, Row } from './controls.tsx';
import { answerOptions } from './security-model.ts';
import { settings } from '../lib/store.ts';
import { DETAILS_WORD, permissionLang, switchLabel } from '../../shared/text/permission-words.ts';

/** The waiting requests: a liveList (lib/use-load.ts) read again on the events that can change them and after a reconnect. */
const requestList = liveList<'security.requests', ApprovalRequest>({ method: 'security.requests', reread: ['task.upserted', 'task.removed', 'settings.updated'] });

/** The waiting requests, or null where this session may not read them (undefined until the first answer). */
export function useRequests(): [ApprovalRequest[] | null | undefined, () => void] {
  const list = requestList.use();
  const shown = !can('security.requests') ? null : requestList.loaded.value ? list : requestList.error.value ? null : undefined;
  return [shown, requestList.reload];
}

function RequestRow(props: { request: ApprovalRequest; answerable: boolean; onAnswered: () => void }) {
  const { request } = props;
  const [busy, setBusy] = useState<ApprovalAnswer | null>(null);
  const answer = (choice: ApprovalAnswer) => {
    if (busy) return;
    setBusy(choice);
    void act(() => rpc.call('security.answer', { id: request.id, answer: choice }), 'Could not answer the request')
      .finally(() => { setBusy(null); props.onAnswered(); });
  };
  const lang = permissionLang(settings.value?.profile?.language);
  const hint = <>{switchLabel(request.capability, lang)} · <span title={fullDate(request.at)}>{logTime(request.at)}</span></>;
  // 3.4.26: the plain sentence first; the exact step (a command with its line breaks) behind Details
  const what = (
    <span class="sec-request-what">
      {/* a phone ask names the agent itself ("Sara wants to tap …"): once is enough */}
      {request.sentence?.startsWith(`${request.agentName} `) ? null : <><b>{request.agentName}</b> </>}{request.sentence || request.summary}
      <details class="ask-detail"><summary>{DETAILS_WORD}</summary><pre>{request.detail || request.summary}</pre></details>
    </span>
  );
  return (
    <Row label={what} hint={hint} reserve stack class="sec-request">
      {props.answerable
        ? (
          <span class="sec-request-answers">
            {answerOptions(request, lang).map((option) => (
              <Button key={option.answer} variant={option.answer === 'once' ? 'primary' : option.answer === 'decline' ? 'ghost' : 'secondary'}
                class="small sec-answer" title={option.title ?? option.label} busy={busy === option.answer} disabled={busy !== null}
                onClick={() => answer(option.answer)}>
                {option.label}
              </Button>
            ))}
          </span>
        )
        : <Note>Waiting for an answer on the PC</Note>}
    </Row>
  );
}

export function RequestsGroup() {
  const [list, reload] = useRequests();
  if (list === null) return null; // this session may not read them
  const answerable = can('security.answer');
  return (
    <Group title="Waiting requests" hint="What an agent needs that is closed now. Each also waits on the Tasks page; an answer there or here counts once.">
      {!list?.length
        ? <Row label="" stack><Note>{list ? 'Nothing is waiting.' : ''}</Note></Row>
        : list.map((request) => <RequestRow key={request.id} request={request} answerable={answerable} onAnswered={reload} />)}
    </Group>
  );
}
