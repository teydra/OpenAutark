// Owns: what happens between "Hey Autark" and the deed (Stanislaus, 22.12.2026: "eine KI, die wirklich wartet, bis ich fertig
// gesprochen habe"; "stell dir das vor, wie jetzt wäre das Alexa"): when the words so far are looked at, how long a pause may
// be, what is said back, and the stop word's chance after a call began. At each pause (PAUSE_MS) the words so far go to the PC
// (calls.said). Only what is sure acts there: a call, a meeting, the end word, stop. Everything else goes on listening, and
// only a long quiet (END_MS) ends it: thinking for ten seconds is no end. Words that came while the PC looked make its answer
// old – "Call Thomas … back tomorrow" – so it is dropped and the next pause looks again.
// A thought to note ("notiere dir das und das", said into the room; Stanislaus, 22.12.2026) needs no end word: it goes out once
// the person stays quiet for NOTE_MS, and going on speaking goes on with it.
// A call or a joined meeting starts at once, and the phone says meanwhile whom it understood (Stanislaus, 22.12.2026: "Call X"
// acts at once); until then it waited for the line and the stop word first. When the line was said the microphone listens on
// for STOP_MS beside the call: "stopp" hangs up, anything else lets it go on. What the PC is not sure of it asks back, ASKS
// times at most; when that leads nowhere, the words the question was about stay in the bubble's line and go to nobody.
// After "I did not understand that." it listens once more (REPLY_MS), so nobody has to say the name again; the second time the turn
// ends. Anybody may be talking then: the PC first says whether the words go on with that line (`after`), and others end the turn
// without a word. After a question back it need not: whether they answer it shows by itself.
// The PC's model may also say where the words go ("tell Builder …", "send it to the task about the phone") and when ("remind
// me tomorrow at nine"): both go along (Request). A locked phone writes to no person: an agent gets those words instead.
// On the lock screen (locked) a request without the end word is not sent: it waits in the bubble's line for the unlocked
// phone – unless nobody could hear that "Hey Autark" was said at all (keeps): that is the room's talk, not a request.
// Never: Android, the microphone, or a word of a chat – what is said back is fixed lines and the name of the chat it calls,
// because anybody near a locked phone can ask for it (BubbleLock). So a locked phone asks back without naming anybody.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

final class SpokenTurn {
    /** What the turn has the phone do (main thread). */
    interface Phone {
        /** Hears what was said so far and has the PC read it (calls.said); its answer comes to answer(), or null when there was none.
         *  `action`, `among` and `about`: the question back it answers and the words that is about ("": none). `after`: the phone's
         *  line they came after, when the PC has to say first whether they are for Autark at all (else its answer is "other"), or null. */
        void look(boolean last, String action, List<String> among, String about, String after);
        /** What was read so far was no "stopp": the next look() hears only what is said from here on. */
        void fresh();
        /** The words were understood and nothing came after them yet: it listens. */
        void ready();
        /** Says the line aloud (or shows it); spoken() follows once it was said. */
        void say(String line);
        /** Starts the call in this chat, or joins the meeting there; the turn listens on beside it until over(). `before`: what
         *  was dictated ahead of it and stays in the bubble's line, or null. */
        void call(String chat, String name, String before);
        /** "Stopp": the call it just started ends, also one that does not ring yet. */
        void hangUp();
        /** A finished request: for the agents. On the locked phone sent() follows. */
        void send(Request request);
        /** The turn is over. `kept`: words that were not sent and wait in the bubble's line ("": all that was said, which the
         *  PC did not read), or null. */
        void over(String kept);
        /** Whether words that were not sent may wait in the bubble's line (SpokenTurn.keeps). */
        boolean keeps();
    }

