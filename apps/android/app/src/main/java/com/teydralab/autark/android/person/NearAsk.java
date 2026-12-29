// A new device looks for the devices of a number in its own network (My ID, joining), like the new device's half of the desktop's runtime/
// person/join/near-ask.ts: it asks everybody who has the number, opens a line to each that answers, and hears there who it is. The places a
// scanned code names are tried at once. On such a line the same sealed words run as over the meeting server.
// Owns: one look around – its question, its lines, their times. It has sockets of its own only that long, because a phone that is in no My ID
// has none. Never: which device is asked and when digits show (JoinSearch, JoinRequest), what a word means. On My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.Supplier;

final class NearAsk implements JoinFinds.Around {
    /** So long a line that is open and says who it is waits for a request. */
    static final long FIRST_MS = 10_000;
    /** So long it may take until a line is open and has said who it is. */
    static final long DIAL_MS = 4_000;
    /** So long answers count, and when the question is said a second time. */
    static final long LISTEN_MS = 3_000;
    static final long AGAIN_MS = 1_000;
    /** Places tried in one look. */
    static final int MOST = 8;
    /** The longest message of such a line. */
    static final int MAX_WORD = 32 * 1024;
    private static final int MAX_CODE = 20;

    private final String number;
    private final List<String> at;
    private final Supplier<Net> nets;
    private final Timers timers;
    private final Chance chance;
    private final Set<Look> looks = new HashSet<>();
    private final Set<Line> pending = new HashSet<>();
    private boolean stopped;

    /** `at`: the places a scanned code names, "address:port". */
    NearAsk(String number, List<String> at, Supplier<Net> nets, Timers timers, Chance chance) {
        this.number = number;
        this.at = at == null ? Collections.emptyList() : at;
        this.nets = nets;
        this.timers = timers;
        this.chance = chance;
    }

    @Override public void look(JoinFinds.Each each, Runnable done) { look(each, null, done); }
    @Override public void places(Consumer<String> place, Runnable done) { look(null, place, done); }

    private void look(JoinFinds.Each each, Consumer<String> place, Runnable done) {
        if (stopped) return;
        Net net = nets.get();
        if (net == null) { done.run(); return; }
        Look look = new Look(net, each, place, done);
        looks.add(look);
        look.begin();
    }

    @Override public void stop() {
        stopped = true;
        for (Look look : new HashSet<>(looks)) look.stop();
        for (Line line : new HashSet<>(pending)) line.release();
    }

    private final class Look implements Net.Hears {
        private final JoinFinds.Each each;
        /** Not null: it opens no line and only says where they are. */
        private final Consumer<String> place;
        private final Runnable done;
        private final Net net;
        private final String nonce = NearWords.newNonce(chance);
        private final Set<String> tried = new HashSet<>();
        private int open;
        private boolean listening = true;
        private Object end, again;

        Look(Net net, JoinFinds.Each each, Consumer<String> place, Runnable done) { this.net = net; this.each = each; this.place = place; this.done = done; }

        void begin() {
            end = timers.set(this::stop, LISTEN_MS);
            again = timers.set(this::ask, AGAIN_MS);
            net.search(this);
            if (place == null) for (String place : at) {
                int colon = place.lastIndexOf(':');
                if (colon > 0) to(place.substring(0, colon), portOf(place.substring(colon + 1)));
            }
        }

        private void stop() {
            if (!listening) return;
            listening = false;
            looks.remove(this);
            timers.clear(end);
            timers.clear(again);
            net.stop();
            settled();
        }

        private void ask() { if (listening) net.ask(NearAskWords.who(number, nonce)); }

        @Override public void listens(int port) { ask(); }
        @Override public void message(byte[] data, String address, int port) {
            if (!listening || !Net.here(address, port)) return;
            int there = NearAskWords.hereIn(data, number, nonce);
            if (there > 0) to(address, there);
        }
        @Override public void incoming(Pipe pipe, String address, Consumer<Boolean> proven) { pipe.close(); }

