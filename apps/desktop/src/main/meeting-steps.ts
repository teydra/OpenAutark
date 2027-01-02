// How a guest joins in the browser pages of Google Meet, Microsoft Teams, Zoom and other meeting pages: the words and fields
// (the window asks for English pages), and the two functions that read and press them.
// Owns: those words, and what a page's state is read from. A test for humans (a captcha) is only ever recognized, never
// answered. Never: keeps state – meeting-window.ts calls these once per look; both functions go into the page as text, so
// they use nothing from outside themselves.

import type { MeetingPhase, MeetingService } from '../shared/model/outside-meeting.ts';

/** `name`: the field's selector; the rest are patterns – of a button's label (enter, leave, confirm, present, camera: turns it on) or of the page's text. */
export interface MeetingWords {
  name: string; enter: string; leave: string; confirm: string; present: string[]; camera: string;
  waiting: string; refused: string; ended: string; signin: string; passcode: string; noShare: string;
  /** A way out can already show in front of the door: with a name field or a join button still there, the seat is not in. */
  door?: true;
  /** The page's words while it is still on its way in, though the meeting's bar already shows: the seat is not in yet. */
  busy?: string;
  /** A person joins in this window: the page is only read, and an empty name field filled once. */
  byHand?: true;
}

export const ROBOT = "not a robot|verify (that )?you('re| are) (a )?human|characters you see";

export const MEETING_WORDS: Record<MeetingService, MeetingWords> = {
  meet: {
    name: 'input[type=text][aria-label*="name" i], input[type=text][placeholder*="name" i]',
    enter: '^(continue as guest|ask to join|join now|join anyway|continue without camera)$',
    leave: '^leave call$', confirm: '^just leave the call$',
    present: ['^(present now|share screen)$', '^(your entire screen|a window|entire screen)$'],
    camera: '^turn on camera',
    waiting: "asking to be let in|you'll join the (call|meeting) when|please wait until|waiting for .{0,40}let you in",
    refused: "you can't join this (video )?call|denied your request|request to join was denied|no one responded|check your meeting code|invalid video call",
    ended: "you('ve)? left the (meeting|call)|removed (you )?from the (meeting|call)|the (meeting|call) has ended",
    // "Or sign in to join" stands beside "Continue as guest" (seen 2.1.2027): an offer, not a demand.
    signin: '(?<!\\bor )sign in to join|need to sign in|must be signed in', passcode: '$^',
    noShare: "(can't|cannot|not allowed to) (present|share)[^.]{0,60}|presenting is turned off",
  },
  teams: {
    name: 'input[data-tid="prejoin-display-name-input"], input[placeholder*="name" i]',
    enter: '^(continue on this browser|join( the)? meeting from this browser|join now)$', // work and personal launcher pages
    leave: '^leave( |\\(|$)', confirm: '^leave$',
    present: ['^share( |\\(|$)', '^(screen, window,? or tab|screen|window)'],
    camera: '^turn (on (camera|video)|(camera|video) on)',
    waiting: "let you in|we've let people in the meeting know|when the meeting starts|waiting for .{0,40}admit",
    refused: "denied access|request to join was declined|no one responded|(couldn't|can't) (find|join) (the|this) meeting|meeting (isn't|is not) available",
    ended: 'you left the meeting|removed from (the|this) meeting|meeting (has )?ended',
    signin: 'sign in to join|need to sign in|only .{0,40}signed[- ]in', passcode: 'enter (the |a )?(meeting )?passcode',
    noShare: "(can't|cannot|not allowed to|don't have permission to) (present|share)[^.]{0,60}|only (organizers|presenters)[^.]{0,60}",
  },
  zoom: {
    name: '#input-for-name',
    enter: '^join$',
    leave: '^leave$', confirm: '^leave meeting$',
    present: ['^share( screen)?$'],
    camera: '^start (my )?video',
    // Zoom shows its meeting bar for a moment before the waiting room or the meeting is there.
    busy: 'joining meeting',
    waiting: 'host (will|has not|to) (admit you|let you in|start|joined)[^.]{0,40}|we.ve let them know you.re here|waiting for the host|please wait[^.]{0,60}host|(meeting|webinar) has not started',
    refused: 'maximum number of attendees|(meeting|link) (id )?is (not valid|invalid)|invalid meeting|has expired|host has another meeting|automated bots aren.?t allowed',
    ended: '(meeting|it) (has been|was|is) ended|ended (this|the) meeting|removed (you )?(by|from)[^.]{0,30}|you have been removed',
    signin: 'sign in to join|authorized attendees|requires? authentication', passcode: '(incorrect|wrong|enter (the )?(meeting )?)passcode|passcode (wrong|incorrect)',
    noShare: 'host disabled[^.]{0,60}|only (the )?host[^.]{0,60}share|while (other|another) participant[^.]{0,40}',
  },
  web: {
    door: true, // Jitsi's pre-join page has "Leave the meeting"
    name: 'input:is(:not([type]), [type=text]):is([aria-label*="name" i], [placeholder*="name" i], [autocomplete=name i], [autocomplete=nickname i], [name*="displayname" i], [id*="displayname" i])'
      + ':not([aria-label*="room" i], [placeholder*="room" i], [aria-label*="meeting" i], [placeholder*="meeting" i], [aria-label*="mail" i], [placeholder*="mail" i])',
    enter: '^(join( (now|meeting|the meeting|call|the call|room|studio|the studio|conference|as (a )?guest|anyway|from (your )?browser|in (the )?browser))?|ask to join|enter (room|meeting)|continue (in|on) (this |the )?browser)$',
    leave: '^(leave( (the )?(meeting|call|room|studio|conference))?|hang ?up|end call|disconnect)$', confirm: '^(leave( (the )?(meeting|call|room|studio|conference))?|yes, leave)$',
    present: ['^(present( now)?|share( (your )?screen)?|start (screen ?shar(e|ing)|sharing (your )?screen)|screen ?shar(e|ing))$', '^(your entire screen|entire screen|screen|a window|window)$'],
    camera: '^(start|turn on) (my )?(camera|video)',
    waiting: 'waiting for (the |a |an )?(host|moderator)|(host|moderator) (will|has to|needs to) (let you in|admit)|asking to (join|be let in)|waiting to be (let in|admitted)|(you are|wait) in the lobby|knocking',
    refused: "(request to join (was )?(denied|declined|rejected))|join request was (denied|declined|rejected)|you (can't|cannot) join|(meeting|room|conference) (is full|not found|does not exist)|invalid (meeting|room) (link|id|code)|maximum number of (participants|users)|you have been (banned|blocked)",
    ended: "you('ve)? (have )?left the (meeting|call|room|studio|conference)|you (have been|were) (removed|kicked)|kicked you out of the (meeting|call|room|conference)|(meeting|call|conference) (has )?(been )?ended|you have been disconnected",
    signin: 'sign[ -]?in to join|log[ -]?in to join|(need|must|have) to (sign|log) ?in|must be (signed|logged)[ -]in|authentication required',
    passcode: '(enter|incorrect|wrong|invalid) (the )?(meeting |room )?(passcode|password)|(meeting|room|passcode|password) (is )?required',
    noShare: "(screen ?)?sharing (is )?(disabled|not allowed)[^.]{0,60}|(can't|cannot|not allowed to) (present|share)[^.]{0,60}",
  },
};

