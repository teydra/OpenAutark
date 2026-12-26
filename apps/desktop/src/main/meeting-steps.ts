// How a guest joins in the browser pages of Google Meet, Microsoft Teams and Zoom: each service's words and fields
// (the window asks for English pages), and the two functions that read and press them.
// Owns: those words, and what a page's state is read from. A test for humans (a captcha) is only ever recognized, never
// answered. Never: keeps state – meeting-window.ts calls these once per look; both functions go into the page as text, so
// they use nothing from outside themselves.

import type { MeetingPhase, MeetingService } from '../shared/model/outside-meeting.ts';

/** `name`: the field's selector; the rest are patterns – of a button's label (enter, leave, confirm, present, camera: turns it on) or of the page's text. */
export interface MeetingWords {
  name: string; enter: string; leave: string; confirm: string; present: string[]; camera: string;
  waiting: string; refused: string; ended: string; signin: string; passcode: string; noShare: string;
}

export const ROBOT = "not a robot|verify (that )?you('re| are) (a )?human|characters you see";

export const MEETING_WORDS: Record<MeetingService, MeetingWords> = {
  meet: {
    name: 'input[type=text][aria-label*="name" i], input[type=text][placeholder*="name" i]',
    enter: '^(ask to join|join now|join anyway|continue without camera)$',
    leave: '^leave call$', confirm: '^just leave the call$',
    present: ['^(present now|share screen)$', '^(your entire screen|a window|entire screen)$'],
    camera: '^turn on camera',
    waiting: "asking to be let in|you'll join the (call|meeting) when|please wait until|waiting for .{0,40}let you in",
    refused: "you can't join this (video )?call|denied your request|request to join was denied|no one responded|check your meeting code|invalid video call",
    ended: "you('ve)? left the (meeting|call)|removed (you )?from the (meeting|call)|the (meeting|call) has ended",
    signin: 'sign in to join|need to sign in|must be signed in', passcode: '$^',
    noShare: "(can't|cannot|not allowed to) (present|share)[^.]{0,60}|presenting is turned off",
  },
  teams: {
    name: 'input[data-tid="prejoin-display-name-input"], input[placeholder*="name" i]',
    enter: '^(continue on this browser|join now)$',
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
    waiting: 'host (will|has not|to) (let you in|start|joined)[^.]{0,40}|waiting for the host|please wait[^.]{0,60}host|(meeting|webinar) has not started',
    refused: 'maximum number of attendees|(meeting|link) (id )?is (not valid|invalid)|invalid meeting|has expired|host has another meeting|automated bots aren.?t allowed',
    ended: '(meeting|it) (has been|was|is) ended|ended (this|the) meeting|removed (you )?(by|from)[^.]{0,30}|you have been removed',
    signin: 'sign in to join|authorized attendees|requires? authentication', passcode: '(incorrect|wrong|enter (the )?(meeting )?)passcode|passcode (wrong|incorrect)',
    noShare: 'host disabled[^.]{0,60}|only (the )?host[^.]{0,60}share|while (other|another) participant[^.]{0,40}',
  },
};

/**
 * One look at the page, with the next step of joining done on the way: the name, then the button. Once `entered`, what people
 * write there is their word, so only the leave button and the service's own dialogs count.
 */
export function lookAtMeeting(words: MeetingWords, robot: string, name: string, entered: boolean): { phase: MeetingPhase; words?: string } {
  const label = (element: Element): string => (element.getAttribute('aria-label') || (element as HTMLElement).innerText || '').trim();
  const buttons = [...document.querySelectorAll('button, a, [role=button]')];
  const read = (element: Element): string => ((element as HTMLElement).innerText ?? '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
  const says = (pattern: string, text: string): string | undefined => new RegExp(pattern, 'i').exec(text)?.[0].slice(0, 120);
  const leave = buttons.some((button) => new RegExp(words.leave, 'i').test(label(button))); // also while the bar is hidden
  const dialogs = [...document.querySelectorAll('[role=dialog], [role=alertdialog], .zm-modal')].map(read).join(' ');
  if (entered) {
    for (const phase of ['refused', 'ended'] as const) { // Zoom shows its meeting bar first and only then that the meeting is full
      const found = says(words[phase], leave ? dialogs : read(document.body));
      if (found) return { phase, words: found };
    }
    return { phase: leave ? 'in' : 'ended' };
  }
  const text = read(document.body);
  const puzzle = [...document.querySelectorAll('iframe')].some((frame) => /challenge|arkose|funcaptcha/i.test(`${frame.title} ${frame.src}`) && frame.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && frame.clientHeight > 100);
  const test = puzzle ? 'a picture puzzle' : says(robot, text);
  if (test) return { phase: 'robot', words: test };
  if (/^(accounts|login)\./.test(location.hostname)) return { phase: 'signin', words: location.hostname };
  for (const phase of ['refused', 'ended', 'signin', 'passcode'] as const) {
    const found = says(words[phase], text);
    if (found) return { phase, words: found };
  }
  const waits = says(words.waiting, text);
  if (waits) return { phase: 'waiting', words: waits };
  if (leave) return { phase: 'in' };
  const field = [...document.querySelectorAll<HTMLInputElement>(words.name)].find((input) => input.checkVisibility());
  if (field && field.value !== name) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, name); // React sees only the native setter
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return { phase: 'joining' }; // the button wakes up after the name
  }
  const enter = buttons.find((button) => new RegExp(words.enter, 'i').test(label(button)) && button.checkVisibility() && !button.matches(':disabled, [aria-disabled=true]')) as HTMLElement | undefined;
  enter?.click();
  return { phase: 'joining' };
}

/** Presses the first button whose label matches; false = there is none. */
export function pressInMeeting(pattern: string): boolean {
  const button = [...document.querySelectorAll<HTMLElement>('button, a, [role=button], [role=menuitem], [role=menuitemradio]')]
    .find((one) => new RegExp(pattern, 'i').test((one.getAttribute('aria-label') || one.innerText || '').trim()));
  button?.click();
  return Boolean(button);
}

/** The service's own words on why this seat may not share, read from its page. */
export function sharingRefused(pattern: string): string | null {
  return new RegExp(pattern, 'i').exec(document.body.innerText.replace(/[‘’]/g, "'").replace(/\s+/g, ' '))?.[0].slice(0, 160) ?? null;
}
