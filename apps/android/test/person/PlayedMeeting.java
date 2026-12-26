// Owns: the meeting server between the phones that run in one world: who stands at a number, and one exchange for each request, from a phone that
// runs or from a device the test plays.
// Never: what is said in it, the devices only the test plays (PlayedPlaces).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

final class PlayedMeeting {
    /** So many typed requests wait for one device; another one is sent away, and the device hears that. */
    private static final int TYPED = 2;

    /** One connection. */
    private static final class Stands {
        final Consumer<Map<String, Object>> back;
        final Object pub, box, boxSig;
        /** Null: it is at no number. */
        String root;
        Object links;
        Stands(Consumer<Map<String, Object>> back, Map<String, Object> hello) {
            this.back = back;
            pub = hello.get("pub");
            box = hello.get("box");
            boxSig = hello.get("boxSig");
        }
        String fp() { return Whom.fingerprintOf((String) pub); }
        String number() { return root == null ? null : PersonProof.numberOf(PersonProof.longOf(root)); }
    }

    private static final class Exchange {
        final Consumer<Map<String, Object>> from, to;
        final boolean scanned;
        Exchange(Consumer<Map<String, Object>> from, Consumer<Map<String, Object>> to, boolean scanned) { this.from = from; this.to = to; this.scanned = scanned; }
        boolean has(Consumer<Map<String, Object>> one) { return from == one || to == one; }
        Consumer<Map<String, Object>> other(Consumer<Map<String, Object>> one) { return from == one ? to : from; }
    }

    private final List<Stands> all = new ArrayList<>();
    private final Map<String, Exchange> open = new HashMap<>();
    private int ids;

    // ------------------------------------------------------------------ the phones that run

    void comes(Map<String, Object> hello, Consumer<Map<String, Object>> back) { all.add(new Stands(back, hello)); }

    /** The server said yes to its number. */
    @SuppressWarnings("unchecked")
    void takes(Map<String, Object> frame, Consumer<Map<String, Object>> back) {
        Map<String, Object> person = (Map<String, Object>) frame.get("person");
        for (Stands one : new ArrayList<>(all)) {
            if (one.back != back) continue;
            one.root = (String) person.get("root");
            one.links = person.get("links");
            all.removeIf(other -> other != one && one.pub.equals(other.pub)); // it came back over a new connection
        }
    }

    /** False: it is for none of the phones that run. */
    boolean frame(Map<String, Object> frame, Consumer<Map<String, Object>> back) {
        String t = Json.str(frame, "t"), id = Json.str(frame, "id");
        if ("find".equals(t)) return find(frame, back);
        if ("ask".equals(t)) return ask(frame, back);
        Exchange exchange = id == null ? null : open.get(id);
        if (exchange == null || !exchange.has(back)) return false;
        if ("end".equals(t)) open.remove(id);
        exchange.other(back).accept(frame);
        return true;
    }

    /** The connection behind `back` is gone, and every exchange on it. */
    void dropped(Consumer<Map<String, Object>> back) {
        all.removeIf(one -> one.back == back);
        for (Map.Entry<String, Exchange> one : new ArrayList<>(open.entrySet())) {
            if (!one.getValue().has(back)) continue;
            open.remove(one.getKey());
            one.getValue().other(back).accept(Json.map("t", "end", "id", one.getKey()));
        }
    }

    private boolean find(Map<String, Object> frame, Consumer<Map<String, Object>> back) {
        List<Object> entries = new ArrayList<>();
        String root = null;
        for (Stands one : all) {
            if (one.number() == null || !one.number().equals(frame.get("id"))) continue;
            root = one.root;
            entries.add(Json.map("pub", one.pub, "links", one.links, "box", one.box, "boxSig", one.boxSig));
        }
        if (root == null) return false;
        back.accept(Json.map("t", "found", "ref", frame.get("ref"), "root", root, "entries", entries));
        return true;
    }

    private boolean ask(Map<String, Object> frame, Consumer<Map<String, Object>> back) {
        Stands to = null, from = null;
        for (Stands one : all) {
            if (one.root != null && one.fp().equals(frame.get("to"))) to = one;
            if (one.back == back) from = one;
        }
        if (to == null || from == null) return false;
        boolean scanned = Boolean.TRUE.equals(frame.get("scanned"));
        if (!room(to, scanned)) {
            back.accept(Json.map("t", "error", "ref", frame.get("ref"), "code", "full"));
            return true;
        }
        String id = opens(back, to, scanned);
        back.accept(Json.map("t", "asked", "ref", frame.get("ref"), "id", id));
        to.back.accept(asks(id, from.fp(), frame.get("e"), frame.get("c"), scanned));
        return true;
    }

    private boolean room(Stands to, boolean scanned) {
        int typed = 0;
        for (Exchange one : open.values()) if (one.to == to.back && !one.scanned) typed++;
        if (scanned || typed < TYPED) return true;
        to.back.accept(Json.map("t", "full"));
        return false;
    }

    private String opens(Consumer<Map<String, Object>> from, Stands to, boolean scanned) {
        String id = "m" + ++ids;
        open.put(id, new Exchange(from, to.back, scanned));
        return id;
    }

    private static Map<String, Object> asks(String id, String from, Object e, Object c, boolean scanned) {
        Map<String, Object> ask = Json.map("t", "ask", "id", id, "from", from, "e", e, "c", c);
        if (scanned) ask.put("scanned", true);
        return ask;
    }

    // ------------------------------------------------------------------ a device the test plays

    /** It asks the phone with this key to let it in. */
    PlayedNew.Asks knocks(PlayedNew who, String key, boolean scanned) {
        Stands to = at(key);
        return brings(who, to, who.asks(key, (String) to.box, scanned));
    }

    /** It is in, and asks that phone for the list. */
    PlayedNew.Asks wantsList(PlayedNew who, String key) {
        Stands to = at(key);
        who.knows(key, (String) to.box);
        return brings(who, to, who.again((String) to.box, null));
    }

    private PlayedNew.Asks brings(PlayedNew who, Stands to, PlayedNew.Asks one) {
        if (!room(to, one.scanned)) throw new AssertionError("no place for it at the server");
        String id = opens(frame -> {
            if ("say".equals(frame.get("t"))) one.there.say((String) frame.get("c"));
            else one.there.end((String) frame.get("code"));
        }, to, one.scanned);
        Consumer<Map<String, Object>> from = open.get(id).from;
        one.there.hear(new JoinTalk.Ear() {
            @Override public void word(String word) { frame(Json.map("t", "say", "id", id, "c", word), from); }
            @Override public void end(String code) {
                Map<String, Object> end = Json.map("t", "end", "id", id);
                if (code != null) end.put("code", code);
                frame(end, from);
            }
        });
        to.back.accept(asks(id, Whom.fingerprintOf(who.key), one.e, one.c, one.scanned));
        return one;
    }

    private Stands at(String key) {
        for (Stands one : all) if (one.root != null && one.pub.equals(key)) return one;
        throw new AssertionError("it does not stand at the server");
    }
}
