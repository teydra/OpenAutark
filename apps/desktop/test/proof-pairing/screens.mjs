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
  myIdShow: 'button.my-id-show',
  myIdLarge: '.my-id-large',
  myIdQr: '.my-id-large img[alt="QR code of My ID"]',

  // ---------------------------------------------------------------- to fill in: My ID by number, QR code and link (#5)

  /** New device: the element that shows the FOUR digits to read to the other side (today: two, .my-id-digits[role=img]). */
  newDigits: null,
  /** Device with My ID: the row or card that says another device asks, and what opens it (today: .my-id-asks). */
  askRow: null,
  /** Where the four digits are typed there (today: role=textbox[name="The two numbers"]). */
  digitsInput: null,
  /** The button after typing them, if there is one; keep '' when typing the last digit is enough. */
  digitsConfirm: null,
  /** Device with My ID, large view: "Copy the link as text" (today: 'Copy My ID' copies the digits). */
  copyLink: null,
  /** There: the one tap when somebody came with the copied link. */
  oneTapAccept: null,
  /** Device with My ID: says the new device was added (today: .my-id-added). */
  deviceAdded: null,
  /** New device: says it is connected. */
  newConnected: null,

  // ---------------------------------------------------------------- to fill in: a company (#6)

  /** Company side: what opens the place that shows the Company ID and its QR code (one click from the app). */
  companyIdOpen: null,
  /** There: the Company ID as digits, and the QR image. */
  companyIdNumber: null,
  companyQr: null,
  /** Joiner: the element with its FOUR digits. */
  joinDigits: null,
  /** Company side: the request, what opens it, the digits field, Accept. */
  companyAsk: null,
  companyDigits: null,
  companyAccept: null,
  /** Joiner: says it is in. Company side: the new device in its list. */
  joinConnected: null,
  companyDeviceAdded: null,
};
