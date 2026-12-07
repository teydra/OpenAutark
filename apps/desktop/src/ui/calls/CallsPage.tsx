// Calls rebuilt (DESIGN 07.12.2026 §2.2, owner: "outside a chat there is a call button too – at least on the phone, on the
// PC ideally as well"): the Calls destination (#/calls – a phone tab and a rail entry). Top to bottom: the running call
// as a green bar ("In call · Ava, Ben · 3:12 · Back to call"), calls ringing now (Accept / Decline), the big Call button
// (the call sheet in Whole-system mode, nothing picked: "Call everyone"), and the recent calls – who, when, how long, the
// one-line outcome; a tap opens the call's chat; missed calls in red.
// Owns: the page's markup. Never: starts audio itself (the sheet and IncomingCall.tsx do), keeps calls (calls.recent).

import { t } from '../lib/i18n.ts';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { RecentCall } from '../../shared/model/call-live.ts';
import { navigate } from '../lib/router.ts';
import { Icon } from '../lib/ui.tsx';
import { liveCalls } from '../chat/call/call-notices.ts';
import { talking } from '../chat/call/CallHeader.tsx';
import { inCallOpen, liveStates, loadRecent, rings } from './call-live-store.ts';
import { CallSheet } from './CallSheet.tsx';
import { recentRows, ringingNow } from './calls-page-model.ts';
import { runningLine } from './in-call-model.ts';
import { useNow } from './InCall.tsx';
import { acceptRing, declineRing } from './IncomingCall.tsx';

export function CallsPage() {
  const now = useNow();
  const button = useRef<HTMLButtonElement>(null);
  const [sheet, setSheet] = useState(false);
  const [recent, setRecent] = useState<RecentCall[] | null>(null);
  const [note, setNote] = useState<string | undefined>();
  const [gone, setGone] = useState<readonly string[]>([]);
  const ended = liveCalls.value.length; // a call that ends or rings anew reloads the list
  useEffect(() => { void loadRecent().then((answer) => { setRecent(answer.calls); setNote(answer.note); }); }, [ended]);
  const running = liveStates.value.filter((state) => state.state === 'running');
  const elsewhere = liveCalls.value.filter((call) => call.state === 'running' && !running.some((state) => state.callId === call.callId));
  const ringing = ringingNow(rings.value, now, talking).filter((call) => !gone.includes(call.callId));
  const rows = recentRows(recent ?? [], now);
  const back = (conversationId: string, callId: string) => { inCallOpen.value = callId; navigate({ view: 'chat', id: conversationId }); };
  return (
    <div class="calls-page">
      <div class="calls-scroll">
        {running.map((state) => (
          <button key={state.callId} type="button" class={`calls-running${state.stop ? ' stopped' : ''}`} onClick={() => back(state.conversationId, state.callId)}>
            <span class="call-pill-dot" aria-hidden="true" />
            <span class="tabular">{runningLine(state, now)}{state.stop ? ' · Stopped' : ''}</span>
            <span class="calls-running-back">{t('calls.backToCall')} <Icon name="caret-right" size={12} /></span>
          </button>
        ))}
        {elsewhere.map((call) => (
          <button key={call.callId} type="button" class="calls-running" onClick={() => back(call.conversationId, call.callId)}>
            <span class="call-pill-dot" aria-hidden="true" />
            <span>{t('calls.inCall')}{call.device ? ` on ${call.device}` : ''}{call.last ? ` · ${call.last.name}` : ''}</span>
            <span class="calls-running-back">{t('calls.open')} <Icon name="caret-right" size={12} /></span>
          </button>
        ))}
        {ringing.map((call) => (
          <div key={call.callId} class="calls-ringing" role="group" aria-label={`${call.agentName ?? t('calls.anAgent')} calls`}>
            <Icon name="phone" size={18} />
            <span class="calls-ringing-words"><strong>{call.agentName ?? t('calls.anAgent')} calls</strong>{call.why && <span class="muted"> · {call.why}</span>}</span>
            <button type="button" class="button secondary small" onClick={() => { setGone([...gone, call.callId]); void declineRing(call.callId); }}>{t('calls.decline')}</button>
            <button type="button" class="button primary small" onClick={() => { setGone([...gone, call.callId]); acceptRing(call); }}>{t('calls.accept')}</button>
          </div>
        ))}
        <div class="calls-start">
          <button ref={button} type="button" class="button primary calls-big" aria-haspopup="dialog" aria-expanded={sheet} onClick={() => setSheet(!sheet)}>
            <Icon name="phone" size={22} /> {t('calls.call')}
          </button>
          <p class="muted">{t('calls.everyoneHint')}</p>
        </div>
        <CallSheet open={sheet} onClose={() => setSheet(false)} anchor={button.current} wholeSystem />
        <h2 class="calls-heading">{t('calls.recent')}</h2>
        {recent === null ? <p class="muted calls-empty">{t('calls.loading')}</p> : note ? <p class="muted calls-empty" role="status">{note}</p> : !rows.length ? <p class="muted calls-empty">{t('calls.none')}</p> : (
          <ul class="calls-recent">
            {rows.map((row) => (
              <li key={row.callId}>
                <button type="button" class={`calls-row${row.missed ? ' missed' : ''}`} onClick={() => navigate({ view: 'chat', id: row.conversationId })}>
                  <Icon name={row.missed ? 'phone-disconnect' : 'phone'} size={16} />
                  <span class="calls-row-main">
                    <span class="calls-row-who">{row.who}</span>
                    {row.outcome && <span class="calls-row-outcome muted">{row.outcome}</span>}
                  </span>
                  <span class="calls-row-side tabular">
                    <span class={row.missed ? 'calls-missed' : 'muted'}>{row.length}</span>
                    <span class="muted">{row.when}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
