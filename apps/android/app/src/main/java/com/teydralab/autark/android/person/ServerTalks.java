// The exchanges of joining on one connection to the meeting server, like the desktop's rendezvous/relay-asks.ts: `ask` goes to one device
// that the server named for a number, then `say` runs both ways until an `end`. The server knows two devices and an id; the words are sealed
// (SealedTalk). Its numbers (services/remote-relay/src/asks.ts): 2 typed requests a device, 64 words a side, 5 minutes.
// Owns: which exchange an id belongs to, and that all of them end with the connection. Never: opens a word, or decides how many requests
// are held (the desk does, with counts of its own). On My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.regex.Pattern;

final class ServerTalks {
    /** A request that came: `e` and `c` are the other side's first sealed word. */
    static final class Knock {
        final JoinTalk talk;
        final boolean scanned;
        final String e;
        final String c;
        Knock(JoinTalk talk, boolean scanned, String e, String c) { this.talk = talk; this.scanned = scanned; this.e = e; this.c = c; }
    }

    /** Who lets new devices in; a connection of a new device has none. */
    interface Ear {
        void ask(Knock knock);
        /** The server had to refuse somebody, because its places for this device are taken. */
        void full();
    }

    private static final Pattern CODE = Pattern.compile("[a-z_]{1,20}");
    private static final Pattern FINGERPRINT = Pattern.compile("[0-9a-f]{64}");
    private static final int MAX_ID = 64;
    private static final int MAX_WORD = 15_000;
    /** Far more than the server ever has open for one device (2 typed requests, some scanned ones, 8 of its own). */
    private static final int MOST = 32;

    private final Consumer<Map<String, Object>> send;
    private final Ear ear;
    private final Map<Object, JoinTalk> talks = new HashMap<>();

    /** `send`: a frame to the server. `ear` null: nobody is let in here. */
    ServerTalks(Consumer<Map<String, Object>> send, Ear ear) { this.send = send; this.ear = ear; }

    /** The exchange a server's answer `asked` opened, null when it is over already or never was. */
    JoinTalk talk(Object id) { return isId(id) ? talks.get(id) : null; }

    /** `asked`, `ask`, `say`, `end` or `full` from the server (RelayLink.Person.talks). */
    void frame(Map<String, Object> frame) {
        String type = Json.str(frame, "t");
        Object id = frame.get("id");
        if ("full".equals(type)) { if (ear != null) ear.full(); return; }
        if (type == null || !isId(id)) return;
        JoinTalk talk = talks.get(id);
        switch (type) {
            case "asked": if (talk == null) opened(id); return;
            case "ask": if (talk == null) asked(id, frame); return;
            case "say": {
                String word = Json.str(frame, "c");
                if (talk != null && word != null && word.length() <= MAX_WORD) talk.came(word);
                return;
            }
            case "end": {
                String code = Json.str(frame, "code");
                talks.remove(id);
                if (talk != null) talk.ended(code != null && CODE.matcher(code).matches() ? code : null);
                return;
            }
            default:
        }
    }

    /** The connection ended, and every exchange with it. */
    void dropped() {
        List<JoinTalk> all = new ArrayList<>(talks.values());
        talks.clear();
        for (JoinTalk talk : all) talk.ended(JoinWords.UNAVAILABLE);
    }

    private void asked(Object id, Map<String, Object> frame) {
        String from = Json.str(frame, "from"), e = Json.str(frame, "e"), c = Json.str(frame, "c");
        Object scanned = frame.get("scanned");
        boolean fits = from != null && FINGERPRINT.matcher(from).matches() && e != null && e.length() <= 64 && c != null && c.length() <= MAX_WORD;
        if (!fits || ear == null || talks.size() >= MOST) { send.accept(Json.map("t", "end", "id", id, "code", JoinWords.UNAVAILABLE)); return; }
        ear.ask(new Knock(opened(id), Boolean.TRUE.equals(scanned) || Double.valueOf(1).equals(scanned), e, c));
    }

    private JoinTalk opened(Object id) {
        JoinTalk talk = new JoinTalk(new JoinTalk.Wire() {
            @Override public void say(String word) { send.accept(Json.map("t", "say", "id", id, "c", word)); }
            @Override public void end(String code) {
                talks.remove(id);
                Map<String, Object> frame = Json.map("t", "end", "id", id);
                if (code != null) frame.put("code", code);
                send.accept(frame);
            }
        });
        talks.put(id, talk);
        return talk;
    }

    private static boolean isId(Object id) {
        if (id instanceof String) return !((String) id).isEmpty() && ((String) id).length() <= MAX_ID;
        return id instanceof Double && (Double) id == Math.rint((Double) id) && Math.abs((Double) id) < 9e15;
    }
}
