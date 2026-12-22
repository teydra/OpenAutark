// Owns: what happens between "Hey Autark" and the deed (Stanislaus, 22.12.2026: "eine KI, die wirklich wartet, bis ich fertig
// gesprochen habe"; "stell dir das vor, wie jetzt wäre das Alexa"): when the words so far are looked at, how long a pause may
// be, what is said back, and the stop word's chance before a call. At each pause (PAUSE_MS) the words so far go to the PC
// (calls.said). Only what is sure acts there: a call, a meeting, the send words, stop. Everything else goes on listening, and
// only a long quiet (END_MS) ends it: thinking for ten seconds is no end. Words that came while the PC looked make its answer
// old – "Call Thomas … back tomorrow" – so it is dropped and the next pause looks again.
// Before a call or a joined meeting the phone says whom it understood, then the microphone listens on for STOP_MS: "stopp"
// ends it before anybody's phone rings. The whole time is waited: a cough or a door in it is read and starts nothing, the
// "stopp" may still come. Silence to its end means go; something that was said and could not be heard or read ends it too,
// because it may have been "stopp". What the PC is not sure of it asks back, ASKS times at most.
// On the lock screen (locked) a request without the send words is not sent: it waits in the bubble's line for the unlocked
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
        /** Hears what was said so far and has the PC read it (calls.said); its answer comes to answer(), or null when there was none. */
        void look(boolean last, String action, List<String> among);
        /** The words were understood and nothing came after them yet: it listens. */
        void ready();
        /** Says the line aloud (or shows it); spoken() follows once it was said. */
        void say(String line);
        /** Starts the call in this chat, or joins the meeting there. `before`: what was dictated ahead of it and stays in the
         *  bubble's line, or null. */
        void call(String chat, String name, String before);
        /** A finished request: for the agents. On the locked phone sent() follows. */
        void send(String text);
        /** The turn is over. `kept`: words that were not sent and wait in the bubble's line ("": all that was said, which the
         *  PC did not read), or null. */
        void over(String kept);
        /** Whether words that were not sent may wait in the bubble's line (SpokenTurn.keeps). */
        boolean keeps();
    }

    /** A pause after which the words so far are looked at. Shorter ones are a breath within a sentence. */
    static final long PAUSE_MS = 1_200;
    /** Only "Hey Autark" was said, and then quiet: looked at sooner, so the phone can show that it listens (ready). */
    static final long FIRST_MS = 700;
    /** The words' own sound still comes out of the listener's memory (WakeEar.take): that is not the person going on. */
    static final long WORDS_MS = 400;
    /** Nobody said anything after "Hey Autark". */
    static final long NOTHING_MS = 8_000;
    /** The person began and is quiet: as long as somebody thinks about the next sentence. */
    static final long END_MS = 20_000;
    /** After a question back: an answer comes sooner. */
    static final long REPLY_MS = 8_000;
    /** After the line that says whom it calls: the stop word's chance. */
    static final long STOP_MS = 1_500;
    /** … when the line stood on the lock screen instead (WakeLine): it has to be looked at first. */
    static final long STOP_SHOWN_MS = 4_000;
    /** Questions back in one turn; then it ends without a call. */
    static final int ASKS = 2;

    private enum Phase { LISTENING, SAYING, STOPPABLE, OVER }

    private final Phone phone;
    private final boolean german, locked;
    private Phase phase = Phase.OVER;
    private long since, looked, cleared; // cleared: in the stop word's chance, up to here was read and is no "stopp"
    private boolean looking, last, talked, first;
    private int asks;
    private String action;
    private List<String> among = Collections.emptyList();
    private String chat, name, before; // the call that was announced and waits for the stop word
    private long chance = STOP_MS; // how long the stop word has
    private boolean ends; // the line being said is the last one
    private String kept;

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
            boolean unread = spokeAt > Math.max(since, cleared);
            if (now - since >= END_MS) unheard(); // talk without an end or a reading that does not come, and "stopp" may be in it
            else if (looking) return;
            else if (unread && quiet >= PAUSE_MS / 2) look(now, false); // was that "stopp"?
            else if (!unread && now - since >= chance) act();
            return;
        }
        if (phase != Phase.LISTENING || looking) return;
        talked |= spoke;
        long end = action != null ? REPLY_MS : talked ? END_MS : NOTHING_MS;
        if (spokeAt > looked && quiet >= PAUSE_MS) look(now, action != null); // an answer to a question is short: read whole at once
        else if (first && !spoke && quiet >= FIRST_MS) look(now, false);
        else if (quiet >= end) look(now, true);
    }

    private void look(long now, boolean end) {
        looking = true;
        looked = now;
        last = end;
        phone.look(end, action, among);
    }

    /** The PC's reading of the words so far (calls.said's answer; null: none came). */
    void answer(Object said, long now, long spokeAt) {
        if (!looking || phase == Phase.OVER) return;
        looking = false;
        boolean only = first;
        first = false;
        Map<?, ?> read = said instanceof Map ? (Map<?, ?>) said : Collections.emptyMap();
        String kind = String.valueOf(read.get("kind"));
        if (kind.equals("stop")) { finish(line("Stopped.", "Abgebrochen."), before); return; } // before a call: no call, the dictation ahead of it stays
        if (phase == Phase.STOPPABLE) { // something was said
            if (read.isEmpty()) unheard();
            else cleared = looked; // not "stopp": the rest of the time is still waited, and what came since is looked at (tick)
            return;
        }
        // the person went on speaking while the PC read: that sentence was not finished. Send words are: they end it.
        if (spokeAt > looked && !kind.equals("send")) return;
        String text = read.get("text") instanceof String ? (String) read.get("text") : "";
        if (kind.equals("call") || kind.equals("join")) {
            chat = string(read.get("conversationId"));
            name = string(read.get("name"));
            before = text.isEmpty() ? null : text;
            if (chat == null) { finish(sorry(), null); return; }
            phase = Phase.SAYING;
            phone.say(kind.equals("join") ? line("Joining " + name + ".", "Ich gehe in " + name + ".") : line("Calling " + name + ".", "Ich rufe " + name + " an."));
        } else if (kind.equals("send") && !text.isEmpty()) {
            if (!locked) { // the panel shows what becomes of it, as after a tap on Send
                phase = Phase.OVER;
                phone.send(text);
                phone.over(null);
                return;
            }
            phase = Phase.SAYING;
            phone.send(text);
        } else if (kind.equals("ask")) {
            ask(read, now);
        } else if (last) { // quiet for long, and nothing that acts
            if (action != null && !read.isEmpty()) finish(sorry(), null); // no answer to the question back
            else if (read.isEmpty()) finish(!locked ? null : phone.keeps() ? line("Autark does not answer. Your words wait in the bubble.", "Autark antwortet nicht. Deine Worte warten in der Blase.")
                    : line("Autark does not answer.", "Autark antwortet nicht."), "");
            else if (text.isEmpty()) finish(talked ? sorry() : null, null);
            else finish(locked ? line("Not sent. It waits in the bubble. End with: send to Autark.", "Nicht gesendet. Es wartet in der Blase. Ende mit: send to Autark.") : null, text);
        } else if (only && !talked && kind.equals("request") && text.isEmpty()) phone.ready();
    }

    /** The locked phone's request is kept for the agents (Outbox), or the phone had no room for it: then it stays a draft. */
    void sent(boolean done) {
        if (phase != Phase.SAYING || ends) return;
        finish(done ? line("Sent.", "Gesendet.") : line("Not sent. It waits in the bubble.", "Nicht gesendet. Es wartet in der Blase."), done ? null : "");
    }

    private void ask(Map<?, ?> read, long now) {
        if (++asks > ASKS) { finish(sorry(), null); return; }
        // the names come with the PC's answer; only an unlocked phone says them
        List<String> names = new ArrayList<>(), ids = new ArrayList<>();
        if (read.get("among") instanceof List) for (Object one : (List<?>) read.get("among")) {
            if (!(one instanceof Map)) continue;
            String id = string(((Map<?, ?>) one).get("conversationId")), called = string(((Map<?, ?>) one).get("name"));
            if (id == null || called == null) continue;
            ids.add(id);
            names.add(called);
        }
        boolean join = "join".equals(read.get("action"));
        action = join ? "join" : "call";
        among = ids;
        phase = Phase.SAYING;
        String or = german ? " oder " : " or ";
        if (names.isEmpty()) phone.say(join ? line("Which meeting?", "Welches Meeting?") : line("Call whom?", "Wen soll ich anrufen?"));
        else if (locked) phone.say(names.size() == 1 ? line("I am not sure who. Say the full name.", "Ich bin nicht sicher, wer. Sag den ganzen Namen.")
                : line("There is more than one. Say the full name.", "Davon gibt es mehrere. Sag den ganzen Namen."));
        else if (names.size() == 1) phone.say(line("Do you mean " + names.get(0) + "?", "Meinst du " + names.get(0) + "?"));
        else phone.say(String.join(", ", names.subList(0, names.size() - 1)) + or + names.get(names.size() - 1) + "?");
    }

    /** The line was said. What the microphone heard of the phone's own voice meanwhile is not the person. */
    void spoken(long now) { spoken(now, true); }

    /** `aloud`: said; else it was only shown (WakeLine). */
    void spoken(long now, boolean aloud) {
        if (phase != Phase.SAYING) return;
        chance = aloud ? STOP_MS : STOP_SHOWN_MS;
        since = looked = now;
        if (ends) { close(); return; }
        phase = chat != null ? Phase.STOPPABLE : Phase.LISTENING;
    }

    /** The microphone or the phone went, or the person touched something: over at once, nothing is started. */
    void stop() {
        if (phase == Phase.OVER) return;
        kept = null;
        close();
    }

    private void act() {
        String to = chat, called = name;
        phase = Phase.OVER;
        phone.call(to, called, before);
        phone.over(null);
    }

    /** In the stop word's chance something was said that nobody heard or read: no call. */
    private void unheard() { finish(line("Not understood, so no call.", "Nicht verstanden, also kein Anruf."), before); }

    private void finish(String line, String words) {
        looking = false; // an answer that comes later changes nothing
        kept = words;
        chat = null;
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
