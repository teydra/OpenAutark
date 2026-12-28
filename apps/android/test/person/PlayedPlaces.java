// Discovery and the ends of direct channels at the devices the test plays.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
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
    PlayedOld device(String name, Phone phone) {
        PlayedOld old = new PlayedOld(name, phone, "192.168.1." + (100 + devices.size()));
        devices.add(old);
        return old;
    }

    void find(Map<String, Object> frame, Consumer<Map<String, Object>> back) {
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

    void direct(PlayedOld old, Pipe pipe) { pipe.listen(new Door(old, pipe, false)); }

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
            both[1].listen(new Door(old, both[1], true));
            return both[0];
        }
        return null;
    }

    /** The end of a line at the device that was asked. */
    private static final class Door implements Pipe.Listener {
        private final PlayedOld old;
        private final Pipe pipe;
        private JoinTalk talk;

        private final boolean near;

        Door(PlayedOld old, Pipe pipe, boolean near) {
            this.near = near;
            this.old = old;
            this.pipe = pipe;
            if (!near) return;
            List<Object> entries = new ArrayList<>();
            entries.add(old.entry());
            pipe.sendText(Json.write(Json.map("root", old.root(), "entries", entries)));
        }

        @Override public void message(byte[] data, boolean text) {
            Map<String, Object> frame = Json.object(new String(data, StandardCharsets.UTF_8));
            String t = Json.str(frame, "t");
            if ("ask".equals(t) && talk == null) {
                if (old.refuses != null) { pipe.sendText(Json.write(Json.map("t", "end", "code", old.refuses))); pipe.close(); return; }
                if (!near) pipe.sendText(Json.write(Json.map("t", "asked")));
                talk = new JoinTalk(new JoinTalk.Wire() {
                    @Override public void say(String word) { pipe.sendText(Json.write(Json.map("t", "say", "c", word))); }
                    @Override public void end(String code) { pipe.sendText(Json.write(ended(Json.map("t", "end"), code))); pipe.close(); }
                });
                old.knock(talk, Boolean.TRUE.equals(frame.get("scanned")), frame.get("e"), frame.get("c"), near);
            } else if ("say".equals(t) && talk != null) talk.came(Json.str(frame, "c"));
            else if ("end".equals(t) && talk != null) talk.ended(Json.str(frame, "code"));
        }

        @Override public void closed() { if (talk != null) talk.ended(null); }
    }
}