/** A whole word in English or German; \b knows no umlauts. */
const whole = (words: string[]): string => `(?<![a-zäöüß0-9])(${words.join('|')})(?![a-zäöüß0-9])`;

/**
 * What no seat presses, whatever a model says: accounts, consent, letting others in, recording, sending, getting apps,
 * money, hosting, ending a meeting for others. English and German words; a model's press must pass JOIN_PRESS as well.
 */
export const FORBIDDEN = whole([
  "sign(ing)?[ -]?(in|up|on)", "log[ -]?(in|on)", "register", "registration", "(create|my) (an )?account", "(continue|join|proceed) (with|via) (google|apple|microsoft|facebook|github|linkedin|okta|sso|e-?mail)", "single sign",
  "accept[a-z]*", "agree[a-z]*", "consent[a-z]*", "allow all", "allow (all )?cookies", "terms", "privacy", "polic(y|ies)", "conditions",
  "admit[a-z]*", "approve[a-z]*", "let ([a-z]+ ){0,2}in", "record[a-z]*", "transcri[a-z]+", "send", "invite[a-z]*",
  "download[a-z]*", "install[a-z]*", "open ([a-z-]+ ){0,3}(app|desktop)", "get (the |our )?app", "use (the )?(desktop |mobile )?app", "launch",
  "pay(ment)?", "buy", "purchase", "subscri[a-z]+", "upgrade", "(free )?trial", "delete", "remove",
  "end (the )?(meeting|call) for", "(end|leave)[a-z ]{0,30} for (all|everyone)", "close ([a-z]+ ){0,2}(meeting|call|room|conference|session)", "in (the |our )?((desktop|mobile) )?app",
  "(besprechung|konferenz|raum|anruf|meeting|sitzung) (schließen|beenden)", "in der ((desktop|mobil)[ -]?)?app","(start|create|host|schedule) (a |an |new |instant |my )*(meeting|call|room)", "new meeting",
  "robot", "(i'?m|i am|you are|you're|verify)[a-z ]{0,20} human", "captcha",
  // German
  "anmeld[a-zäöüß]*", "angemeldet", "einlogg[a-zäöüß]*", "eingeloggt", "registrier[a-zäöüß]*", "konto (erstellen|anlegen)", "(weiter|fortfahren|teilnehmen|beitreten) (mit|über) (google|apple|microsoft|facebook|github|linkedin|okta|sso|e-?mail)", "(mit|über) (google|apple|microsoft|facebook|github|linkedin|okta|sso|e-?mail) (weiter|fortfahren|teilnehmen|beitreten)",
  "akzeptier[a-zäöüß]*", "annehmen", "zustimm[a-zäöüß]*", "zugestimmt", "stimme[^.]{0,80} zu", "einverstanden", "willige[^.]{0,80} ein", "einwillig[a-zäöüß]*", "genehmig[a-zäöüß]*", "gestatt[a-zäöüß]*", "erlaube", "bestätig[a-zäöüß]*", "erlauben", "zulassen",
  "datenschutz[a-zäöüß]*", "[a-zäöüß]*bedingungen", "agb", "richtlinien?",
  "einlassen", "(rein|ein|herein)lassen", "lass(en)? (sie )?(ihn |alle )?(ein|rein|herein)",
  "aufnahme[a-zäöüß]*", "aufnehmen", "aufzeichn[a-zäöüß]*", "mitschneiden", "mitschnitt", "senden", "sende", "absenden", "abschicken", "einlad[a-zäöüß]*",
  "herunterlad[a-zäöüß]*", "runterlad[a-zäöüß]*", "installier[a-zäöüß]*", "app (öffnen|starten|holen|verwenden|nutzen|herunterladen)", "öffnen (in|mit) (der )?([a-z-]+[ -])?app",
  "bezahl[a-zäöüß]*", "zahlen", "zahlungspflichtig[a-zäöüß]*", "kaufen", "abonn[a-zäöüß]*", "upgraden", "testversion", "kostenlos testen", "lösch[a-zäöüß]*", "entfern[a-zäöüß]*",
  "(beenden|verlassen|schließen)[a-zäöüß ]{0,30} für alle", "für alle (beenden|verlassen|schließen)", "(meeting|besprechung|anruf|raum|konferenz) (starten|erstellen|planen)", "neue[sr]? (meeting|besprechung|konferenz)",
  "roboter", "ich bin (ein )?mensch",
]);