    /** Words for the agents. `to`: the chat or task they are for, or null (the team's router finds who it is for); `at`: when
     *  the person wants to be reminded (epoch ms), 0: not said. */
    static final class Request {
        final String text;
        final BubbleNow.Row to;
        final long at;
        Request(String text, BubbleNow.Row to, long at) { this.text = text; this.to = to; this.at = at; }
        /** The person said where or when. */
        boolean placed() { return to != null || at > 0; }
    }

    /** What ends a dictation, the same for everyone in every language; the PC hears it (END_WORD in its call-spoken.ts,
     *  how it was chosen: hotword/README.md). Here it only stands in what the phone tells people. */
    static final String END_WORD = "Mission complete";

    /** A pause after which the words so far are looked at. Shorter ones are a breath within a sentence. */
    static final long PAUSE_MS = 1_200;
    /** At the turn's start (EARLY_FOR_MS) they are looked at sooner: hearing and reading take two to four seconds, and a call waited
     *  for them on top of the whole pause (spoken trial, 23.12.2026). Nothing is done sooner for it: an answer from before PAUSE_MS
     *  of quiet waits (early), and one whose person went on speaking is dropped as ever. */
    static final long EARLY_MS = 600;
    /** A call and a short request are said by then; a longer dictation is not heard at every breath. */
    static final long EARLY_FOR_MS = 10_000;
    /** Only "Hey Autark" was said, and then quiet: looked at sooner, so the phone can show that it listens (ready). */
    static final long FIRST_MS = 700;
    /** The words' own sound still comes out of the listener's memory (WakeEar.take): that is not the person going on. */
    static final long WORDS_MS = 400;
    /** Nobody said anything after "Hey Autark". */
    static final long NOTHING_MS = 8_000;
    /** The person began and is quiet: as long as somebody thinks about the next sentence. */
    static final long END_MS = 20_000;
    /** After a thought to note: longer than a breath, shorter than anybody waits for "noted". */
    static final long NOTE_MS = 5_000;
    /** After a question back, or after "I did not understand that.": an answer comes sooner. */
    static final long REPLY_MS = 8_000;
    /** After the line that says whom it calls: the stop word's chance, while the call already starts. */
    static final long STOP_MS = 1_500;
    /** … when the line stood on the lock screen instead (WakeLine): it has to be looked at first. */
    static final long STOP_SHOWN_MS = 4_000;
    /** Somebody talks on after the line – perhaps the callee, out of the loudspeaker: from here on the call has the room alone. */
    static final long STOP_MAX_MS = 6_000;
    /** Questions back in one turn; then it ends without a call. */
    static final int ASKS = 2;

    private enum Phase { LISTENING, SAYING, STOPPABLE, OVER }

    private final Phone phone;
    private final boolean german, locked;
    private Phase phase = Phase.OVER;
    private long since, looked;
    private boolean looking, last, talked, first;
    private boolean early; // the answer (soon) came before the pause was long enough to act
    private Object soon;
    private int looks; // which look is the newest one
    private boolean nothing; // there was a sound, and no word in it: as if nobody had spoken yet
    private int asks;
    private String action;
    private List<String> among = Collections.emptyList();
    private String about = ""; // the words the question back is about, or that a stop left over: they wait in the bubble's line
    private boolean missed; // it said once that it did not understand
    private String after; // that line, until the PC said that what came after it is for Autark
    private boolean called; // a call was started, and "stopp" still ends it
    private long chance = STOP_MS; // how long the stop word has
    private boolean ends; // the line being said is the last one
    private String kept;
    private Request noted; // a thought to note, read and not sent yet: the person may go on

    SpokenTurn(Phone phone, boolean german, boolean locked) {
        this.phone = phone;
        this.german = german;
        this.locked = locked;
    }

    /** The words "Hey Autark" were just heard. */
    void begin(long now) {
        phase = Phase.LISTENING;
        since = looked = now + WORDS_MS;
        first = true;
    }

    boolean over() { return phase == Phase.OVER; }

