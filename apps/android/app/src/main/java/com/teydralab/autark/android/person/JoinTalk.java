// One exchange between a person's new device and one that is already in (My ID, joining), as both ends hold it, like the desktop's
// runtime/devices/rendezvous/talk.ts: words there and back until one side ends it. The meeting server carries it or the own network does;
// who listens cannot tell.
// Owns: the words that came before anybody listened, and that an end is told once. Never: what a word means (it is sealed), time, or how
// many exchanges there may be. On My ID's one thread.
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.List;

final class JoinTalk {
    /** The way it goes out. `code` may be null in every `end` here. */
    interface Wire { void say(String word); void end(String code); }
    interface Ear { void word(String word); void end(String code); }

    /** So many words wait until somebody listens; the server passes on no more in one exchange either. */
    static final int MOST_WAITING = 64;

    private final Wire wire;
    private Ear ear;
    private List<String> waiting = new ArrayList<>();
    private boolean over;
    private String code;

    JoinTalk(Wire wire) { this.wire = wire; }

    boolean over() { return over; }

    void say(String word) { if (!over) wire.say(word); }

    /** This side ends it; its own ear hears nothing of that, and nothing more at all, also when the other side ended it before. */
    void end(String why) {
        ear = null;
        waiting = new ArrayList<>();
        if (over) return;
        over = true;
        code = why;
        wire.end(why);
    }

    /** Everything that came so far first, then what comes. A listener that ends it on the way hears no more of it. */
    void hear(Ear listener) {
        List<String> before = waiting;
        waiting = new ArrayList<>();
        ear = listener;
        for (String word : before) {
            if (ear != listener) return;
            listener.word(word);
        }
        if (over && ear == listener) tell();
    }

    // ------------------------------------------------------------------ the carrier's side

    void came(String word) {
        if (over) return;
        if (ear != null) ear.word(word);
        else if (waiting.size() < MOST_WAITING) waiting.add(word);
        else end(JoinWords.LIMIT);
    }

    /** The other side, or the way to it, is gone. */
    void ended(String why) {
        if (over) return;
        over = true;
        code = why;
        if (ear != null) tell();
    }

    private void tell() {
        Ear told = ear;
        ear = null;
        told.end(code);
    }
}