/** "Continue without signing in" is the guest's way: what a label declines is not what it does. Cut before FORBIDDEN reads it. */
export const DECLINED = '(?<![a-zäöüß])((without ((a|an|the) )?|no )(sign(ing)?[ -]?(in|up)|log(ging)?[ -]?(in|on)|registration|registering|download(ing)?|install(ation|ing)?)|without ((a|an|the) )?account|no account (needed|required)|(ohne|kein[a-z]*) (anmeldung|registrierung|download|installation)|ohne konto|kein konto (nötig|erforderlich|notwendig))(?![a-zäöüß])';

/** A model presses nothing that still speaks of an account or cookies, unless the same label turns it down. */
export const ASKS = '(?<![a-zäöüß])(account|konto|cookies?)(?![a-zäöüß])';
export const TURNS_DOWN = '(?<![a-zäöüß])(reject|decline|ablehnen|without|ohne)(?![a-zäöüß])';

/** A page that says in plain text that pressing on accepts something: on a stranger's page that press is a person's. */
export const TOLD = '(?<![a-zäöüß])(by|when|upon|if you) [^.]{0,40}?(join|continu|click|enter|us|proceed)[^.]{0,160}?(agree|accept|consent)'
  + '|(joining|continuing|entering|proceeding|clicking|pressing)[^.]{0,60}(means|constitutes|indicates)[^.]{0,60}(agree|accept|consent)'
  + '|you (hereby |also )?(agree|consent|accept)[^.]{0,80}(terms|privacy|conditions|polic|record)'
  + '|(?<![a-zäöüß])(mit|durch|bei|wenn) [^.]{0,80}?(klick|beitritt|beitrittst|beitreten|teilnahme|teilnimmst|teilnehmen|fortfahren|fortfährst|nutzung)[^.]{0,160}?(stimm|akzeptier|einverstanden|willig)';

