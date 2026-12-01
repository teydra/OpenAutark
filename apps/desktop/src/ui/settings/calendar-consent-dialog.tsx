// The calendar area's privacy and terms links, and the dialog the person agrees in before Outlook connects: what Autark
// and its agents may do with the calendar, the privacy link, the Terms that agreeing accepts, then "Agree and connect" or
// Cancel (nothing starts).
// Owns: this dialog and the links. Never: starts a sign-in itself, or words the agreement (calendar-consent.ts).

import { Dialog, DialogActions } from '../lib/dialog.tsx';
import { Button } from '../lib/ui.tsx';
import { CALENDAR_LINKS, OUTLOOK_CONSENT, PRIVACY_LINK } from './calendar-consent.ts';
import { TERMS_URL } from './legal-links.ts';

const External = (props: { url: string; label: string }) => <a href={props.url} target="_blank" rel="noopener noreferrer">{props.label}</a>;

export function CalendarLinks() {
  return (
    <>
      {CALENDAR_LINKS.map((link, at) => (
        <span key={link.url}>{at > 0 && ' · '}<External url={link.url} label={link.label} /></span>
      ))}
    </>
  );
}

export function OutlookConsent(props: { open: boolean; onCancel: () => void; onAgree: () => void }) {
  const { accept } = OUTLOOK_CONSENT;
  return (
    <Dialog open={props.open} onClose={props.onCancel} title={OUTLOOK_CONSENT.title} width={480} class="calendar-google-app anchored">
      {OUTLOOK_CONSENT.body.map((line) => <p key={line} class="dialog-text">{line}</p>)}
      <p class="dialog-text calendar-google-hint"><External url={PRIVACY_LINK.url} label={PRIVACY_LINK.label} /></p>
      <p class="dialog-text">{accept.before}<External url={TERMS_URL} label={accept.link} />{accept.after}</p>
      <DialogActions>
        <Button variant="secondary" onClick={props.onCancel}>Cancel</Button>
        <Button variant="primary" onClick={props.onAgree}>{OUTLOOK_CONSENT.agree}</Button>
      </DialogActions>
    </Dialog>
  );
}