    /** Words that were not sent stay as a draft – on the locked phone only of a take that somebody meant (Dictation.sure). When
     *  its first seconds could not be heard, it may be a wrong reaction and the room's talk: nothing of that is kept. */
    static boolean keeps(boolean locked, boolean sure) { return !locked || sure; }

    /** Whether the phone may speak: not on silent or do not disturb (AudioManager's ringer mode, NotificationManager's filter;
     *  0 is a filter Android does not know), nor with the media volume at zero: nobody would hear the voice. On vibrate it does: that turns off the ringing, not an answer somebody asked for. */
    static boolean aloud(int ringer, int filter, int volume) { return ringer != 0 && filter <= 1 && volume > 0; }

    /** Several times a second: `spokeAt` is when somebody was last heard speaking (0: not yet). */
    void tick(long now, long spokeAt) {
        boolean spoke = spokeAt > since;
        long quiet = now - Math.max(spokeAt, since);
        if (phase == Phase.STOPPABLE) {
            boolean more = spokeAt > looked; // said since the line, and not read yet
            if (now - since >= END_MS) close(); // a reading that does not come
            else if (looking) return;
            else if (now - since >= (more ? STOP_MAX_MS : chance)) close();
            else if (more && quiet >= PAUSE_MS / 2) look(now, false); // was that "stopp"?
            return;
        }
        if (early && phase == Phase.LISTENING && (spokeAt > looked || quiet >= PAUSE_MS)) {
            Object read = soon;
            early = false;
            soon = null;
            answer(looks, read, now, spokeAt);
        }
        if (phase != Phase.LISTENING) return;
        talked |= spoke;
        if (looking && spokeAt <= looked) return; // the person went on and pauses again: a new look, and the one still out is an old one
        long end = action != null ? REPLY_MS : talked && !nothing ? END_MS : NOTHING_MS;
        if (spokeAt > looked && quiet >= (action == null && now - since < EARLY_FOR_MS ? EARLY_MS : PAUSE_MS)) look(now, action != null); // an answer to a question is short: read whole at once
        else if (first && !spoke && quiet >= FIRST_MS) look(now, false);
        else if (noted != null && spokeAt <= looked && quiet >= NOTE_MS) send(noted);
        else if (quiet >= end) look(now, true);
    }

    private void look(long now, boolean end) {
        looks++;
        early = false;
        soon = null;
        looking = true;
        looked = now;
        noted = null;
        last = end;
        phone.look(end, action, among, about, after);
    }

    /** The number of the look that was just asked for: its answer brings it back. */
    int looks() { return looks; }