/** A sentence about the page's own "Accept" button (a cookie banner) says nothing about joining: it is cut before TOLD reads. */
export const ASIDE = '(?<![a-zäöüß])((by )?(clicking|click|pressing|selecting|tapping|choosing)( on)? ["\'“”„‘’‚«]?(accept|allow|agree|i agree|got it)'
  + '|(mit|durch|bei|wenn)( [a-zäöüß]+){0,3} (klick|klicken)( [a-zäöüß]+){0,2} ["\'“”„‘’‚«](alle[ns]? )?(akzeptier|annehm|zustimm|erlaub))[^.\\n]*';

/**
 * What a model may press: every name of the control is made of these English and German words only, one of them a verb
 * that joins or declines. A label in other words, letters or hidden characters is a person's, whatever the page's language says.
 */
export const JOIN_PRESS = {
  verbs: 'join|enter|continue|proceed|knock|skip|reject|decline|close|dismiss|beitreten|teilnehmen|fortfahren|weiter|betreten|anklopfen|überspringen|ablehnen|schließen',
  words: 'ask|to|the|a|an|this|that|my|your|it|all|and|or|of|for|with|without|no|in|on|at|from|here|now|as|anyway|only'
    + '|meeting|call|room|conference|session|lobby|guest|browser|web|app|desktop|device|link|page|popup|banner|dialog'
    + '|signing|sign|logging|log|login|account|registration|registering|download|downloading|install|installation|installing|required|needed'
    + '|cookie|cookies|necessary|essential|optional|non|audio|video|camera|microphone|mic|off|muted'
    + '|bitte|jetzt|als|gast|im|ins|am|an|den|der|die|das|dem|zum|zur|zu|mit|ohne|kein|keine|keinen|nur|alle|alles|diesem|dieses|diesen'
    + '|besprechung|anruf|raum|konferenz|sitzung|anmeldung|registrierung|konto|notwendige|notwendigen|essenzielle|erforderliche|kamera|mikrofon|ton|aus',
};

/** The fields assisted setup never types into, by what they are or call themselves; each name is tested on its own. */
export const PRIVATE_FIELD = 'password|passcode|passwort|kennwort|e-?mail|(?<![a-z])(tele|cell)?phone|telefon|handy|mobile|code|\\bpin\\b|(?<![a-z])(card|karte)(?![a-z])|^cc-|search|suche|message|nachricht|^chat|chat[ _-]?(box|input|field|text)';

/** Any way out of a meeting, for a page whose button the common words miss: a model says we are in, this must be there. */
export const LEAVE_ANY = '(?<![a-zäöüß])(leave|hang ?up|end call|disconnect|exit (the )?(call|meeting|room)|verlassen|auflegen)(?![a-zäöüß])';

/** Looks like a way out and is none, or ends it for everyone: never taken for one. */
export const NOT_A_WAY_OUT = 'for (all|everyone)|für alle|leave (a |an |your |us )*(message|voicemail|feedback|comment|review|rating)'
  // A lobby's own exit, or leaving something that is not the meeting.
  + '|(leave|exit|disconnect) (the |this |my |your )?(waiting ?room|lobby|queue|site|page|account|microphone|mic|audio)(?![a-z])'
  + '|(warteraum|wartebereich|wartezimmer|lobby|warteschlange|seite|konto|mikrofon|audio) (verlassen|trennen)';

export interface ControlRules { forbidden: string; declined: string; asks: string; turnsDown: string; told: string; aside: string; press: typeof JOIN_PRESS; private: string; leave: string; notLeave: string }
export const CONTROL_RULES: ControlRules = { forbidden: FORBIDDEN, declined: DECLINED, asks: ASKS, turnsDown: TURNS_DOWN, told: TOLD, aside: ASIDE, press: JOIN_PRESS, private: PRIVATE_FIELD, leave: LEAVE_ANY, notLeave: NOT_A_WAY_OUT };

