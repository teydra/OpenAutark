// The stories of the pairing proof: what a person does on each side, step by step. The sides start as two fresh apps
// on two fresh profiles; `old` is the one that already has what is shared (My ID, the company), `fresh` the new one.
// A name in quotes is a screen (screens.mjs).
// Owns: the steps. Never: a selector, a process or the network (run.mjs), the checks on what both sides hold.

import { GUEST } from './sides.mjs';

// ---------------------------------------------------------------- shared steps

/** The terms a person accepts once, wherever in the first run they come. */
async function acceptTerms(side, ms) {
  if (!await side.has('termsAccept', ms)) return;
  await side.shot('terms');
  await side.click('termsAccept');
}

/** A first start, up to the first question after the terms. */
async function begin(side, how) {
  await side.launch(how);
  await acceptTerms(side, 15_000);
  await side.has('firstRunCard', 10_000);
  await side.shot('first-run');
}

/** A new PC that is to become the person's second one: "Connect to my other device" in the first question. */
async function newOwnDevice(fresh) {
  await begin(fresh);
  await fresh.click('whoConnect');
  await fresh.see('typeMyId');
  await fresh.shot('connect-my-other-device');
}

/** After the first question: a new user with a made-up name, up to the menu without a company. */
async function createUser(side) {
  await side.click('whoCreate');
  await side.see('userName');
  await side.type('userName', 'Nora Example');
  await side.shot('new-user');
  await side.click('createUser');
  await side.see('homeMenu');
  await side.shot('home');
}

/** From that menu to the field a Company ID goes into. */
async function openCompanyField(side) {
  await side.click('homeConnectCompany');
  await side.see('firstRunConnectCard');
  await side.shot('connect-card');
}

/** A first start, and the first run skipped: the person has a company of their own. */
async function openAndSetUp(side, how) {
  await begin(side, how);
  await side.setUp();
  await side.see('app');
  await side.shot('app');
}

async function openProfile(side) {
  if (await side.has('profileMenu', 500)) return;
  await side.click('profileButton');
  await side.see('profileMenu');
}

/** The My ID of the side that has one, read as a person reads it off the large view. */
async function showMyId(old) {
  await openProfile(old);
  await old.shot('profile-menu');
  if (await old.has('firstDeviceYes', 8_000)) await old.click('firstDeviceYes');
  const number = await old.until('My ID number', async () => (await old.rpc('myId.get')).number, 90_000);
  await openProfile(old);
  await old.see('myIdShow');
  await old.shot('my-id-menu');
  await old.click('myIdShow');
  await old.see('myIdLarge');
  await old.shot('shows-my-id');
  return number;
}

/** On a PC that is already set up, the field for My ID, a link or a QR code's text: from My ID's question, else from the
 *  Add menu. */
async function openConnectField(fresh) {
  await openProfile(fresh);
  if (await fresh.has('connectToOther', 3_000)) await fresh.click('connectToOther');
  else {
    await fresh.click('addButton');
    await fresh.shot('add-menu');
    await fresh.click('addConnectDevice');
  }
  await fresh.see('typeMyId');
  await fresh.shot('field-to-connect');
}

/** Four digits as a screen shows them: in its spoken label or in its text. */
function fourDigits(read) {
  for (const line of read.split('\n')) {
    const digits = line.replace(/\D/g, '');
    if (digits.length === 4) return digits;
  }
  throw new Error('that screen does not show four digits');
}

const digitsOf = (read) => read.split('\n').map((line) => line.replace(/\D/g, '')).find((digits) => digits.length >= 8) ?? '';

/** The new device's request on the side that has My ID: it opens by itself as the menu opens, or stands there as a row.
 *  `key` is what the opened request shows. */
async function openRequest(old, key, ms) {
  await openProfile(old);
  await old.until('request from the new device', async () => await old.has(key, 500) || await old.has('askRow', 500), ms);
  await old.shot('somebody-asks');
  if (!await old.has(key, 500)) await old.click('askRow');
  await old.see(key);
}

async function bothConnected(old, fresh) {
  await fresh.see('newConnected', 60_000);
  await fresh.shot('connected');
  await old.see('deviceAdded', 60_000);
  await old.shot('added');
}

// ---------------------------------------------------------------- the screens as they are today

async function today({ old, fresh }) {
  await openAndSetUp(old);
  await openProfile(old);
  await old.shot('profile-menu');
  await old.tried('its My ID', async () => {
    if (await old.has('firstDeviceYes', 8_000)) await old.click('firstDeviceYes');
    await old.until('My ID number', async () => (await old.rpc('myId.get')).number, 30_000);
    await openProfile(old);
    await old.shot('my-id-menu');
    await old.click('myIdShow');
    await old.see('myIdLarge');
    await old.shot('shows-my-id');
  });
  await old.shot('my-id-as-it-stands');
  // Out of whatever view My ID left open, then the Add menu of a PC that is already set up. Only the menu: there
  // "Connect my other device" is a new user and opens a window of its own, which this rig does not watch.
  await old.press('Escape');
  await old.press('Escape');
  await old.tried('the Add menu', async () => {
    await openProfile(old);
    await old.click('addButton');
    await old.shot('add-menu');
  });

  await newOwnDevice(fresh);
  await fresh.click('back');
  await createUser(fresh);
  await openCompanyField(fresh);
}

