// The agreement before Outlook connects (01.12.2026): what Autark and its agents may do with the calendar, said before
// the Microsoft sign-in (Microsoft APIs Terms of Use §3c), that "Agree and connect" accepts the Terms, the privacy and
// terms links of the calendar area (addresses: legal-links.ts), and what "Connect" does next – Outlook starts its sign-in
// only after "Agree and connect". Every text of the agreement is here, so it is reworded in one place.
// Owns: these texts, links and that step. Never: RPC, signals or the DOM.

import { CALENDAR_PRIVACY_URL, TERMS_URL } from './legal-links.ts';

export const OUTLOOK_CONSENT = Object.freeze({
  title: 'Connect Outlook / Microsoft 365',
  body: Object.freeze([
    'Autark and your agents will be able to read your calendar, create, change and cancel meetings, answer invitations in your name, and check when other people are free.',
    'Autark connects to Microsoft directly from your computer. What an agent reads goes to the AI provider you connected. You can remove the calendar in Settings › Calendar at any time.',
  ]),
  /** The line above the buttons; `link` is the link to the Terms. */
  accept: Object.freeze({ before: 'By choosing Agree and connect you accept the ', link: 'Terms', after: '.' }),
  agree: 'Agree and connect',
  /** The Outlook row's line before and after connecting. */
  hint: 'Autark and your agents can read, create, change and cancel meetings and answer invitations',
});

type Link = { label: string; url: string };
export const PRIVACY_LINK: Readonly<Link> = Object.freeze({ label: 'Privacy', url: CALENDAR_PRIVACY_URL });
/** The links of the calendar area (Settings › Calendar). */
export const CALENDAR_LINKS: ReadonlyArray<Readonly<Link>> = Object.freeze([PRIVACY_LINK, { label: 'Terms', url: TERMS_URL }]);

/** A calendar account that signs in through the browser. */
export type Account = 'google' | 'microsoft';

const FAILED: Record<Account, string> = { google: 'Could not connect Google Calendar', microsoft: 'Could not connect Outlook / Microsoft 365' };

export type ConnectStep =
  | { method: 'calendar.connectGoogle'; params: Record<string, never>; failed: string }
  | { method: 'calendar.connectMicrosoft'; params: { agreed: true }; failed: string };

export const CONNECT_METHOD = { google: 'calendar.connectGoogle', microsoft: 'calendar.connectMicrosoft' } as const;

/** The sign-in call "Connect" makes now; undefined: the person has to agree first (the Outlook dialog opens). */
export function connectStep(kind: Account, agreed = false): ConnectStep | undefined {
  if (kind === 'google') return { method: CONNECT_METHOD.google, params: {}, failed: FAILED.google };
  return agreed ? { method: CONNECT_METHOD.microsoft, params: { agreed: true }, failed: FAILED.microsoft } : undefined;
}