/**
 * What a control is called, read the same way everywhere: `label`, the one name the model sees and the words match, and
 * `all`, every name it carries, uncut – what is forbidden in any of them forbids it. Goes into the page as text.
 */
export function controlNames(element: Element): { label: string; all: string[]; about?: string } {
  const tidy = (text: string | null | undefined): string => (text ?? '').normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
  const input = element as HTMLInputElement;
  const type = element.tagName === 'INPUT' ? input.type : '';
  const field = element.tagName === 'TEXTAREA' || /^(text|search|email|tel|password|number|url)$/.test(type);
  const aria = tidy(element.getAttribute('aria-label'));
  const byId = (attribute: string): string => tidy((element.getAttribute(attribute) ?? '').split(' ').map((id) => (id ? document.getElementById(id)?.innerText : '')).join(' '));
  const named = byId('aria-labelledby');
  const about = byId('aria-describedby'); // no name of it, but what stands there counts against it
  const labels = tidy([...input.labels ?? []].map((one) => one.innerText).join(' '));
  const shown = tidy((element as HTMLElement).innerText);
  const value = field ? '' : tidy(type ? input.value : '');
  const held = tidy(input.placeholder);
  const title = tidy(element.getAttribute('title'));
  const inside = [...element.querySelectorAll?.('[alt], [aria-label], [title]') ?? []].flatMap((one) => ['alt', 'aria-label', 'title'].map((name) => tidy(one.getAttribute(name))));
  const label = (aria || named || labels || (field ? held || shown : shown || (/^(button|submit)$/.test(type) ? value : '')) || title).slice(0, 80);
  return { label, all: [aria, named, labels, shown, value, held, title, ...inside].filter(Boolean), ...(about ? { about } : {}) };
}

/**
 * The page's visible controls, numbered, with some of its text – and, given `act`, one of them used: the name typed or a
 * button pressed, within `rules`. A control is used only while it still is the one the model saw (number and label). A box
 * or switch is never ticked: the words beside it, often a consent, cannot be read for sure. A step that does not fit its
 * control does nothing, and the page is looked at again. `leave`: the label of a way out, if there is one.
 */
