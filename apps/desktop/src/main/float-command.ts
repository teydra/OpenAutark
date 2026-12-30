// Words following the PC wake phrase.
// Owns: interpreting the reply from calls.said against the visible draft and any open question.
// Never: listens for the wake phrase or opens a microphone.
import { END_WORD, type SpokenAsk, type SpokenCommand } from '../shared/model/call-spoken.ts';
import type { MoonwalkState } from '../shared/model/moonwalk.ts';
import type { FloatDeps, FloatView } from './float-bar-types.ts';
import type { HeyBar, HeyDeps } from './float-hey.ts';

const ENDS = new RegExp(`[\\s,;:]*${END_WORD}[\\s.!?]*$`, 'i'); // the end word is no part of a draft

/** The draft can be read: the panel is open and nothing lies over it. */
export const inSight = (view: FloatView): boolean => view.look === 'panel' && !view.quick;

/** The order to send to Tasks, if that is what was read. */
const toTasks = (command?: SpokenCommand) => ((command?.kind === 'send' || command?.kind === 'note') && command.tasks && !command.hold ? command : undefined);

/** Whether the words say more than a name: then they are kept, whatever else is made of them. */
const beyond = (words: string, name: string): boolean => words.trim().split(/\s+/).length - name.trim().split(/\s+/).length > 1;

/** Whether words read as the answer to "Which one?" pick one: a name asked about, or another name and nothing more – never "tell Clara I am late". */
function answers(words: string, to: { id: string; name: string; chatRef?: string }, asked: SpokenAsk): boolean {
  const more = beyond(words, to.name);
  if (more && /(^|\s)(tell|sag|sage|schreib|schreibe|write)\s/i.test(words)) return false;
  return offered(asked, to.id, to.chatRef) || !more;
}

function offered(asked: SpokenAsk, id: string, ref?: string): boolean {
  return asked.chatRefs ? !!ref && asked.chatRefs.includes(ref) : asked.among.includes(id);
}

/** A chat number can be reused while the app loads. Only an old opaque id can stand alone. */
function spokenTarget(id: string, chatRef?: string): boolean {
  if (typeof id !== 'string' || !/^[A-Za-z0-9._~-]{1,200}$/.test(id)) return false;
  if (chatRef === undefined) return !/^\d+\.\d+\.\d+$/.test(id);
  return typeof chatRef === 'string' && /^[A-Za-z0-9._~:-]{1,200}$/.test(chatRef);
}

export interface SpokenDeps {
  spokenMoon?: HeyDeps['spokenMoon'];
  openMoon?: HeyDeps['openMoon'];
  clear?: boolean;
  rpc: FloatDeps['rpc'];
  bar: HeyBar;
  call: FloatDeps['call'];
  allowed(): boolean;
  /** Locked or switched off: nothing is kept. Without it, whenever it is not allowed. */
  off?(): boolean;
  /** Resolves when no recording or drag holds the bubble. */
  free?(): Promise<void>;
  /** The draft was in sight when the words were said. */
  seen?: boolean;
  /** Something more was said since. */
  overtaken?(): boolean;
  say(note: string): void;
  log(line: string): void;
  redraw(): void;
  add?(words: string): void;
  asked?: SpokenAsk;
}

