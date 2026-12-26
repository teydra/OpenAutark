// A new device that asks this phone on the own network whether it may join, as the desktop's runtime/person/join/near-ask.ts `hearAsker`:
// one line, one request. It hears first which device this is, then it asks, and from there on both sides have a talk.
// Owns: the first word, the one request, which words count on such a line, how long it lives.
// Never: who may open one and how many there are (LanNet, Near), what the request is worth (Desk).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import java.nio.charset.StandardCharsets;
import java.util.Map;

final class NearAsked implements Pipe.Listener, JoinTalk.Wire {
    interface Knock { void knock(JoinTalk talk, String e, String c); }

    /** What a whole request can take: its digits are on a screen for OPEN_MS, and then come a few steps of JOIN_MS each. */
    static final long LIFE_MS = JoinWords.OPEN_MS + 4 * JoinWords.JOIN_MS;
    private static final int MAX_E = 64;
    private static final int MAX_CODE = 20;

    private final Pipe pipe;
    private final Timers timers;
    private final Knock knock;
    private final JoinTalk talk = new JoinTalk(this);
    private final Object over;
    /** Until it asked. */
    private Object first;
    private boolean gone;

    private NearAsked(Pipe pipe, Timers timers, Knock knock) {
        this.pipe = pipe;
        this.timers = timers;
        this.knock = knock;
        over = timers.set(() -> pipe.close(1000), LIFE_MS);
        first = timers.set(() -> pipe.close(1000), NearAsk.FIRST_MS);
    }

    /** `me`: what this phone says of itself, or null when it has nothing to say now. */
    static void hear(Pipe pipe, Map<String, Object> me, Timers timers, Knock knock) {
        pipe.listen(new NearAsked(pipe, timers, knock));
        if (me == null) pipe.close(1000); else pipe.sendText(Json.write(me));
    }

    @Override public void message(byte[] data, boolean text) {
        Map<String, Object> word = null;
        if (text && data.length <= NearAsk.MAX_WORD) try { word = Json.object(new String(data, StandardCharsets.UTF_8)); } catch (RuntimeException unreadable) { /* null ends it */ }
        String type = word == null ? null : Json.str(word, "t"), c = word == null ? null : Json.str(word, "c");
        if ("say".equals(type) && c != null) { talk.came(c); return; }
        if ("ask".equals(type) && c != null && asks(Json.str(word, "e"), c)) return;
        String code = "end".equals(type) ? Json.str(word, "code") : JoinWords.UNAVAILABLE;
        talk.ended(code != null && code.length() > MAX_CODE ? code.substring(0, MAX_CODE) : code);
        close();
    }

    /** False: it asked already, or not in a way that can be read. */
    private boolean asks(String e, String c) {
        if (first == null || e == null || e.length() > MAX_E) return false;
        timers.clear(first);
        first = null;
        knock.knock(talk, e, c);
        return true;
    }

    @Override public void closed() {
        gone = true;
        timers.clear(over);
        if (first != null) timers.clear(first);
        first = null;
        talk.ended(null);
    }

    @Override public void say(String word) { if (!gone) pipe.sendText(Json.write(Json.map("t", "say", "c", word))); }
    @Override public void end(String code) {
        if (gone) return;
        Map<String, Object> frame = Json.map("t", "end");
        if (code != null) frame.put("code", code);
        pipe.sendText(Json.write(frame));
        close();
    }

    private void close() {
        if (gone) return;
        gone = true;
        pipe.close(1000);
    }
}