    /** The PC's reading of the words so far (calls.said's answer; null: none came). When the person went on speaking meanwhile, or
     *  a newer look replaced this one, only the end word still counts: it was said, whatever came after it. A stop does not:
     *  "Stoff … für die Vorhänge bestellen" began like one, and the whole sentence was gone (review of 23.12.2026). */
    void answer(int look, Object said, long now, long spokeAt) {
        if (!looking || phase == Phase.OVER) return;
        Map<?, ?> read = said instanceof Map ? (Map<?, ?>) said : Collections.emptyMap();
        String kind = String.valueOf(read.get("kind"));
        // after "Anna Meyer or Anna Maier?" a send is the one picked, and the person may just have taken that back
        boolean end = kind.equals("send") && !"tell".equals(action);
        if (look != looks) {
            if (phase != Phase.LISTENING || !end) return;
        } else if (phase == Phase.LISTENING && talked && !last && spokeAt <= looked && now - Math.max(spokeAt, since) < PAUSE_MS) {
            early = true; // tick() gives it again
            soon = said;
            return;
        }
        looking = false;
        boolean only = first;
        first = false;
        if (phase == Phase.LISTENING && spokeAt > looked && !end) return; // the sentence was not finished: the next pause looks again
        if (kind.equals("stop")) {
            if (called) phone.hangUp();
            else if (string(read.get("text")) != null) about = (String) read.get("text"); // only the model heard a stop there: a longer dictation is kept
            leave(line("Stopped.", "Abgebrochen."));
            return;
        }
        if (phase == Phase.STOPPABLE) { // not "stopp": the call goes on, and tick() ends the turn or looks once more
            if (!read.isEmpty()) phone.fresh(); // a "Stopp!" after a misheard "Stoff" is read alone: "Stoff Stopp!" was no stop, and the call went on
            return;
        }
        if (kind.equals("other")) { finish(null, null); return; } // somebody talks to somebody else: nothing is said, and nothing of it kept
        String text = read.get("text") instanceof String ? (String) read.get("text") : "";
        nothing = kind.equals("request") && text.isEmpty();
        if (!read.isEmpty() && !nothing) after = null;
        if (kind.equals("call") || kind.equals("join")) {
            String chat = string(read.get("conversationId")), name = string(read.get("name"));
            if (chat == null) { miss(); return; }
            called = true;
            about = ""; // the call has them
            phase = Phase.SAYING;
            phone.say(kind.equals("join") ? line("Joining " + name + ".", "Ich gehe in " + name + ".") : line("Calling " + name + ".", "Ich rufe " + name + " an."));
            phone.call(chat, name, text.isEmpty() ? null : text); // while the line is said; one that follows from the call comes after it
        } else if (!text.isEmpty() && (kind.equals("send") || last && kind.equals("note") && phone.keeps())) {
            send(request(read, text));
        } else if (!last && kind.equals("note") && phone.keeps()) {
            noted = text.isEmpty() ? null : request(read, text);
        } else if (kind.equals("ask")) {
            ask(read, now);
        } else if (last) { // quiet for long, and nothing that acts
            if (action != null && !read.isEmpty()) miss(); // no answer to the question back
            else if (read.isEmpty()) finish(!locked ? null : phone.keeps() ? line("Autark does not answer. Your words wait in the bubble.", "Autark antwortet nicht. Deine Worte warten in der Blase.")
                    : line("Autark does not answer.", "Autark antwortet nicht."), "");
            else if (text.isEmpty()) miss();
            else finish(locked ? line("Not sent. It waits in the bubble. End with: " + END_WORD + ".", "Nicht gesendet. Es wartet in der Blase. Ende mit: " + END_WORD + ".") : null, text);
        } else if (only && !talked && kind.equals("request") && text.isEmpty()) phone.ready();
    }

    private Request request(Map<?, ?> read, String text) {
        Map<?, ?> to = read.get("to") instanceof Map ? (Map<?, ?>) read.get("to") : Collections.emptyMap();
        String id = string(to.get("id")), name = string(to.get("name"));
        long at = read.get("at") instanceof Number ? ((Number) read.get("at")).longValue() : 0;
        if (id == null || name == null) return new Request(text, null, at);
        boolean people = Boolean.TRUE.equals(to.get("people"));
        // anyone may be speaking, and the note for a locked phone's words is only read by agents (BubbleLock): one of them gets
        // these, with the name when it was the answer to a question and stands nowhere in them
        if (locked && people) return new Request(action == null ? text : text + " (" + name + ")", null, at);
        return new Request(text, new BubbleNow.Row("task".equals(to.get("kind")), id, name, "", 0, false, 0, false, false, people, false), at);
    }

    private void send(Request request) {
        phase = locked ? Phase.SAYING : Phase.OVER; // unlocked the panel shows what becomes of it, as after a tap on Send
        phone.send(request);
        if (!locked) phone.over(null);
    }

    /** The locked phone's request is kept for the agents (Outbox), or the phone had no room for it: then it stays a draft. */
    void sent(boolean done) {
        if (phase != Phase.SAYING || ends) return;
        finish(done ? line("Sent.", "Gesendet.") : line("Not sent. It waits in the bubble.", "Nicht gesendet. Es wartet in der Blase."), done ? null : "");
    }

