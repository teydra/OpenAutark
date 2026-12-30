// Owns: words between two devices without a link (29.12.2026): cut into pieces, sent until the other side has them (after 4, 12 and
// 30 s, and again whenever it is heard), and put together here, each one told once however often it comes.
// Never: what a word means, or what outlives the app: who gave a word still has it.
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.Crypto;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

final class Words {
    static final long[] AGAIN_MS = {4_000, 8_000, 18_000};
    /** Words being put together at once, words remembered as told, and how long an unfinished one is kept. */
    private static final int JOINING = 8, TOLD = 200;
    private static final long KEPT_MS = 10 * 60_000, STORED_MS = 30_000, HEARD_MS = 30_000, GOT_MS = 2_000;

    interface Reader {
        /** A whole word. `stored` when it is kept: only then the other side stops sending it. Not run, it comes again. */
        void word(Map<String, Object> word, Runnable stored);
    }

    private static final class Out {
        final List<Map<String, Object>> pieces;
        final Runnable got;
        int step;
        long sentAt;
        /** The next time it goes out by itself; null: not before the other side is heard. */
        Due.Timer next;
        Out(List<Map<String, Object>> pieces, Runnable got) { this.pieces = pieces; this.got = got; }
    }

    private static final class In {
        final byte[][] parts;
        final long at;
        int have;
        In(int of, long at) { parts = new byte[of][]; this.at = at; }
    }

    private final Due due;
    private final Consumer<Map<String, Object>> send;
    private final Reader reader;
    private final Map<String, Out> out = new LinkedHashMap<>();
    private final Map<String, In> in = new LinkedHashMap<>();
    /** doc -> when its `got` went last, or 0 while it is being stored. */
    private final Map<String, Long> told = new LinkedHashMap<>();

    /** `send` takes a message's body (t and its own fields). */
    Words(Due due, Consumer<Map<String, Object>> send, Reader reader) {
        this.due = due;
        this.send = send;
        this.reader = reader;
    }

    static String doc() { return Strict.hex(Crypto.random(8)); }

    /** Says `word` until the other side has it, then runs `got` (may be null). The same `doc` once more changes nothing. */
    void say(String doc, Map<String, Object> word, Runnable got) {
        if (out.containsKey(doc)) return;
        Out one = new Out(Messages.cut(Messages.writeWord(word), doc), got);
        out.put(doc, one);
        send(one);
    }

    boolean saying(String doc) { return out.containsKey(doc); }

    void drop(String doc) {
        Out one = out.remove(doc);
        if (one != null) due.off(one.next);
    }

    /** The other side was heard, so it listens now. What went out a moment ago may have met a closed app: that goes once more when its time is over. */
    void heard() {
        long now = due.time.elapsed();
        for (Out one : new ArrayList<>(out.values())) {
            long left = one.sentAt + HEARD_MS - now;
            if (left <= 0) anew(one);
            else if (one.next == null) one.next = due.after(left, () -> anew(one));
        }
    }

    private void anew(Out one) {
        due.off(one.next);
        one.step = 0;
        send(one);
    }

    private void send(Out one) {
        one.sentAt = due.time.elapsed();
        for (Map<String, Object> piece : one.pieces) send.accept(piece);
        // A relay takes one a second, so a long word is on its way for as many seconds.
        one.next = one.step == AGAIN_MS.length ? null : due.after(AGAIN_MS[one.step++] + (one.pieces.size() - 1) * (long) Relays.EVERY_MS, () -> send(one));
    }

    void got(String doc) {
        Out one = out.get(doc);
        drop(doc);
        if (one != null && one.got != null) one.got.run();
    }

    void piece(Map<String, Object> say) {
        String doc = (String) say.get("doc");
        long now = due.time.elapsed();
        Long before = told.get(doc);
        if (before != null) {
            if (before != 0 && now - before >= GOT_MS) tell(doc);
            return;
        }
        int k = ((Long) say.get("k")).intValue(), of = ((Long) say.get("of")).intValue();
        in.values().removeIf(old -> now - old.at > KEPT_MS);
        In one = in.get(doc);
        if (one == null) {
            if (in.size() >= JOINING) first(in);
            in.put(doc, one = new In(of, now));
        }
        if (one.parts.length != of || one.parts[k] != null) return;
        one.parts[k] = Strict.b64url(say.get("b"), 1, Messages.PIECE);
        if (++one.have < of) return;
        in.remove(doc);
        ByteArrayOutputStream whole = new ByteArrayOutputStream();
        for (byte[] part : one.parts) whole.write(part, 0, part.length);
        Map<String, Object> word = Messages.readWord(whole.toByteArray());
        if (told.size() >= TOLD) first(told);
        if (word == null) { tell(doc); return; }
        told.put(doc, 0L);
        due.after(STORED_MS, () -> told.remove(doc, 0L));
        reader.word(word, () -> due.post(() -> tell(doc)));
    }

    private void tell(String doc) {
        told.put(doc, Math.max(1, due.time.elapsed()));
        send.accept(Strict.map("t", "got", "doc", doc));
    }

    private static void first(Map<String, ?> of) {
        Iterator<String> all = of.keySet().iterator();
        all.next();
        all.remove();
    }

    void close() {
        for (Out one : out.values()) due.off(one.next);
        out.clear();
        in.clear();
    }
}
