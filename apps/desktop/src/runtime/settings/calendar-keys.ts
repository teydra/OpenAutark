// settings.json section `calendar` (the person's own Google or Microsoft app, and which linked PC writes into a Google
// account – calendar/sources/google-mirror.ts), described as schema.ts describes every section; validate.ts checks it.
// Owns: these key definitions and their patterns. Never: reads files or connects a calendar.

import type { SectionDef } from './schema.ts';

export const CALENDAR_PATTERNS = {
  googleClientId: '^[A-Za-z0-9._-]{1,200}$',
  microsoftClientId: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
};

export const CALENDAR_SECTION: SectionDef = { key: 'calendar', title: 'Calendar – your own Google or Microsoft app (calendars are connected with the tool calendar.connect)', optional: true, keys: [
  { key: 'googleClientId', type: 'string', about: 'Your own Google OAuth client id for Google Calendar', allowed: 'a client id, or null (none)', pattern: CALENDAR_PATTERNS.googleClientId },
  { key: 'googleSecretId', type: 'string', about: 'The vault id of that client\'s secret – never the secret itself', allowed: 'a secret id, or null (none)', maxLength: 80 },
  { key: 'googleWriters', type: 'array', about: 'Which of your linked PCs writes your to-dos into each Google account (Autark keeps it, so they appear only once)',
    allowed: 'entries "<account>|<PC id>"', schema: { maxItems: 8, items: { type: 'string', maxLength: 400 } } },
  { key: 'microsoftClientId', type: 'string', about: 'Your own Microsoft app (client) id for Outlook / Microsoft 365 calendars (a public client, no secret)', allowed: 'a GUID, or null (none)', pattern: CALENDAR_PATTERNS.microsoftClientId },
] };