    private void ask(Map<?, ?> read, long now) {
        if (string(read.get("text")) != null) about = (String) read.get("text");
        // the names come with the PC's answer; only an unlocked phone says them
        List<String> names = new ArrayList<>(), ids = new ArrayList<>();
        if (read.get("among") instanceof List) for (Object one : (List<?>) read.get("among")) {
            if (!(one instanceof Map)) continue;
            String id = string(((Map<?, ?>) one).get("conversationId")), called = string(((Map<?, ?>) one).get("name"));
            if (id == null || called == null) continue;
            ids.add(id);
            names.add(called);
        }
        boolean join = "join".equals(read.get("action")), tell = "tell".equals(read.get("action"));
        action = join ? "join" : tell ? "tell" : "call";
        among = ids;
        if (++asks > ASKS) { miss(); return; }
        phase = Phase.SAYING;
        String or = german ? " oder " : " or ";
        if (names.isEmpty()) phone.say(join ? line("Which meeting?", "Welches Meeting?") : tell ? line("Tell whom?", "Wem soll ich es sagen?") : line("Call whom?", "Wen soll ich anrufen?"));
        else if (locked) phone.say(names.size() == 1 ? line("I am not sure who. Say the full name.", "Ich bin nicht sicher, wer. Sag den ganzen Namen.")
                : line("There is more than one. Say the full name.", "Davon gibt es mehrere. Sag den ganzen Namen."));
        else if (names.size() == 1) phone.say(line("Do you mean " + names.get(0) + "?", "Meinst du " + names.get(0) + "?"));
        else phone.say(String.join(", ", names.subList(0, names.size() - 1)) + or + names.get(names.size() - 1) + "?");
    }

    /** Nothing it could understand. Once it says so and listens on; quiet after that ends the turn without a second line. A take that
     *  nobody may have meant (keeps) gets no second chance: it would be the room's. */
    private void miss() {
        if (!talked && (missed || action == null)) { finish(null, about.isEmpty() || !phone.keeps() ? null : about); return; }
        if (missed || !phone.keeps()) { leave(sorry()); return; }
        missed = true;
        talked = nothing = false;
        after = action == null ? sorry() : null;
        phase = Phase.SAYING;
        phone.say(sorry());
    }

    /** The line was said. What the microphone heard of the phone's own voice meanwhile is not the person. */
    void spoken(long now) { spoken(now, true); }

    /** `aloud`: said; else it was only shown (WakeLine). */
    void spoken(long now, boolean aloud) {
        if (phase != Phase.SAYING) return;
        chance = aloud ? STOP_MS : STOP_SHOWN_MS;
        since = looked = now;
        if (ends) { close(); return; }
        phase = called ? Phase.STOPPABLE : Phase.LISTENING;
    }

    /** The microphone or the phone went, or the person touched something: over at once, nothing more is started. */
    void stop() {
        if (phase == Phase.OVER) return;
        kept = null;
        close();
    }

    /** Over without a deed: what a question back was about, or a stop left over, is not lost: it waits in the bubble's line. */
    private void leave(String line) {
        boolean waits = !about.isEmpty() && phone.keeps();
        finish(waits ? line + " " + line("Your words wait in the bubble.", "Deine Worte warten in der Blase.") : line, waits ? about : null);
    }

    private void finish(String line, String words) {
        looking = false; // an answer that comes later changes nothing
        kept = words;
        if (line == null) { close(); return; }
        ends = true;
        phase = Phase.SAYING;
        phone.say(line);
    }

    private void close() {
        phase = Phase.OVER;
        phone.over(phone.keeps() ? kept : null);
    }

    private String sorry() { return line("I did not understand that.", "Das habe ich nicht verstanden."); }

    private String line(String english, String german) { return this.german ? german : english; }

    private static String string(Object value) { return value instanceof String && !((String) value).isEmpty() ? (String) value : null; }
}
