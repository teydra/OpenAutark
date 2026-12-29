// My ID after introduction. One direct ordered channel per exchange. A hello goes to
// the pinned handshake; an ask keeps the existing sealed joining protocol. No message
// or conversation ID goes back to the meeting service. All events on My ID's thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Pipe;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

final class ServerTalks {
    static final class Knock {
        final JoinTalk talk;
        final boolean scanned;
        final String e;
        final String c;
        Knock(JoinTalk talk, boolean scanned, String e, String c) { this.talk = talk; this.scanned = scanned; this.e = e; this.c = c; }
    }

    interface Ear {
        void ask(Knock knock);
        void full();
    }

    private final Set<String> used = new java.util.LinkedHashSet<>();
    private final Set<Line> lines = new HashSet<>();
    private final Ear ear;
    private final Timers timers;

    ServerTalks(Timers timers, Ear ear) { this.timers = timers; this.ear = ear; }

    void dropped() { for (Line line : new ArrayList<>(lines)) line.stop(JoinWords.UNAVAILABLE); }

    void incoming(Pipe pipe, String fp, String src, byte[][] box, Consumer<Pipe> linked) {
        int source = 0, peer = 0;
        for (Line other : lines) {
            if (other.src != null && other.src.equals(src)) source++;
            if (other.fp != null && other.fp.equals(fp)) peer++;
        }
        if (ear == null || src == null || !src.matches("[0-9a-f]{16}") || source >= 4 || peer >= 2 || lines.size() >= 32) {
            pipe.close();
            return;
        }
        new Line(pipe, fp, src, box, linked, null);
    }

    private static boolean word(String c) { return c != null && c.length() <= 15000 && c.matches("[A-Za-z0-9_-]+"); }

    static String refusal(String code) {
        return JoinWords.SAME_ADDRESS.equals(code) || JoinWords.FULL.equals(code) || JoinWords.BLOCKED.equals(code)
                || JoinWords.RATE_LIMITED.equals(code) ? code : JoinWords.UNAVAILABLE;
    }

    void ask(Pipe pipe, JoinRequest.First first, JoinRequest.Reply then) {
        if (pipe == null || lines.size() >= 32) {
            if (pipe != null) pipe.close();
            then.no(JoinWords.UNAVAILABLE, 0);
            return;
        }
        Line line = new Line(pipe, null, null, null, null, then);
        Map<String,Object> ask = Json.map("t","ask","e",first.e,"c",first.c);
        if (first.scanned) ask.put("scanned", true);
        line.send(ask);
    }

    private final class Line implements Pipe.Listener, JoinTalk.Wire {
        final Pipe pipe;
        final String fp, src;
        final byte[][] box;
        boolean typed;
        final Consumer<Pipe> linked;
        final JoinTalk talk = new JoinTalk(this);
        JoinRequest.Reply then;
        Object expiry;
        boolean began;
        int received, sent;

        Line(Pipe pipe, String fp, String src, byte[][] box, Consumer<Pipe> linked, JoinRequest.Reply then) {
            this.pipe = pipe;
            this.fp = fp;
            this.src = src;
            this.box = box;
            this.linked = linked;
            this.then = then;
            lines.add(this);
            limit(10_000);
            pipe.listen(this);
        }

        void limit(long ms) {
            if (expiry != null) timers.clear(expiry);
            expiry = timers.set(() -> stop(JoinWords.UNAVAILABLE), ms);
        }

        void stop(String code) {
            if (!lines.remove(this)) return;
            timers.clear(expiry);
            pipe.close();
            if (then != null) then.no(refusal(code), 0);
            talk.ended(code);
        }

