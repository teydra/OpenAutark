import test from 'node:test';
import assert from 'node:assert/strict';
import privacy from '../src/pages/privacy.mjs';
import { release } from '../src/config.mjs';
import { readFileSync } from 'node:fs';

test('feedback privacy renders as a standalone canonical page', () => {
  const html = privacy(release.fallback);
  assert.match(html, /https:\/\/openautark\.com\/privacy\//);
  assert.equal((html.match(/<main id="main">/g) || []).length, 1);
});
test('notice retains receiver, transport, retention and rights information', () => {
  const html = privacy(release.fallback);
  for (const term of ['Meral Anna Hees', '5026 Salzburg', 'Google Cloud Firestore', 'europe-west3', 'official@teydralab.com', 'no fixed automatic deletion period', 'Your rights']) assert.ok(html.includes(term), term);
  assert.ok(!html.includes('5020 Salzburg'));
});
test('regular static build discovers privacy source, not a one-off dist patch', () => {
  const build = readFileSync(new URL('../build.mjs', import.meta.url), 'utf8');
  assert.match(build, /readdir\(join\(root, 'src\/pages'\)\)/);
  assert.match(build, /f\.endsWith\('\.mjs'\)/);
});

test('website separates desktop 0.3.28 (automatic log excerpt) from 0.3.29 (none); desktop dialog describes only its own build', () => {
  const html = privacy(release.fallback);
  const ui = readFileSync(new URL('../../desktop/src/ui/feedback/FeedbackPrivacy.tsx', import.meta.url), 'utf8');
  for (const term of ['Desktop version 0.3.29 and later attach no log excerpt', 'Desktop version 0.3.28 and earlier still include recent warning and error messages automatically', 'up to 15 entries and 2,000 characters', 'The voluntary Android crash report above is separate and unchanged.', 'Your chat history is not attached.']) assert.ok(html.includes(term), term);
  assert.ok(ui.includes('No log excerpts or other diagnostics are attached automatically'));
  assert.ok(!ui.includes('2,000 characters'));
  for (const text of [html, ui]) {
    assert.ok(!text.includes('sharing is enabled'));
    assert.ok(!text.includes('enabled diagnostic sharing'));
  }
});
test('meeting server section names Render/Cloudflare as own controllers without region or deadline promise, and the address hand-over (04.12.2026)', () => {
  const html = privacy(release.fallback);
  for (const term of ['as a controller in its own right', 'Cloudflare processes it under its own terms', 'no fixed deletion period', 'cannot delete them', 'passes the address it sees for a device on to the devices of the same company']) assert.ok(html.includes(term), term);
  const section = html.slice(html.indexOf('id="meeting-server"'), html.indexOf('id="calendars"'));
  assert.ok(!/Frankfurt|europe-west|EU region/i.test(section), 'no region statement until Render answers');
});

test('the meeting server section says what it processes, that content stays end to end, and how to run your own (18.11.2026)', () => {
  const html = privacy(release.fallback);
  for (const term of ['id="meeting-server"', 'IP address', 'in memory only', 'cannot read or change', 'stun.cloudflare.com', 'services/remote-relay', 'Settings › Devices › Connection', 'Article 6(1)(b) GDPR']) assert.ok(html.includes(term), term);
});

test('current feedback includes the transcript, not the voice recording', () => {
  const html = privacy(release.fallback);
  assert.match(html, /dictated feedback is sent as written text; the voice recording is not attached/);
  assert.match(html, /Older versions with a "Recording" option could include the recording/);
});

test('the device sends feedback directly and keeps temporary delivery failures in its outbox', () => {
  const html = privacy(release.fallback);
  for (const phrase of ['A saved draft stays on the device', "encrypts the report with the team's public key before upload", 'directly to the mailbox, not through another computer', "device's outbox and is retried", 'removes the pending copy after delivery', 'still waiting after 30 days, it is removed the next time the outbox is checked']) {
    assert.ok(html.includes(phrase), phrase);
  }
  assert.doesNotMatch(html, /passes it to your computer|report sent from your computer is also saved there/);
});

test('usage counting has one switch for all devices, "Count my use anonymously"; the iPhone app sends none', () => {
  const html = privacy(release.fallback);
  for (const phrase of ['iPhone app does not send its own usage signal', 'Count my use anonymously', 'One switch', 'for all your devices', 'AUTARK_NO_COUNT', 'on how many of the last 7 days']) assert.ok(html.includes(phrase), phrase);
  assert.ok(!html.includes('phone has its own switch') && !html.includes('Always on'));
  assert.ok(!html.includes('Linux, Android or iPhone'));
});

test('quick dictation discloses native-app scope and the recording path to the linked computer', () => {
  const html = privacy(release.fallback);
  assert.match(html, /href="#quick-dictation"/);
  const section = html.slice(html.indexOf('<h2 id="quick-dictation">'), html.indexOf('<h2 id="feedback">'));
  assert.match(section, /native iPhone app, not the iPhone web app/);
  assert.match(section, /separate from app feedback/);
  assert.match(section, /inbox until your linked computer accepts the task/);
  assert.match(section, /href="#meeting-server">encrypted device connection/);
  assert.match(section, /Your computer stores it and tries to transcribe it/);
});

test('quick dictation distinguishes Local from external routing and covers failures before a transcript reaches the phone', () => {
  const html = privacy(release.fallback);
  const section = html.slice(html.indexOf('<h2 id="quick-dictation">'), html.indexOf('<h2 id="feedback">'));
  assert.match(section, /choose Local for speech-to-text on your computer, the audio is not sent to an external provider for that transcription/);
  assert.match(section, /send the audio to a transcription or AI provider/);
  assert.match(section, /automatic routing and a selected external service can fall back to another service/);
  assert.match(section, /receives a transcript, the task contains the text without the recording attached/);
  assert.match(section, /receives no transcript \(for example, because the request fails\), the recording may be attached/);
  assert.match(section, /Your agents may later process the task, including any attached audio/);
});

test('Google user data section: anchor, the Limited Use sentence with its link, what is accessed, used, stored and shared, and how to revoke (09.12.2026)', () => {
  const html = privacy(release.fallback);
  assert.match(html, /<h2 id="google-user-data">/);
  assert.match(html, /<a href="#google-user-data">/, 'listed in the table of contents');
  const section = html.slice(html.indexOf('<h2 id="google-user-data">'), html.indexOf('<h2 id="quick-dictation">'));
  assert.ok(section.length > 500, 'the section exists and ends before quick dictation');
  const text = section.replace(/<[^>]+>/g, '');
  assert.ok(text.includes("Autark's use and transfer of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements."), 'the exact Limited Use sentence');
  assert.match(section, /<a href="https:\/\/developers\.google\.com\/terms\/api-services-user-data-policy"[^>]*>Google API Services User Data Policy<\/a>/);
  for (const term of ['What Autark accesses', 'How Autark uses it', 'Where it is stored', 'Sharing', 'Revoking and deleting', 'calendar.events.readonly', 'calendar.events.owned', 'calendar.app.created', 'never to train or improve AI models', 'AI provider you connected', 'Autark&rsquo;s calendar tool gives the agent only', 'not the entry&rsquo;s notes', 'titles only when you alone read that conversation', 'keychain', 'myaccount.google.com/permissions', 'Settings &rsaquo; Calendar']) assert.ok(section.includes(term), term);
  for (const term of ['no advertising', 'not sold', 'no one at Teydra Lab reads it']) assert.ok(text.includes(term), term);
});

test('the calendars paragraph names Autark\'s own Google and Microsoft apps and no longer calls Outlook or CalDAV upcoming (09.12.2026)', () => {
  const html = privacy(release.fallback);
  const calendars = html.slice(html.indexOf('<h2 id="calendars">'), html.indexOf('<h2 id="google-user-data">'));
  assert.match(calendars, /through Autark's own Google and Microsoft apps/);
  assert.doesNotMatch(calendars, /through a Google app you set up yourself/);
  assert.doesNotMatch(calendars, /from an upcoming release, Outlook/);
  assert.match(html, /Teydra Lab, operated by Meral Anna Hees/, 'same operator as the imprint');
});