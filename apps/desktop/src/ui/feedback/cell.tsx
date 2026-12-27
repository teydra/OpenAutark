// The megaphone in a header row: it opens the feedback form with a screenshot of where the person is. Where this build
// cannot send, the cell is an inert box of the same size, so no row shifts. In the Android app it leaves the rows for good
// once the person knows the volume keys (shortcut.ts).
// Owns: the header cell. Never: the form or the sending.

import { isMobile } from '../lib/store.ts';
import type { HeaderCell } from '../lib/header.tsx';
import { Icon } from '../lib/icons.tsx';
import { canSendFeedback, openFeedback } from './feedback.ts';
import { feedbackInSettings } from './shortcut.ts';

export function FeedbackButton(props: { iconSize?: number }) {
  if (!canSendFeedback()) return null;
  return (
    // data-keeps-popovers (lib/popover.tsx): a menu open at the press is still there for the screenshot.
    <button type="button" data-keeps-popovers class="icon-button frame-header-button feedback-toggle" aria-label="Feedback" title="Feedback" onClick={() => { void openFeedback(); }}>
      <Icon name="megaphone" size={props.iconSize ?? 18} />
    </button>
  );
}

/** A phone row's megaphone: none once it has moved to Settings, so it takes no room there. */
export function feedbackCells(): HeaderCell[] {
  if (feedbackInSettings()) return [];
  return [canSendFeedback() ? { id: 'feedback', slot: <FeedbackButton iconSize={20} /> } : { id: 'feedback', placeholder: true }];
}

/** The last cell of a row a body draws itself: on the phone only (the computer's window frame has it). */
export function phoneFeedbackCells(): HeaderCell[] {
  return isMobile.value ? feedbackCells() : [];
}
