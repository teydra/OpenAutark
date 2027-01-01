// Why a press was refused or the smarter model was called, as a short code for the log.
// The sentences the job passes on may name things of the screen; the log gets only the code of the sentence.
// Owns: that table. Never: a word of the sentence. What it does not know is 'other' (test/unit/moonwalk/job-story.test.ts keeps it whole).

/** The first that fits counts. */
export const WHY_CODES: readonly (readonly [code: string, sentence: RegExp])[] = [
  ['old_app', /is too old to fill a login/], // first: it follows another reason
  // the thing itself
  ['gone', /is not on the page any more|is not on this page|has nothing with these words/],
  ['covered', /lies over/],
  ['off', /can't be used now/],
  // an app that was asked for
  ['no_window', /nothing readable is in front/],
  ['not_in_front', /did not come to the front|is not in front: look again/],
  ['no_text', /did not take the text/],
  ['no_field', /no field is chosen|this needs the number of a thing|is no field to write in/],
  ['one_line', /takes one line/],
  ['no_entry', /has several entries with these words|has no entry with these words/],
  ['wrong_form', /does not take this, it goes in like/],
  ['no_key', /a phone has no key/],
  ['no_enter', /has no Enter for a field/],
  ['end_of_list', /nothing more to scroll/],
  ['no_picture', /gives no picture|gave no picture|there is no picture/],
  ['outside', /is outside the screen|has no place on this screen/],
  // the screen
  ['changed', /the screen changed: look again/],
  ['unknown', /refused without a reason known here/],
  ['silent', /answered only now|still working on it/],
  ['silent_page', /this page shows nothing for them/],
  ['nothing_changed', /the page did not change|nothing changed on the page|changed nothing on this screen/],
  ['page_asks', /asks something first|a window opened/],
  ['page_says', /the page says/],
  ['not_shown', /do not stand on (?:the|any) page/],
  // somebody else, or not allowed
  ['locked', /is locked: stop with x/],
  ['secret_field', /a secret field: only a saved login goes in there|a secret field, no user name goes in there/],
  ['person_touched', /the person is using the mouse|Android broke the touch off/],
  ['agent_has_it', /another agent has the mouse/],
  ['autark_itself', /this is Autark(?: itself|'s own window)/],
  ['permission', /asks here for a permission|asks for a permission or a password here/],
  ['other_app', /this job may only work in/],
  ['not_here', /this can't be done here|opens apps, not addresses/],
  ['login', /takes no saved login|this saved login can't be typed|no logins were handed over|is no password field|this password went in here twice|this password was sent from here twice|asks for a login now|sign in with|signing in by itself/],
  // held back until somebody looked (ahead.ts)
  ['same_name', /several things here have this name/],
  ['no_such_name', /nothing here has this name|it names nothing/],
  ['may_send', /may send it off|may send off what was written/],
  ['new_button', /a new button came with the words/],
  ['done_already', /the program did just this already/],
  ['already_on', /stands on already/],
  ['final', /nothing takes this press back/],
  ['not_whole', /compare it with every part of the JOB/],
  ['passed_over', /these lines pressed nothing/],
  ['look_first', /look at this page first|read first what|you have to see|stands in this field already/],
  // the answer
  ['no_command', /is no command|no command came/],
  ['twice', /stands twice in this answer/],
  ['no_more_words', /no more words come|the person said no more/],
  // the smarter model
  ['wanted_to_stop', /^it wanted to stop/],
  ['repeated', /was not done again/],
];

/** Sentences can quote the screen or the worker; a quote never decides the code. */
const unquoted = (why: string): string => why.replace(/"[^"]*"/g, '""');

export function whyCode(why: string): string {
  const own = why.startsWith('it wanted to stop') ? 'it wanted to stop' : unquoted(why);
  return WHY_CODES.find(([, sentence]) => sentence.test(own))?.[0] ?? 'other';
}
