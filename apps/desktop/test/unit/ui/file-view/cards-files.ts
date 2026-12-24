// Files for unit tests and phone pictures. All data made here, including the one-pixel photo.
// Owns: the samples for the card reader. Never: reads a real address book.

const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const sample = (name: string, lines: string[]) => ({
  name, mime: name.endsWith('.vcf') ? 'text/vcard' : 'text/calendar', bytes: new TextEncoder().encode(lines.join('\r\n')),
});

export function files() {
  return [
    sample('Rehearsal.ics', [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'SUMMARY:Choir rehearsal',
      'DTSTART;TZID=W. Europe Standard Time:20260609T180000', 'DTEND;TZID=Europe/Berlin:20260609T193000',
      'LOCATION:Room 7\\, East wing', 'RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=8',
      'ORGANIZER;CN="Choir: Office":mailto:office@example.invalid', 'ATTENDEE;CN=Alto:mailto:alto@example.invalid',
      'DESCRIPTION:Bring your score.\\nWe start with the new', '  piece.', 'END:VEVENT', 'END:VCALENDAR',
    ]),
    sample('Contacts.vcf', [
      'BEGIN:VCARD', 'VERSION:2.1', 'N;CHARSET=ISO-8859-1;ENCODING=QUOTED-PRINTABLE:M=F6we;L=E9=', 'a;;;',
      'ORG:Song\\;bird;Studio', 'TITLE:Conductor', 'item1.TEL;CELL;VOICE:+1 (202) 555-0118', 'item1.X-ABLabel:Stage',
      'EMAIL;WORK:studio@example.invalid', 'ADR;HOME:;;Tower\\, 4;Spring;;;North', 'BDAY:1982-04-17',
      'PHOTO;ENCODING=BASE64;TYPE=PNG:', dot, '', 'END:VCARD',
      'BEGIN:VCARD', 'VERSION:4.0', 'FN:Blue', 'TEL;VALUE=uri:tel:+12025550116;ext=8',
      'PHOTO:data:image/png;base64,' + dot, 'BDAY:--0229', 'END:VCARD',
      'BEGIN:VCARD', 'VERSION:3.0', 'FN:Green', 'PHOTO;VALUE=uri:https://example.invalid/photo', 'END:VCARD',
    ]),
    sample('Workshop.ical', [
      'BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'SUMMARY:Workshop', 'STATUS:CANCELLED', 'DTSTART;VALUE=DATE:20260731',
      'DTEND;VALUE=DATE:20260802', 'BEGIN:VALARM', 'DESCRIPTION:Wrong note', 'END:VALARM', 'END:VEVENT',
      'BEGIN:VTODO', 'SUMMARY:Return the keys', 'DUE:20260802T143000', 'END:VTODO', 'END:VCALENDAR',
    ]),
    sample('Busy.ifb', ['BEGIN:VCALENDAR', 'BEGIN:VFREEBUSY', 'FREEBUSY:20261202T090000Z/20261202T100000Z', 'END:VFREEBUSY', 'END:VCALENDAR']),
    sample('Directory.vcf', Array.from({ length: 3000 }, (_, i) =>
      'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Desk ' + (i + 1) + '\r\nEMAIL:desk' + (i + 1) + '@example.invalid\r\nEND:VCARD')),
    sample('Incomplete.vcf', ['BEGIN:VCARD', 'FN:No end']),
    // a clock that differs from Vienna's, one nobody knows, and a night
    sample('London call.ics', [
      'BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'SUMMARY:Call with the London office', 'DTSTART;TZID=GMT Standard Time:20261202T100000',
      'DTEND;TZID=GMT Standard Time:20261202T110000', 'END:VEVENT',
      'BEGIN:VEVENT', 'SUMMARY:Landing', 'DTSTART;TZID=Moon:20261202T120000', 'END:VEVENT',
      'BEGIN:VFREEBUSY', 'FREEBUSY:20261202T223000Z/20261203T003000Z,20261204T080000Z/PT2H', 'END:VFREEBUSY', 'END:VCALENDAR',
    ]),
  ];
}
