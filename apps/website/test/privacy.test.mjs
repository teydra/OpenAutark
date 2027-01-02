import test from 'node:test';
import assert from 'node:assert/strict';
import privacy, { extra as plainPrivacy } from '../src/pages/privacy.mjs';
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

test('meeting server section makes hosting conditional and discloses address sharing before approval', () => {
  const html = privacy(release.fallback);
  for (const term of ['as a controller in its own right', 'Cloudflare processes it under its own terms', 'no fixed deletion period', 'cannot delete them', 'Where Render hosts the service', 'including public and local network addresses, even before a request to join is approved']) assert.ok(html.includes(term), term);
  const section = html.slice(html.indexOf('id="meeting-server"'), html.indexOf('id="calendars"'));
  assert.ok(!/Frankfurt|europe-west|EU region/i.test(section), 'no region statement until Render answers');
});

test('both notices say what goes to the AI providers, from which device, and how the iPhone asks first (the words of ConsentScreen in apps/ios, 31.12.2026)', () => {
  for (const html of [privacy(release.fallback), plainPrivacy()['legal/privacy/index.html']]) {
    assert.match(html, /<a href="#ai-providers">/, 'listed in the table of contents');
    const section = html.slice(html.indexOf('<h2 id="ai-providers">'), html.indexOf('<h2 id="meeting-server">'));
    for (const term of ['Anthropic, OpenAI, Google or xAI', 'photos, files and voice recordings', 'Your name and earlier messages of a chat', 'Teydra Lab does not receive it', 'Settings › Devices › AI data use', 'Data already sent cannot be called back']) assert.ok(section.includes(term), term);
    assert.match(section, /directly from the device you talk on to the voice provider/, 'a live call: the runtime only posts the offer, the sound goes device to provider (runtime/calls/voice/live-webrtc.ts)');
    assert.match(section, /directly to the speech service you connected/, 'an Android phone dials the speech service itself (PlanHearing, FluxPass)');
    assert.match(section, /iPhone app from the App Store contacts no AI provider itself/, 'its build refuses live calls (StoreVoicePolicy.swift)');
  }
});

test('the meeting server section says what it processes, that content stays end to end, and how to run your own (18.11.2026)', () => {
  const html = privacy(release.fallback);
  for (const term of ['id="meeting-server"', 'IP address', 'in memory only', 'direct connection with end-to-end encryption', 'stun.cloudflare.com', 'services/remote-relay', 'Settings › Devices › Connection', 'Article 6(1)(b) GDPR']) assert.ok(html.includes(term), term);
});

test('both privacy pages distinguish online My ID lookup from the stored number registry', () => {
  for (const html of [privacy(release.fallback), plainPrivacy()['legal/privacy/index.html']]) {
    const section = html.slice(html.indexOf('id="meeting-server"'), html.indexOf('id="calendars"'));
    assert.match(section, /A lookup checks the in-memory list of online devices, not the database/);
    assert.match(section, /The meeting server holds live connection and lookup data in memory only/);
    assert.match(section, /nine-digit number and a fingerprint of its public key\. Older entries can also say whether the number was reserved or set up\./);
    assert.match(section, /does not contain your name, your company’s name, a list of your devices or your IP address/);
    assert.match(section, /register a My ID automatically when you create a new user/);
    assert.match(section, /automatically after an update if it can check its company records and finds no other device of yours there/);
    assert.match(section, /To register a My ID, the app sends the number, public keys and signatures to the server/);
    assert.match(section, /With Google Cloud Firestore, the database also records when the entry was created and last updated/);
    assert.match(section, /indefinitely, even if setup stops/);
    assert.match(section, /My ID registration and lookup still use our server/);
    assert.match(section, /reserve a new Company ID with the meeting server selected for that company/);
    assert.match(section, /Turning off that connection prevents registration there/);
    assert.match(section, /Existing companies keep their IDs and do not register them on update/);
    assert.match(section, /public keys and the signatures linking it to that number/);
    assert.doesNotMatch(section, /nothing is written to disk|none of the above reaches us/i);
  }
});

test('both notices say that the apps send their version number to the meeting server and what it counts', () => {
  for (const html of [privacy(release.fallback), plainPrivacy()['legal/privacy/index.html']]) {
    const section = html.slice(html.indexOf('id="meeting-server"'), html.indexOf('id="calendars"'));
    assert.match(section, /The apps also send their version number\. The server counts its own use per day, app version and kind of use, as plain amounts without addresses, IDs, codes, keys or names/);
  }
});

test('both notices separate introductions, direct calendar sync, company PC media and older servers', () => {
  for (const html of [privacy(release.fallback), plainPrivacy()['legal/privacy/index.html']]) {
    assert.match(html, /does not carry join requests, chats, files, calendar entries or calls, even encrypted/);
    assert.match(html, /technical offers and answers/);
    assert.match(html, /PC linked to the company can then pass on what they send each other, encrypted: the data between two devices/);
    assert.match(html, /Since 2 January 2027 neither does this any more\. An older version can still sign in to the meeting server, but it cannot connect to another device through it/);
    assert.match(html, /calendar data travels between devices over an end-to-end encrypted direct connection, not through the meeting server/);
    assert.doesNotMatch(html, /passes through our meeting server|meeting server names a relay server|as a fallback and counts/);
  }
});

test('feedback: what goes, that the developers can read it, and what happens when it does not arrive', () => {
  const html = privacy(release.fallback);
  for (const phrase of ['dictated feedback is sent as written text; the voice recording is not attached', 'a screenshot if one is attached', 'Your chat history and logs are not attached.',
    'not end-to-end encrypted: the developers can read it', 'is tried again until it arrives or you delete it', 'the AI providers our agents use process the report too', 'deletes it from the mailbox']) {
    assert.ok(html.includes(phrase), phrase);
  }
});

test('usage counting: no switch on a computer since 0.3.71 (D6), the Android app keeps its own; the iPhone app sends none', () => {
  const html = privacy(release.fallback);
  for (const phrase of ['iPhone app does not send its own usage signal', 'No switch on a computer', 'From version 0.3.71 on every installation on a computer counts', 'covers only the phone', 'AUTARK_NO_COUNT', 'on how many of the last 7 days']) assert.ok(html.includes(phrase), phrase);
  assert.ok(!html.includes('phone has its own switch') && !html.includes('Always on'));
  assert.ok(!html.includes('Linux, Android or iPhone'));
});

test('this website: Cloudflare delivers the pages, the app files come from GitHub as a controller of its own (24.12.2026)', () => {
  const html = privacy(release.fallback);
  const section = html.slice(html.indexOf('<h2 id="website">'), html.indexOf('<h2 id="rights">'));
  for (const phrase of ['this site sends your browser on to GitHub', 'GitHub, Inc.', 'GitHub B.V.', 'as a controller in their own right', 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement', 'the installer the Microsoft Store takes from us', 'for up to 31 days']) assert.ok(section.includes(phrase), phrase);
  assert.ok(!section.includes('the download files are kept in our Cloudflare storage'));
});

test('quick dictation discloses native-app scope and the recording path to the linked computer', () => {
  const html = privacy(release.fallback);
  assert.match(html, /href="#quick-dictation"/);
  const section = html.slice(html.indexOf('<h2 id="quick-dictation">'), html.indexOf('<h2 id="feedback">'));
  assert.match(section, /feature of the iPhone app\./);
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