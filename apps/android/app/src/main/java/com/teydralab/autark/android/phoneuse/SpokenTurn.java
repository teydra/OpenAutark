// Owns: what happens between "Hey Autark" and the deed (Stanislaus, 22.12.2026: "eine KI, die wirklich wartet, bis ich fertig
// gesprochen habe"; "stell dir das vor, wie jetzt wäre das Alexa"): when the words so far are looked at, how long a pause may
// be, what is said back, and the stop word's chance before a call. At each pause (PAUSE_MS) the words so far go to the PC
// (calls.said). Only what is sure acts there: a call, a meeting, the send words, stop. Everything else goes on listening, and
// only a long quiet (END_MS) ends it: thinking for ten seconds is no end. Words that came while the PC looked make its answer
// old – "Call Thomas … back tomorrow" – so it is dropped and the next pause looks again.
// Before a call or a joined meeting the phone says whom it understood, then the microphone listens on for STOP_MS: "stopp"
// ends it before anybody's phone rings. What the PC is not sure of it asks back, ASKS times at most.
// On the lock screen (locked) nothing said is lost and nothing is shown: a request without the send words is not sent – it
// waits in the bubble's line for the unlocked phone.
// Never: Android, the microphone, or a word of a chat – what is spoken aloud is names and fixed lines only, because anybody
// near a locked phone can ask for it (BubbleLock).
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
    /** Questions back in one turn; then it ends without a call. */
    static final int ASKS = 2;

    private enum Phase { LISTENING, SAYING, STOPPABLE, OVER }

    private final Phone phone;
    private final boolean german, locked;
    private Phase phase = Phase.OVER;
    private long since, looked;
    private boolean looking, last, talked, first;
    private int asks;
    private String action;
    private List<String> among = Collections.emptyList();
    private String chat, name, before; // the call that was announced and waits for the stop word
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

    /** Several times a second: `spokeAt` is when somebody was last heard speaking (0: not yet). */
    void tick(long now, long spokeAt) {
        boolean spoke = spokeAt > since;
        long quiet = now - Math.max(spokeAt, since);
        if (phase == Phase.STOPPABLE) {
            if (looking) return;
            if (spoke && quiet >= PAUSE_MS / 2) look(now, false); // was that "stopp"?
            else if (!spoke && quiet >= STOP_MS) act();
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
        if (phase == Phase.STOPPABLE) { act(); return; } // something was said, but not "stopp"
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
            else if (read.isEmpty()) finish(locked ? line("Autark does not answer. Your words wait in the bubble.", "Autark antwortet nicht. Deine Worte warten in der Blase.") : null, "");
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
        else if (names.size() == 1) phone.say(line("Do you mean " + names.get(0) + "?", "Meinst du " + names.get(0) + "?"));
        else phone.say(String.join(", ", names.subList(0, names.size() - 1)) + or + names.get(names.size() - 1) + "?");
    }

    /** The line was said. What the microphone heard of the phone's own voice meanwhile is not the person. */
    void spoken(long now) {
        if (phase != Phase.SAYING) return;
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

    private void finish(String line, String words) {
        kept = words;
        chat = null;
        if (line == null) { close(); return; }
        ends = true;
        phase = Phase.SAYING;
        phone.say(line);
    }

    private void close() {
        phase = Phase.OVER;
        phone.over(kept);
    }

    private String sorry() { return line("I did not understand that.", "Das habe ich nicht verstanden."); }

    private String line(String english, String german) { return this.german ? german : english; }

    private static String string(Object value) { return value instanceof String && !((String) value).isEmpty() ? (String) value : null; }
}