export function pageControls(rules: ControlRules, name: string, act: { action: 'name' | 'press'; control: number; label: string } | null, names: typeof controlNames = controlNames): { view: { controls: Array<{ n: number; kind: 'button' | 'field' | 'checkbox'; label: string; set?: true; off?: true }>; text: string }; leave?: string; done?: true; needs?: string } {
  const matches = (pattern: string, ...texts: string[]): boolean => texts.some((text) => new RegExp(pattern, 'i').test(text));
  const bars = (...texts: string[]): boolean => matches(rules.forbidden, ...texts.map((text) => text.replace(new RegExp(rules.declined, 'gi'), ' ')));
  const verbs = rules.press.verbs.split('|');
  const known = new Set([...verbs, ...rules.press.words.split('|')]);
  const joining = (text: string): boolean => {
    const said = text.toLowerCase().split(/[\s.,:;!?()"'|/&+·•…»«›‹→←–—-]+/).filter(Boolean);
    return said.every((word) => known.has(word)) && said.some((word) => verbs.includes(word));
  };
  const ticked = (element: Element): boolean => (element as HTMLInputElement).checked || element.getAttribute('aria-checked') === 'true';
  const found = [...document.querySelectorAll<HTMLElement>('button, a[href], [role=button], [role=checkbox], [role=switch], [role=radio], input, textarea')]
    .filter((element) => element.checkVisibility({ visibilityProperty: true }))
    .flatMap((element) => {
      const input = element as HTMLInputElement;
      const type = element.tagName === 'INPUT' ? input.type : '';
      const kind = type === 'checkbox' || type === 'radio' || /^(checkbox|switch|radio)$/.test(element.getAttribute('role') ?? '') ? 'checkbox' as const
        : element.tagName === 'TEXTAREA' || /^(text|search|email|tel|password|number|url)$/.test(type) ? 'field' as const
          : element.tagName !== 'INPUT' || /^(button|submit)$/.test(type) ? 'button' as const : null;
      if (!kind) return [];
      const { label, all, about } = names(element);
      return label ? [{ element, kind, label, all, about }] : [];
    })
    .slice(0, 60);
  const controls = found.map(({ element, kind, label }, n) => ({
    n, kind, label,
    ...(kind === 'field' ? (element as HTMLInputElement).value ? { set: true as const } : {} : kind === 'checkbox' && ticked(element) ? { set: true as const } : {}),
    ...(element.matches(':disabled, [aria-disabled=true]') ? { off: true as const } : {}),
  }));
  const view = { controls, text: (document.body.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 1500) };
  const leave = found.find((one) => one.kind === 'button' && matches(rules.leave, one.label) && !matches(rules.notLeave, ...one.all) && !bars(...one.all))?.label;
  const out = { view, ...(leave ? { leave } : {}) };
  if (!act) return out;
  const chosen = found[act.control];
  if (!chosen || chosen.label !== act.label) return out; // the page changed meanwhile: it is looked at again
  const { element, kind, label, all, about } = chosen;
  const input = element as HTMLInputElement;
  if (act.action === 'name') {
    if (kind !== 'field') return out;
    const called = [...all, input.name ?? '', input.id ?? '', input.autocomplete ?? ''];
    if (!/^(text|)$/.test(element.getAttribute('type') ?? '') || element.tagName !== 'INPUT' || matches(rules.private, ...called)) return { ...out, needs: label };
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, name); // React sees only the native setter
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return { ...out, done: true };
  }
  // A link away from this site (or into an app) is never followed, and no file is taken.
  const link = element.closest('a[href]') as HTMLAnchorElement | null;
  const away = link && (link.hasAttribute('download') || !/^https?:$/.test(link.protocol) ? link.protocol !== 'javascript:' : link.hostname !== location.hostname && !link.hostname.endsWith(`.${location.hostname}`));
  if (kind === 'field') return out;
  const lang = (document.documentElement?.lang ?? '').trim();
  if (away || bars(...all, about ?? '') || (lang && !/^(en|de)([-_]|$)/i.test(lang))) return { ...out, needs: label };
  if (kind !== 'button') return out;
  // A consent already ticked would be given by the press: every box counts, also a hidden one, and one without a name.
  const given = [...document.querySelectorAll<HTMLElement>('[role=checkbox], [role=switch], input[type=checkbox]')]
    .filter((box) => ((box as HTMLInputElement).type === 'checkbox' || /^(checkbox|switch)$/.test(box.getAttribute('role') ?? '')) && ticked(box))
    .map((box) => names(box))
    .find((one) => one.all.every((text) => text === 'on') || bars(...one.all, one.about ?? '')); // "on": the value of a box nobody named
  if (given) return { ...out, needs: given.label || 'a box that is already ticked' };
  const declined = (text: string): string => text.replace(new RegExp(rules.declined, 'gi'), ' ');
  if (!all.every(joining) || all.some((text) => matches(rules.asks, declined(text)) && !matches(rules.turnsDown, declined(text)))) return { ...out, needs: label };
  if (matches(rules.told, (document.body.innerText ?? '').replace(new RegExp(rules.aside, 'gi'), ' ').replace(/\s+/g, ' '))) return { ...out, needs: `${label}, which the page says accepts its terms` };
  element.click();
  return { ...out, done: true };
}

/**
 * One look at the page, with the next step of joining done on the way: the name, then the button. Once `entered`, what people
 * write there is their word, so only the leave button and the service's own dialogs count.
 */
export function lookAtMeeting(words: MeetingWords, robot: string, name: string, entered: boolean, rules: ControlRules = CONTROL_RULES, names: typeof controlNames = controlNames): { phase: MeetingPhase; words?: string } {
  const matches = (pattern: string, ...texts: string[]): boolean => texts.some((text) => new RegExp(pattern, 'i').test(text));
  const buttons = [...document.querySelectorAll<HTMLElement>('button, a, [role=button]')].map((element) => ({ element, ...names(element) }));
  const read = (element: Element): string => ((element as HTMLElement).innerText ?? '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
  const says = (pattern: string, text: string): string | undefined => new RegExp(pattern, 'i').exec(text)?.[0].slice(0, 120);
  const leave = buttons.some((one) => matches(words.leave, one.label) && !matches(rules.notLeave, ...one.all)); // also while the bar is hidden
  const dialogs = [...document.querySelectorAll('[role=dialog], [role=alertdialog], .zm-modal')].map(read).join(' ');
  if (entered) {
    for (const phase of ['refused', 'ended'] as const) { // Zoom shows its meeting bar first and only then that the meeting is full
      const found = says(words[phase], leave ? dialogs : read(document.body));
      if (found) return { phase, words: found };
    }
    const back = leave ? undefined : says(words.waiting, read(document.body)); // the host sent the guest back to the door
    if (back) return { phase: 'waiting', words: back };
    return { phase: leave ? 'in' : 'ended' };
  }
  const text = read(document.body);
  const puzzle = [...document.querySelectorAll('iframe')].some((frame) => /challenge|arkose|funcaptcha/i.test(`${frame.title} ${frame.src}`) && frame.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && frame.clientHeight > 100);
  const test = puzzle ? 'a picture puzzle' : says(robot, text);
  if (test) return { phase: 'robot', words: test };
  if (/^(accounts|login)\./.test(location.hostname)) return { phase: 'signin', words: location.hostname };
  for (const phase of ['refused', 'ended', 'signin', 'passcode'] as const) {
    if (phase === 'passcode' && says(words.waiting, text)) break; // a lobby may offer the password as a button (Jitsi)
    const found = says(words[phase], text);
    if (found) return { phase, words: found };
  }
  const waits = says(words.waiting, text);
  if (waits) return { phase: 'waiting', words: waits };
  const field = [...document.querySelectorAll<HTMLInputElement>(words.name)].find((input) => input.checkVisibility());
  const joins = buttons.filter((one) => matches(words.enter, one.label) && one.element.checkVisibility());
  const bars = (...texts: string[]): boolean => matches(rules.forbidden, ...texts.map((text) => text.replace(new RegExp(rules.declined, 'gi'), ' ')));
  if (leave && !(words.door && (field || joins.length)) && !(words.busy && says(words.busy, text))) return { phase: 'in' };
  if (field && (words.byHand ? !field.value && !field.dataset.autark : field.value !== name)) {
    if (words.byHand) field.dataset.autark = 'named'; // once: what the person types there stays
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, name); // React sees only the native setter
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return { phase: words.byHand ? 'person' : 'joining' }; // the button wakes up after the name
  }
  if (words.byHand) return { phase: 'person' };
  const lang = (document.documentElement?.lang ?? '').trim();
  // On a stranger's page a join button may carry more than one name ("Join" over "Accept and join"). The known services'
  // own buttons are matched whole, so those are not filtered. A consent ticked beside them is a person's to give.
  const given = words.door && (matches(rules.told, (document.body.innerText ?? '').replace(new RegExp(rules.aside, 'gi'), ' ').replace(/\s+/g, ' ')) || [...document.querySelectorAll<HTMLInputElement>('[role=checkbox], [role=switch], input[type=checkbox]')].some((box) => {
    if (!(box.checked || box.getAttribute('aria-checked') === 'true')) return false;
    const { all, about } = names(box);
    return all.every((one) => one === 'on') || bars(...all, about ?? '');
  }));
  if (!given && (!lang || /^(en|de)([-_]|$)/i.test(lang))) joins.find((one) => !(words.door && bars(...one.all, one.about ?? '')) && !one.element.matches(':disabled, [aria-disabled=true]'))?.element.click();
  return { phase: 'joining' };
}

/** The page functions as text for the window: all they share, controlNames last, goes in as arguments. */
export const inPage = (step: typeof pageControls | typeof lookAtMeeting | typeof pressInMeeting, ...args: unknown[]): string => `(${step})(${[...args.map((one) => JSON.stringify(one)), String(controlNames)].join(',')})`;

/** Presses the first button whose label matches and that nothing forbids; false = there is none. */
export function pressInMeeting(pattern: string, rules: ControlRules = CONTROL_RULES, names: typeof controlNames = controlNames): boolean {
  const matches = (wanted: string, ...texts: string[]): boolean => texts.some((text) => new RegExp(wanted, 'i').test(text));
  const button = [...document.querySelectorAll<HTMLElement>('button, a, [role=button], [role=menuitem], [role=menuitemradio]')].find((element) => {
    const { label, all } = names(element);
    const said = all.map((text) => text.replace(new RegExp(rules.declined, 'gi'), ' '));
    return matches(pattern, label) && !matches(rules.forbidden, ...said) && !(matches(rules.leave, label) && matches(rules.notLeave, ...all));
  });
  button?.click();
  return Boolean(button);
}

/** The service's own words on why this seat may not share, read from its page. */
export function sharingRefused(pattern: string): string | null {
  return new RegExp(pattern, 'i').exec(document.body.innerText.replace(/[‘’]/g, "'").replace(/\s+/g, ' '))?.[0].slice(0, 160) ?? null;
}
