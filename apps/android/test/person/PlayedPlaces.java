// Owns: the places where a new device finds the devices of a number, as the tests play them: the meeting server's answers to `find`, `ask`, `say` and
// `end`, and the own network with one line for each request. What stands there are PlayedOld's.
// Never: what these devices say.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

final class PlayedPlaces {
    final List<PlayedOld> devices = new ArrayList<>();
    /** The server does not answer a `find`. */
    boolean mute;
    /** The server's answer to every `find` in place of its own; null: it looks. */
    Map<String, Object> says;
    /** How often somebody typed or scanned a number at the server. */
    int finds;
    private final Map<String, Exchange> open = new HashMap<>();
    private int ids;

    private static final class Exchange {
        final JoinTalk talk;
        final Consumer<Map<String, Object>> back;
        Exchange(JoinTalk talk, Consumer<Map<String, Object>> back) { this.talk = talk; this.back = back; }
    }

    PlayedOld device(String name, Phone phone) {
        PlayedOld old = new PlayedOld(name, phone, "192.168.1." + (100 + devices.size()));
        devices.add(old);
        return old;
    }

    /** One frame of a device that joins; `back` leads to it. */
    void frame(Map<String, Object> frame, Consumer<Map<String, Object>> back) {
        String t = Json.str(frame, "t");
        if ("find".equals(t)) find(frame, back);
        else if ("ask".equals(t)) ask(frame, back);
        else if ("say".equals(t) && at(frame) != null) at(frame).came(Json.str(frame, "c"));
        else if ("end".equals(t) && at(frame) != null) {
            JoinTalk talk = at(frame);
            open.remove(Json.str(frame, "id"));
            talk.ended(Json.str(frame, "code"));
        }
    }

    /** The connection behind `back` is gone, and every exchange on it. */
    void dropped(Consumer<Map<String, Object>> back) {
        for (Map.Entry<String, Exchange> one : new ArrayList<>(open.entrySet())) {
            if (one.getValue().back != back) continue;
            open.remove(one.getKey());
            one.getValue().talk.ended(null);
        }
    }

    private JoinTalk at(Map<String, Object> frame) {
        Exchange exchange = open.get(Json.str(frame, "id"));
        return exchange == null ? null : exchange.talk;
    }

    private void find(Map<String, Object> frame, Consumer<Map<String, Object>> back) {
        finds++;
        if (mute) return;
        if (says != null) { says.put("ref", frame.get("ref")); back.accept(says); return; }
        Object root = null;
        List<Object> entries = new ArrayList<>();
        for (PlayedOld old : devices) {
            if (!old.atServer || !old.number().equals(frame.get("id")) || entries.size() == 8) continue;
            root = old.root();
            entries.add(old.entry());
        }
        Map<String, Object> found = Json.map("t", "found", "ref", frame.get("ref"), "entries", entries);
        if (root != null) found.put("root", root);
        back.accept(found);
    }

    private void ask(Map<String, Object> frame, Consumer<Map<String, Object>> back) {
        PlayedOld to = null;
        for (PlayedOld old : devices) if (old.atServer && old.fp().equals(frame.get("to"))) to = old;
        String no = to == null ? "unavailable" : to.refuses;
        if (no != null) {
            Map<String, Object> error = Json.map("t", "error", "ref", frame.get("ref"), "code", no);
            if (to != null && to.wait > 0) error.put("wait", (double) to.wait);
            back.accept(error);
            return;
        }
        String id = "x" + ++ids;
        JoinTalk talk = new JoinTalk(new JoinTalk.Wire() {
            @Override public void say(String word) { if (open.containsKey(id)) back.accept(Json.map("t", "say", "id", id, "c", word)); }
            @Override public void end(String code) { if (open.remove(id) != null) back.accept(ended(Json.map("t", "end", "id", id), code)); }
        });
        open.put(id, new Exchange(talk, back));
        back.accept(Json.map("t", "asked", "ref", frame.get("ref"), "id", id));
        to.knock(talk, Boolean.TRUE.equals(frame.get("scanned")), frame.get("e"), frame.get("c"), false);
    }

    private static Map<String, Object> ended(Map<String, Object> end, String code) {
        if (code != null) end.put("code", code);
        return end;
    }

    /** The question of a new device in the own network: whoever has the number answers it. */
    void asked(byte[] message, Time time, Net.Hears asks) {
        for (PlayedOld old : devices) {
            String nonce = old.near ? NearAskWords.whoIn(message, old.number()) : null;
            if (nonce != null) time.post(() -> asks.message(NearAskWords.here(old.number(), nonce, PlayedOld.PORT), old.address, NearWords.PORT));
        }
    }

    /** A line of the own network to one path; null: nobody opens there. */
    Pipe line(String address, int port, String path, Time time) {
        for (PlayedOld old : devices) {
            if (!old.near || !old.address.equals(address) || port != PlayedOld.PORT || !NearAskWords.mayAsk(path, old.number())) continue;
            Time.End[] both = time.pipe();
            both[1].listen(new Door(old, both[1]));
            return both[0];
        }
        return null;
    }

    /** The end of a line at the device that was asked. */
    private static final class Door implements Pipe.Listener {
        private final PlayedOld old;
        private final Pipe pipe;
        private JoinTalk talk;

        Door(PlayedOld old, Pipe pipe) {
            this.old = old;
            this.pipe = pipe;
            List<Object> entries = new ArrayList<>();
            entries.add(old.entry());
            pipe.sendText(Json.write(Json.map("root", old.root(), "entries", entries)));
        }

        @Override public void message(byte[] data, boolean text) {
            Map<String, Object> frame = Json.object(new String(data, StandardCharsets.UTF_8));
            String t = Json.str(frame, "t");
            if ("ask".equals(t) && talk == null) {
                if (old.refuses != null) { pipe.sendText(Json.write(Json.map("t", "end", "code", old.refuses))); pipe.close(); return; }
                talk = new JoinTalk(new JoinTalk.Wire() {
                    @Override public void say(String word) { pipe.sendText(Json.write(Json.map("t", "say", "c", word))); }
                    @Override public void end(String code) { pipe.sendText(Json.write(ended(Json.map("t", "end"), code))); pipe.close(); }
                });
                old.knock(talk, Boolean.TRUE.equals(frame.get("scanned")), frame.get("e"), frame.get("c"), true);
            } else if ("say".equals(t) && talk != null) talk.came(Json.str(frame, "c"));
            else if ("end".equals(t) && talk != null) talk.ended(Json.str(frame, "code"));
        }

        @Override public void closed() { if (talk != null) talk.ended(null); }
    }
}