// ---------------------------------------------------------------- an own device

async function byNumber({ old, fresh }) {
  await openAndSetUp(old);
  await newOwnDevice(fresh);
  const number = await showMyId(old);
  await fresh.type('typeMyId', number);
  await fresh.shot('typed-number');
  await fresh.click('connectButton');
  await fresh.shot('looking');
  await fresh.see('newDigits', 120_000);
  await fresh.shot('shows-four-digits');
  const digits = fourDigits(await fresh.read('newDigits'));
  await openRequest(old, 'digitsInput', 60_000);
  await old.type('digitsInput', digits);
  await old.shot('typed-digits');
  await old.click('digitsConfirm');
  await bothConnected(old, fresh);
}

/** The QR code stands on the screen, so whoever has its text is let in without a tap. */
async function byQrText({ old, fresh }) {
  await openAndSetUp(old);
  await newOwnDevice(fresh);
  await showMyId(old);
  await old.see('myIdQr');
  const text = await old.qrText('myIdQr');
  await fresh.type('typeMyId', text);
  await fresh.shot('entered-qr-text');
  await fresh.click('connectButton');
  await fresh.shot('looking');
  await fresh.see('newConnected', 60_000);
  await fresh.shot('connected');
  // Its screen still shows the QR code, and says there who came in.
  await old.see('deviceAdded', 60_000);
  await old.shot('added');
}

/** A copied link travels through chats, so the device that made it asks for one tap. */
async function byLink({ old, fresh }) {
  await openAndSetUp(old);
  await newOwnDevice(fresh);
  await showMyId(old);
  await old.click('copyLink');
  await old.shot('copied-link');
  const link = await old.until('copied link', async () => { const text = await old.clipboard(); return text.startsWith('https://') && text; }, 10_000);
  await fresh.clipboard(link);
  await fresh.paste('typeMyId');
  await fresh.shot('pasted-link');
  await fresh.click('connectButton');
  await fresh.shot('looking');
  await openRequest(old, 'oneTapAccept', 120_000);
  await old.shot('asks-for-one-tap');
  await old.click('oneTapAccept');
  await bothConnected(old, fresh);
}

// ---------------------------------------------------------------- joining a company

/** A new PC whose person is to join a company: their user first, then "Connect to an existing company". */
async function joinerAtConnectCard(fresh) {
  await begin(fresh);
  await createUser(fresh);
  await openCompanyField(fresh);
}

/** The company side's way to a Settings page, as a person goes there. */
async function openSettings(company, page) {
  await openProfile(company);
  await company.click('settingsRow');
  await company.click(page);
}

/** Settings › Team, Add a person: the window with the Company ID, where the request comes in too. */
async function openAddPerson(company) {
  await openSettings(company, 'settingsTeam');
  await company.click('companyIdOpen');
}

async function accept(company, fresh) {
  await company.click('companyAccept');
  await fresh.see('joinConnected', 120_000);
  await fresh.shot('joined');
  await company.press('Escape'); // closes Add a person
  await company.click('settingsDevices');
  await seeTheNewDevice(company);
}

/** Settings › Devices, the company side: the new device belongs to somebody else, so their list is opened first. */
async function seeTheNewDevice(company) {
  await company.click('otherUsers');
  await company.see('companyDeviceAdded', 60_000);
  await company.shot('has-the-new-device');
}

async function joinByNumber({ old: company, fresh }) {
  await openAndSetUp(company);
  await joinerAtConnectCard(fresh);
  await openAddPerson(company);
  await company.see('companyIdNumber');
  await company.shot('company-id');
  const number = digitsOf(await company.read('companyIdNumber'));
  await fresh.type('firstRunCode', number);
  await fresh.shot('typed-company-id');
  await fresh.click('firstRunJoin');
  await fresh.see('joinDigits', 120_000);
  await fresh.shot('shows-four-digits');
  const digits = fourDigits(await fresh.read('joinDigits'));
  await company.see('companyDigits', 60_000);
  await company.shot('somebody-wants-to-join');
  await company.type('companyDigits', digits);
  await company.shot('typed-digits');
  await company.click('companyDigitsConfirm');
  await company.see('companyAccept', 60_000);
  await company.shot('asks-to-accept');
  await accept(company, fresh);
}