        @Override public void closed() { stop(JoinWords.UNAVAILABLE); }
        @Override public void message(byte[] data, boolean text) {
            if (!lines.contains(this)) return;
            if (!text || data.length > 16384) { closed(); return; }
            Map<String,Object> frame;
            try { frame = Json.object(new String(data, StandardCharsets.UTF_8)); }
            catch (RuntimeException bad) { closed(); return; }
            String type = Json.str(frame,"t");
            String c = Json.str(frame,"c");
            if (!began) {
                began = true;
                limit(JoinWords.OPEN_MS);
                if (then != null && "asked".equals(type) && frame.size() == 1) {
                    JoinRequest.Reply answered = then;
                    then = null;
                    answered.talk(talk);
                    return;
                }
                if (linked != null && "hello".equals(type) && data.length <= Pipe.UNPROVED
                        && Keys.isKey(frame.get("pub")) && fp.equals(Whom.fingerprintOf(Json.str(frame,"pub")))) {
                    lines.remove(this);
                    timers.clear(expiry);
                    linked.accept(new Hello(pipe, data));
                    return;
                }
                String e = Json.str(frame,"e");
                boolean scanned = Boolean.TRUE.equals(frame.get("scanned"));
                if (linked != null && "ask".equals(type) && e != null && e.matches("[A-Za-z0-9_-]{43}") && word(c)
                        && frame.size() == (scanned ? 4 : 3)) {
                    admit(e, c, scanned);
                    return;
                }
            } else if ("say".equals(type) && frame.size() == 2 && word(c) && ++received <= (linked != null && sent == 0 ? 4 : 64)) {
                talk.came(c);
                return;
            }
            String code = Json.str(frame,"code");
            stop("end".equals(type) && frame.size() == (code == null ? 1 : 2) && (code == null || code.matches("[a-z_]{1,20}")) ? code : JoinWords.UNAVAILABLE);
        }

        // Open only for admission. Desk independently verifies the signature or scan proof
        // and owns the real cipher. No reply is ever sealed with this throwaway instance.
        void admit(String e, String c, boolean scanned) {
            if (used.contains(e)) { closed(); return; }
            try {
                JoinSeal.Cipher read = JoinSeal.answer(box, e);
                Map<String,Object> first = read == null ? null : SealedTalk.open(read, c);
                Object raw = first == null ? null : first.get(first.containsKey("again") ? "again" : "ask");
                if (!(raw instanceof Map)) { closed(); return; }
                Map<?,?> proof = (Map<?,?>) raw;
                Object key = proof.get("key");
                if (!Keys.isKey(key) || !fp.equals(Whom.fingerprintOf((String) key)) || proof.containsKey("mark") != scanned) {
                    closed();
                    return;
                }
            } catch (RuntimeException bad) { closed(); return; }
            if (used.size() >= 4096) used.remove(used.iterator().next());
            used.add(e);
            if (!scanned) {
                int held = 0;
                boolean same = false;
                for (Line other : lines) if (other.typed) {
                    held++;
                    if (src.equals(other.src)) same = true;
                }
                if (held >= 2) { ear.full(); end(JoinWords.FULL); return; }
                if (same) { end(JoinWords.SAME_ADDRESS); return; }
                typed = true;
            }
            send(Json.map("t","asked"));
            ear.ask(new Knock(talk, scanned, e, c));
        }

        void send(Map<String,Object> frame) { if (lines.contains(this)) pipe.sendText(Json.write(frame)); }
        @Override public void say(String c) {
            if (++sent > (linked == null && received == 0 ? 4 : 64) || !word(c)) { stop(JoinWords.LIMIT); return; }
            send(Json.map("t","say","c",c));
        }
        @Override public void end(String code) {
            Map<String,Object> frame = Json.map("t","end");
            if (code != null) frame.put("code",code);
            send(frame);
            stop(code);
        }
    }

    /** Replay the first word on listen, before the next Apart callback can run. */
    private static final class Hello implements Pipe {
        private final Pipe pipe;
        private byte[] first;
        Hello(Pipe pipe, byte[] first) { this.pipe = pipe; this.first = first; }
        @Override public void listen(Listener listener) {
            pipe.listen(listener);
            byte[] data = first;
            first = null;
            if (data != null && !pipe.isClosed()) listener.message(data, true);
        }
        @Override public void sendText(String text) { pipe.sendText(text); }
        @Override public void sendBinary(byte[] data) { pipe.sendBinary(data); }
        @Override public boolean isClosed() { return pipe.isClosed(); }
        @Override public boolean full() { return pipe.full(); }
        @Override public boolean direct() { return true; }
        @Override public void close() { pipe.close(); }
    }
}