        private void to(String address, int port) {
            if (!listening || !Net.here(address, port) || tried.size() >= MOST || !tried.add(address + ":" + port)) return;
            if (place != null) { place.accept(address + ":" + port); return; }
            open++;
            Line line = new Line(each, () -> { open--; settled(); });
            pending.add(line);
            net.dial(address, port, NearAskWords.path(number, NearWords.newNonce(chance)), MAX_WORD, line::opened);
        }

        private void settled() { if (!stopped && !listening && open == 0) done.run(); }
    }

    private static int portOf(String text) { return text.matches("\\d{1,5}") ? Integer.parseInt(text) : 0; }

    /** One line to a device that says it has the number. Its first word says who it is, checked as the server's answer is. */
    private final class Line implements Pipe.Listener, JoinTalk.Wire {
        private final JoinFinds.Each each;
        private final Runnable settled;
        private final JoinTalk talk = new JoinTalk(this);
        private Object timer = timers.set(this::nobody, DIAL_MS);
        private Pipe pipe;
        private boolean said;
        private boolean known;
        private boolean asked;
        private boolean over;

        Line(JoinFinds.Each each, Runnable settled) { this.each = each; this.settled = settled; }

        void opened(Pipe there) {
            if (there == null) { nobody(); return; }
            if (over) { there.close(); return; }
            pipe = there;
            there.listen(this);
        }

        /** Nobody of this number, or not in time. */
        private void nobody() {
            if (over || known) return;
            release();
            settled.run();
        }

        /** Only lines that have not passed to a talk are still ours. */
        private void release() {
            if (!pending.remove(this)) return;
            over = true;
            timers.clear(timer);
            close();
        }

        private void close() { if (pipe != null) pipe.close(); }

        @Override public void message(byte[] data, boolean text) {
            Map<String, Object> word = null;
            if (data.length <= MAX_WORD) try { word = Json.object(new String(data, StandardCharsets.UTF_8)); } catch (RuntimeException unreadable) { /* null ends it */ }
            String type = word == null ? null : Json.str(word, "t");
            String c = word == null ? null : Json.str(word, "c");
            if ("say".equals(type) && c != null) { talk.came(c); return; }
            if (word != null && !"end".equals(type) && !said) { said = true; who(word); return; }
            String code = word == null || !"end".equals(type) ? JoinWords.UNAVAILABLE : Json.str(word, "code");
            talk.ended(code != null && code.length() > MAX_CODE ? code.substring(0, MAX_CODE) : code);
            close();
        }

        @Override public void closed() {
            talk.ended(null);
            if (known) release(); else nobody();
        }

        private void who(Map<String, Object> word) {
            Found found = over ? null : Found.in(word, number, Signatures::fits);
            if (found == null || found.devices.size() != 1) { nobody(); return; }
            known = true;
            timers.clear(timer);
            timer = timers.set(this::release, FIRST_MS);
            each.found(found, JoinRequest.By.NEAR, (fp, first, then) -> ask(found.devices.get(0).fp.equals(fp), first, then));
            settled.run();
        }

        private void ask(boolean here, JoinRequest.First first, JoinRequest.Reply then) {
            if (over || asked || talk.over() || !here) { then.no(null, 0); return; }
            asked = true;
            pending.remove(this);
            timers.clear(timer);
            Map<String, Object> frame = Json.map("t", "ask", "e", first.e, "c", first.c);
            if (first.scanned) frame.put("scanned", true);
            pipe.sendText(Json.write(frame));
            then.talk(talk);
        }

        @Override public void say(String word) { pipe.sendText(Json.write(Json.map("t", "say", "c", word))); }
        @Override public void end(String code) {
            Map<String, Object> frame = Json.map("t", "end");
            if (code != null) frame.put("code", code);
            if (pipe != null) pipe.sendText(Json.write(frame));
            close();
        }
    }
}
