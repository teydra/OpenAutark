// The calendar area's privacy and terms links, and the dialog the person agrees in before Outlook connects: what Autark
// and its agents may do with the calendar, then "Agree and connect" or Cancel (nothing starts).
// Owns: this dialog and the links. Never: starts a sign-in itself, or words the agreement (calendar-consent.ts).

import { Dialog, DialogActions } from '../lib/dialog.tsx';
import { Button } from '../lib/ui.tsx';
import { CALENDAR_LINKS, OUTLOOK_CONSENT } from './calendar-consent.ts';

export function CalendarLinks() {
  return (
    <>
      {CALENDAR_LINKS.map((link, at) => (
        <span key={link.url}>{at > 0 && ' · '}<a href={link.url} target="_blank" rel="noopener noreferrer">{link.label}</a></span>
      ))}
    </>
  );
}

export function OutlookConsent(props: { open: boolean; onCancel: () => void; onAgree: () => void }) {
  return (
    <Dialog open={props.open} onClose={props.onCancel} title={OUTLOOK_CONSENT.title} width={480} class="calendar-google-app anchored">
      {OUTLOOK_CONSENT.body.map((line) => <p key={line} class="dialog-text">{line}</p>)}
      <p class="dialog-text calendar-google-hint"><CalendarLinks /></p>
      <DialogActions>
        <Button variant="secondary" onClick={props.onCancel}>Cancel</Button>
        <Button variant="primary" onClick={props.onAgree}>{OUTLOOK_CONSENT.agree}</Button>
      </DialogActions>
    </Dialog>
  );
}
