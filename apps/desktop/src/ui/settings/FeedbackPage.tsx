// Settings › Feedback: how a report travels (Einfach-Runde 29.11.2026: every device encrypts and sends its own report straight to
// the team – there is no list of reports here and nothing is saved on a PC; a report that cannot go yet waits in the page's
// outbox and goes by itself), "New report" (opens the feedback menu under the header cell), "Watch how it works" (the tour
// video), B-085 "Show the tour" (the spotlight tour again over the Manager's chat, opened first; ui/tour/Spotlight.tsx) and, on
// the one PC that holds the team's key, the "Inbox" (ui/feedback/FeedbackInbox.tsx: what people sent, fetched when it opens).
// Owns: this page. Never: sends or keeps a report.

import { useState } from 'preact/hooks';
import type { FeedbackStatus } from '../../shared/model/feedback-delivery.ts';
import { FeedbackInbox } from '../feedback/FeedbackInbox.tsx';
import { canSendFeedback } from '../feedback/direct.ts';
import { openFeedback } from '../feedback/popover-state.ts';
import { bridge } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { go } from '../lib/router.ts';
import { agents, conversations } from '../lib/store.ts';
import { managerAgent, managerFirstChat } from '../../shared/text/manager-chat.ts';
import { openTour } from '../tour/open.ts';
import { startSpotlight } from '../tour/Spotlight.tsx';
import { ActionButton, Group, Row, useAsync } from './controls.tsx';
import { reportsHint } from './feedback-text.ts';

/** Where the inbox lives: "this PC" in the desktop window, "your PC" on a phone. */
const pc = (): string => (bridge ? 'this PC' : 'your PC');

/** The Manager's chat, where the spotlight tour points (none yet: the button rests). */
function managerChatId(): string | undefined {
  const manager = managerAgent(agents.value);
  return manager && managerFirstChat(conversations.value, manager.id)?.id;
}

export function FeedbackPage() {
  const status = useAsync<FeedbackStatus>(() => (can('feedback.status') ? rpc.call('feedback.status') : Promise.resolve({ sending: false, receiving: false })), []);
  const [inbox, setInbox] = useState(false);
  const tourChat = managerChatId();
  return (
    <>
      <Group title="Reports" id="settings-feedback" hint={reportsHint()} actions={(
        <>
          <button type="button" class="button ghost small" onClick={() => openTour()}>Watch how it works</button>
          <button type="button" class="button ghost small" disabled={!tourChat} onClick={() => { if (tourChat) { go.chat(tourChat); startSpotlight(); } }}>Show the tour</button>
          {canSendFeedback() && <button type="button" class="button ghost small" onClick={() => openFeedback()}>New report</button>}
        </>
      )}>
        <Row label="Send a report" hint="Use the megaphone in the header, or type /feedback in a chat" reserve />
      </Group>
      {status.data?.receiving === true && (
        <Group title="Inbox" id="feedback-inbox">
          <Row label="What people sent" hint={`Opened with the team key on ${pc()}; fetched when it opens`} reserve>
            <span class="account-slot"><ActionButton label="Open" onClick={() => setInbox(true)} /></span>
          </Row>
        </Group>
      )}
      <FeedbackInbox open={inbox} onClose={() => setInbox(false)} />
    </>
  );
}