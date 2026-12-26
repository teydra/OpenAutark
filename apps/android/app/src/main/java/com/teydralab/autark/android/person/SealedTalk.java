// The sealed words of one exchange between a new device and one that is already in (My ID, joining; JoinTalk carries them), as the desktop's
// runtime/person/join/sealed.ts.
// - The first keys come from the box that the older device signed with its person key: only that device can read a word or write one. After
//   the digits were proved, both go on with the keys of that proof (`next`), which only the two have.
// - Words are opened and handled strictly one after the other: the counters of the cipher ask for it, and the change of keys.
// - A long word goes in parts. How long it may be altogether is said by the one who waits for it (`expect`); a longer one is dropped before
//   it is put together.
// Owns: sealing, order, parts. Never: what a word says, how many exchanges there are. On My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

final class SealedTalk {
    interface Ear {
        /** One that throws ends the talk as unreadable. */
        void word(Map<String, Object> word);
        /** `code` may be null. */
        void end(String code);
    }

    /** The longest sealed text that is opened. */
    static final int MOST = 22_000;

    private final JoinTalk talk;
    private JoinSeal.Cipher cipher;
    private final ArrayDeque<Runnable> coming = new ArrayDeque<>();
    private boolean at;
    private final StringBuilder parts = new StringBuilder();
    private boolean inParts;
    private int most = JoinWords.PART;
    private boolean deaf;
    private Ear ear;
    /** The other side ended it, and with which code: whoever listens after that hears it too. */
    private boolean gone;
    private String why;

    SealedTalk(JoinTalk talk, JoinSeal.Cipher cipher) { this.talk = talk; this.cipher = cipher; }

    boolean over() { return talk.over(); }

    /** From the next word on, in both directions. Called while a word is handled, so nothing that came later is opened before. */
    void next(JoinSeal.Cipher other) { cipher = other; }

    /** How long the word may be that this side waits for now. */
    void expect(int characters) { most = characters; }

    void say(Map<String, Object> word) {
        try { for (Map<String, Object> part : partsOf(word)) talk.say(sealed(cipher, part)); }
        catch (RuntimeException failed) { talk.end(JoinWords.UNREADABLE); }
    }

    /** Ends it after everything said so far. This side hears nothing any more from now on. */
    void end(String code) {
        deaf = true;
        coming.clear();
        talk.end(code);
    }

    /** From the next word on this one listens, in place of whoever did before. */
    void hear(Ear listener) {
        boolean first = ear == null;
        ear = listener;
        if (gone) { listener.end(why); return; }
        if (!first) return;
        talk.hear(new JoinTalk.Ear() {
            @Override public void word(String sealed) { inTurn(() -> opened(sealed)); }
            @Override public void end(String code) { inTurn(() -> ended(code)); }
        });
    }

    // ------------------------------------------------------------------ what comes

    private void inTurn(Runnable work) {
        coming.add(work);
        if (at) return;
        at = true;
        try {
            while (!coming.isEmpty()) {
                Runnable one = coming.remove();
                if (deaf) continue;
                try { one.run(); } catch (RuntimeException failed) { broken(); }
            }
        } finally { at = false; }
    }

    private void ended(String code) {
        deaf = true;
        gone = true;
        why = code;
        ear.end(code);
    }

    private void opened(String sealed) {
        Map<String, Object> word = open(cipher, sealed);
        if (word != null && (inParts || word.get("part") instanceof String)) {
            word = whole(word);
            if (word == null && inParts) return; // more of it comes
        }
        if (word == null) broken();
        else ear.word(word);
    }

    /** What does not open: the counters no longer match, so nothing after it could be read either. */
    private void broken() {
        if (deaf) return;
        end(JoinWords.UNREADABLE);
        ended(JoinWords.UNREADABLE);
    }

    /** The word once its last part is here; null: more of it comes (`inParts` then), or it is too long or none. */
    private Map<String, Object> whole(Map<String, Object> word) {
        inParts = false;
        Object part = word.get("part");
        if (!(part instanceof String) || parts.length() + ((String) part).length() > most) return null;
        parts.append((String) part);
        if (!Boolean.TRUE.equals(word.get("last"))) { inParts = true; return null; }
        String text = parts.toString();
        parts.setLength(0);
        return read(text);
    }

    // ------------------------------------------------------------------ the form of a word

    private static List<Map<String, Object>> partsOf(Map<String, Object> word) {
        List<Map<String, Object>> all = new ArrayList<>();
        String text = Json.write(word);
        if (text.length() <= JoinWords.PART) { all.add(word); return all; }
        for (int from = 0; from < text.length(); ) {
            int to = Math.min(text.length(), from + JoinWords.PART);
            if (to < text.length() && Character.isHighSurrogate(text.charAt(to - 1))) to--; // one character of two halves stays in one part
            Map<String, Object> part = Json.map("part", text.substring(from, to));
            if (to == text.length()) part.put("last", true);
            all.add(part);
            from = to;
        }
        return all;
    }

    static String sealed(JoinSeal.Cipher cipher, Map<String, Object> word) { return Crypto.b64url(cipher.seal(Crypto.utf8(Json.write(word)))); }

    /** Null: it does not open, or is no word. */
    static Map<String, Object> open(JoinSeal.Cipher cipher, String sealed) {
        if (sealed.length() > MOST) return null;
        byte[] frame;
        try { frame = Crypto.fromB64url(sealed); } catch (IllegalArgumentException notBase64) { return null; }
        byte[] plain = cipher.open(frame);
        return plain == null ? null : read(new String(plain, StandardCharsets.UTF_8));
    }

    private static Map<String, Object> read(String text) {
        try { return Json.object(text); } catch (RuntimeException none) { return null; }
    }
}