/** The words after "Hey Autark", as calls.said reads them for this person. `asked`: the question back they may answer; the result is the one that is open now. */
export async function doSpoken(words: string, deps: SpokenDeps): Promise<SpokenAsk | undefined> {
  let command: SpokenCommand | undefined;
  try {
    const answer = await deps.rpc.call('calls.said', { words, final: true, places: true, tasksDestination: true, moonwalk: deps.clear === true, draft: !!deps.bar.view().text.trim(), ...(deps.asked ? { asked: deps.asked } : {}) }, 30_000);
    if (answer.kind !== 'named' && answer.kind !== 'other') command = answer;
  } catch (error) {
    deps.log(`"Hey Autark": the words were not read: ${error instanceof Error ? error.message : 'error'}`); // they become the draft
  }
  const order = toTasks(command), gone = deps.asked?.text; // what a question was about stands in the field already, or he took it from there
  if (order && gone) command = { ...order, text: order.text.replace(gone, '').trim() };
  const off = () => deps.off?.() ?? !deps.allowed();
  const taken = !deps.allowed(); // the bubble is in use or away since they were said
  if (taken) {
    if (off()) return; // locked or switched off while they were read
    await deps.free?.(); // a recording sets the draft aside and would take the words with it
    if (off()) return;
  }
  const about = deps.asked?.text; // what a question back was about stands in the draft already
  const fresh = (text?: string) => (text && text !== about ? text : undefined);
  const draft = async (text: string) => {
    await deps.bar.act({ act: 'text', text: [deps.bar.view().text.trim(), text].filter(Boolean).join(' ') });
    deps.add?.(text); // before the panel opens: what is typed meanwhile must not overwrite them
    deps.redraw();
    if (taken && (!deps.bar.shown || deps.bar.view().call)) return; // hidden, or the pill of a call: it stays so
    await deps.bar.act({ act: 'open' });
    deps.redraw();
  };
  // a dictation for the tasks loses its end word; words for a chat keep the name of whom they are for
  const dictated = () => ((command?.kind === 'send' || command?.kind === 'note') && !command.to && command.text ? command.text : words.replace(ENDS, ''));
  if ((taken || deps.overtaken?.()) && command?.kind !== 'stop') { // too late to call or send: the words wait
    const order = toTasks(command);
    const kept = order ? order.text : dictated();
    if (kept) await draft(kept);
    if (order || command?.kind === 'call' || command?.kind === 'join' || command?.kind === 'ask' || (command?.kind === 'send' && about)) deps.say(order ? 'Nothing was sent. Say “send to Tasks” again.' : 'Nothing was called or sent. Say it again.');
    return;
  }
  if (command?.kind === 'moonwalk') {
    if (!deps.clear || deps.asked || deps.bar.view().text.trim()) { await draft(words); return; }
    if (!command.text) { deps.openMoon?.(); return; }
    let state: MoonwalkState;
    try {
      state = await deps.rpc.call('moonwalk.start', { job: command.text, pc: true });
    } catch (error) {
      if (off()) return;
      await draft(words);
      deps.say(error instanceof Error ? error.message : 'Check Moonwalk before trying again.');
      return;
    }
    if (!off()) deps.spokenMoon?.(state);
    return;
  }
  if (command?.kind === 'call' || command?.kind === 'join') {
    const { conversationId, chatRef } = command;
    const ready = spokenTarget(conversationId, chatRef);
    if (ready) deps.call(conversationId, chatRef);
    const before = command.byModel ? words : fresh(command.text);
    if (before) await draft(before); // what was said before "call …" is not lost
    if (!ready) {
      if (!before) await deps.bar.act({ act: 'open' });
      deps.say('No call started. I could not confirm the chat. Say it again.');
    }
  } else if (command?.kind === 'stop') {
    const before = fresh(command.text);
    if (before) await draft(before); // the words stay for later
    await deps.bar.act({ act: 'close' });
  } else if (command?.kind === 'ask') {
    // While a question is open, words that are not just a name may be a new message, which must not get lost.
    const other = command.byModel || (about && !command.among.some((one) => offered(deps.asked!, one.conversationId, one.chatRef)));
    const message = other ? words : fresh(command.text);
    if (message) await draft(message); // the message waits while he says whom
    await deps.bar.act({ act: 'open' });
    const names = command.among.map((one) => one.name);
    deps.say(`Which one: ${names.join(', ')}? Say “Hey Autark” and the full name.`);
    const chatRefs = command.among.map((one) => one.chatRef ?? '');
    return { action: command.action, among: command.among.map((one) => one.conversationId), names, ...(chatRefs.some(Boolean) ? { chatRefs } : {}), ...(command.text ? { text: command.text } : {}) };
  } else if (command?.kind === 'send' && command.to && about && command.text === about && answers(words, command.to, deps.asked!)) {
    // The answer to "Which one?": the waiting words are for this one. What was said beside the name stays too.
    await draft(command.byModel ? `@${command.to.name} ${words}` : `@${command.to.name}`);
  } else if (toTasks(command)) {
    const send = toTasks(command)!, said = send.text;
    const alone = send.kind === 'note' && !send.done; // the PC asks for a final reading: only "send to Tasks" over a draft marks a note done
    const old = deps.bar.view().text.trim();
    const whole = [old, said].filter(Boolean).join(' ');
    const seen = (deps.seen ?? true) && inSight(deps.bar.view());
    if (deps.bar.view().sending) {
      if (said) await draft(said);
      deps.say('Still sending the last one. The draft waits.');
    } else if (old && said && alone) { // "Moonwalk, …" goes by itself, but says nothing about an older draft
      await draft(said);
      deps.say('Your draft is still open. Say “send to Tasks” to send all of it.');
    } else if (!whole) {
      deps.say('Nothing to send to your tasks.');
    } else if (old && !seen) { // nothing goes out that nobody has in sight
      if (said) await draft(said);
      else { await deps.bar.act({ act: 'open' }); deps.redraw(); }
      deps.say('Your draft was not in sight. Say “send to Tasks” again to send all of it.');
    } else {
      const bare = alone || !seen; // no old screenshot or recording goes along with a Moonwalk order
      await deps.bar.act({ act: 'text', text: whole });
      if (said) deps.add?.(said); // a field being typed in gets them before the post
      const sending = deps.bar.act({ act: 'send', text: whole, bare });
      deps.redraw(); // the field waits while it goes
      if (!(await sending).done) { // not sent: it waits in sight, with the bar's own line why
        const why = deps.bar.view().note;
        await deps.bar.act({ act: 'open' });
        if (why) deps.say(why);
      }
      deps.redraw();
    }
  } else {
    await draft(dictated());
  }
}