/** The QR code carries its own secret: no digits, Accept stays. */
async function joinByQrText({ old: company, fresh }) {
  await openAndSetUp(company);
  await joinerAtConnectCard(fresh);
  await openAddPerson(company);
  await company.see('companyQr', 30_000);
  await company.shot('company-qr');
  const text = await company.qrText('companyQr');
  await fresh.type('firstRunCode', text);
  await fresh.shot('entered-qr-text');
  await fresh.click('firstRunJoin');
  await company.see('companyAccept', 120_000);
  await company.shot('somebody-wants-to-join');
  await accept(company, fresh);
}

/** A PC with nobody at it: it is in at once, without Accept. */
async function joinByCode({ old: company, fresh }) {
  await openAndSetUp(company);
  const { code } = await company.rpc('remote.invite', {});
  await fresh.headless(code);
  await fresh.until('company on the new PC',async () => (await fresh.rpc('devices.list')).some((device) => !device.self), 120_000);
  await openSettings(company, 'settingsDevices');
  await seeTheNewDevice(company);
}

// ---------------------------------------------------------------- a guest in a meeting

/** A guest without the app: the link from the host's own screen, opened in a browser on the live page. */
async function guestJoins({ old: host, fresh: guest, opened }) {
  await openAndSetUp(host, { media: true });
  await host.click('meetings');
  await host.shot('meetings');
  await host.click('newMeeting');
  await host.type('newMeetingName', 'Garden plans');
  await host.press('Enter');
  await host.see('inviteGuests');
  await host.shot('new-meeting');
  await host.click('inviteGuests');
  await host.click('guestLinkCopy', 60_000);
  await host.shot('guest-link');
  const link = await host.until('copied link', async () => { const text = await host.clipboard(); return text.startsWith('https://') && text; }, 10_000);
  await host.click('guestSheetClose');
  await host.click('meetingJoin');
  await host.see('hostInMeeting', 60_000);
  await host.click('cameraOn', 60_000);
  await host.see('cameraOff');
  await host.shot('in-the-meeting');

  await guest.open(link);
  await guest.see('guestName', 60_000);
  opened(link, await guest.where());
  await guest.shot('opened-the-link');
  await guest.type('guestName', GUEST);
  await guest.click('cameraOn');
  await guest.see('cameraOff');
  await guest.shot('typed-a-name');
  await guest.click('meetingJoin');
  await guest.has('guestWaits', 20_000); // short where the host is found at once
  await guest.shot('asks-to-come-in');
  await host.see('guestAsks', 120_000);
  await host.shot('somebody-wants-to-join');
  await host.click('guestLetIn');
  await guest.see('guestInMeeting', 120_000);
}

// `needs`: the screens of screens.mjs a story cannot do without. While one of them is not there, the story is reported
// as waiting. `relaysBlocked`, `together` and `directClosed`: the network it runs in. `meeting`: the second side is a guest's
// browser, and what counts is what each one hears and sees of the other.
const company = ['settingsRow', 'settingsDevices', 'otherUsers', 'companyDeviceAdded'];
const addPerson = [...company, 'settingsTeam', 'companyIdOpen', 'companyAccept', 'joinConnected'];
const own = ['askRow', 'digitsInput', 'digitsConfirm', 'deviceAdded', 'newConnected'];

export const STORIES = [
  { id: 't', title: "today's My ID and Add screens", needs: [], holds: null, run: today },
  { id: 'a', title: 'own device by My ID and four digits', needs: ['newDigits', ...own], holds: 'own', run: byNumber },
  { id: 'b', title: "own device by the QR code's text", needs: ['deviceAdded', 'newConnected'], holds: 'own', run: byQrText },
  { id: 'c', title: 'own device by the copied link, one tap', needs: ['copyLink', 'oneTapAccept', 'deviceAdded', 'newConnected'], holds: 'own', run: byLink },
  { id: 'd', title: 'join a company by Company ID and four digits', needs: [...addPerson, 'companyIdNumber', 'joinDigits', 'companyDigits', 'companyDigitsConfirm'], holds: 'company', run: joinByNumber },
  { id: 'e', title: "join a company by its QR code's text", needs: [...addPerson, 'companyQr'], holds: 'company', run: joinByQrText },
  { id: 'f', title: 'join by a join code, headless', needs: company, holds: 'company', fresh: 'headless', run: joinByCode },
  { id: 'g', title: 'own device with the relays blocked too, same network', needs: ['newDigits', ...own], holds: 'own', together: true, relaysBlocked: true, run: byNumber },
  { id: 'h', title: "a guest's browser joins a meeting by its link", needs: [], holds: null, meeting: true, run: guestJoins },
  { id: 'i', title: "a guest's browser joins, no direct way: the host's PC passes it on", needs: [], holds: null, meeting: true, directClosed: true, run: guestJoins },
];
