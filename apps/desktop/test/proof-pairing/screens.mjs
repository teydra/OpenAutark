// Every selector the pairing proof uses, and nothing else: when a screen is built or changes, only this file changes.
// The steps that use them stand in stories.mjs.
// Owns: the names of the screens. Never: a step, a check.
//
// A value is a Playwright selector. `null`: that screen is not built yet. A story that needs a null one (its `needs`
// list) still runs as far as it can, takes its pictures and is reported as waiting, not as failed. Once every name a
// story needs has a selector, a failure in it is a failure of the run.

export const screens = {
  // ---------------------------------------------------------------- there today

  firstRun: '.first-run-view',
  /** The terms a person accepts once, and the card of the first run behind them. */
  termsAccept: 'role=button[name="Accept and continue"]',
  firstRunCard: '.first-run-card',
  /** A new device's first question, "Who uses this device?", and its two answers. */
  whoCreate: 'button.first-run-choice:has-text("Create a new user")',
  whoConnect: 'button.first-run-choice:has-text("Connect to my other device")',
  userName: 'role=textbox[name="Name"]',
  createUser: 'role=button[name="Create user"]',
  /** A user without a company: the menu in the middle of the window, and its row that leads to joining one. */
  homeMenu: '.home-menu',
  homeConnectCompany: '.home-menu .menu-item:has-text("Connect to an existing company")',
  firstRunConnectCard: '.first-run-card[data-card="first-run-connect"]',
  /** The field a company's ID, QR text or link goes into during the first run, and its button. */
  firstRunCode: 'role=textbox[name="Code"]',
  firstRunJoin: 'role=button[name="Join"]',
  back: 'role=button[name="Back"]',

  app: '.shell',
  profileButton: 'role=button[name="Profile menu"]',
  profileMenu: '.profile-menu',
  addButton: '.profile-line button[aria-label="Add"]',
  addConnectDevice: '.menu-item:has-text("Connect my other device")',

  /** The question a fresh My ID asks, and its two answers. */
  firstDeviceQuestion: '.my-id-notice:has-text("Is this your first device?")',
  firstDeviceYes: '.my-id-notice button:has-text("Yes")',
  connectToOther: '.my-id-notice button:has-text("connect it to my other device")',

  /** The new device: the field for My ID, a copied link or a QR code's text, and its button. */
  typeMyId: 'role=textbox[name="Type My ID"]',
  connectButton: 'role=button[name="Connect"]',

  /** The device that has My ID. */
  myIdShow: 'button.my-id-small-code, button.my-id-show',
  myIdLarge: '.my-id-large',
  myIdQr: '.my-id-code img[alt="QR code of My ID"]',

  // ---------------------------------------------------------------- My ID by number, QR code and link

  /** New device: the FOUR digits to read to the other side (its spoken label holds them). */
  newDigits: '.my-id-digits[role=img]',
  /** Device with My ID: the row that says another device asks. The request also opens by itself as the menu opens. */
  askRow: 'button.my-id-asks',
  /** Where the four digits are typed there. */
  digitsInput: 'role=textbox[name="The four numbers"]',
  /** No button: typing the last digit is enough. */
  digitsConfirm: '',
  /** Device with My ID, large view: the link as text (there once the QR code shows). */
  copyLink: 'button.my-id-copy-link',
  /** There: the one tap when somebody came with the copied link. */
  oneTapAccept: '.my-id-own button:has-text("Yes")',
  /** Device with My ID: "<name> was added." */
  deviceAdded: '.my-id-added',
  /** New device: the sentence that the other one said yes, or what follows it once it is in. */
  newConnected: '.my-id-wait:has-text("said yes"), .home-menu',
  // ---------------------------------------------------------------- a company

  /** Company side: the way to Settings › Team, Add a person, which shows the Company ID and its QR code. */
  settingsRow: '.profile-menu .menu-item:has-text("Settings")',
  settingsTeam: 'button.settings-nav-item:has-text("Team")',
  settingsDevices: 'button.settings-nav-item:has-text("Devices")',
  companyIdOpen: 'button.team-add:has-text("Add a person"):visible',
  /** There: the Company ID as digits, and the QR image. */
  companyIdNumber: '.add-panel .remote-id-row .remote-id',
  companyQr: '.add-panel .remote-id-row img.remote-qr-code',
  /** Joiner: the element with its FOUR digits (its spoken label holds them). */
  joinDigits: '.remote-code-big',
  /** Company side: the request comes into the same window; its digits field and button, then Accept. */
  companyDigits: '.add-panel input[aria-label="The four digits"]',
  companyDigitsConfirm: '.add-panel button.remote-digits-go',
  companyAccept: '.add-panel .remote-request button:text-is("Accept")',
  /** Joiner: says it is in, or the company stands open. Company side: the second row in Settings › Devices. */
  joinConnected: '.remote-ok, .rail',
  otherUsers: '#settings-devices .device-others .fold-head button', // another person's devices stand folded under it
  companyDeviceAdded: '#settings-devices .device-row >> nth=1',
  // ---------------------------------------------------------------- a guest in a meeting

  /** Host: Meetings in the rail, a new meeting for the company, and its name. Enter creates it and opens its screen. */
  meetings: '.rail-item[data-nav="calls"] button',
  newMeeting: 'role=button[name="New company meeting"]',
  newMeetingName: '#new-meeting-name',
  /** There: the sheet with the guest link, which is made as the sheet opens. */
  inviteGuests: 'role=button[name="Invite guests"]',
  guestLinkCopy: '.guest-sheet-link button:has-text("Copy link"):enabled',
  guestSheetClose: '.call-sheet-head button[aria-label="Close"]:visible',
  /** Both: the button into the meeting. The guest's waits for a name. */
  meetingJoin: 'button.meeting-join:enabled',
  hostInMeeting: '.meeting-view[data-joined]',
  cameraOn: 'role=button[name="Turn camera on"]',
  cameraOff: 'role=button[name="Turn camera off"]',
  /** Guest's page on the website: the name, the wait, the meeting. */
  guestName: 'role=textbox[name="Your name"]',
  guestWaits: 'text="Waiting to be let in"',
  guestInMeeting: 'section.meeting-stage[aria-label="Meeting"] .meeting-controls', // the form for the name has the same section, without the label
  /** Host: the card that says who asks, and its button. */
  guestAsks: '.call-knock[aria-label="Gina Guest (guest) wants to join"]',
  guestLetIn: '.call-knock[aria-label="Gina Guest (guest) wants to join"] button:text-is("Let in")',
  /** Each one's picture of the other. Asked for in the page itself, so these two are plain CSS. */
  hostSeesGuest: '.meeting-tile[aria-label^="Gina Guest, Guest"] video',
  guestSeesHost: '.meeting-tile[aria-label^="Eva Example"] video',
};
