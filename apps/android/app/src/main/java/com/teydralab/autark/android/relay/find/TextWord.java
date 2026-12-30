// Owns: the word `text` for who keeps texts outside this package (29.12.2026, relay/Texts): its bytes as they are said, which are also
// what stands on the disk, so that a number in it reads the same after a restart.
// Never: what `msg` means.
package com.teydralab.autark.android.relay.find;

import java.util.Map;

public final class TextWord {
    private TextWord() {}

    /** Null: too long for the relays, or no JSON. */
    public static byte[] write(Map<String, Object> msg) {
        try { return Messages.writeWord(Strict.map("w", "text", "msg", msg)); } catch (IllegalArgumentException | ClassCastException no) { return null; }
    }

    /** The word in these bytes, or null. */
    public static Map<String, Object> read(byte[] bytes) {
        Map<String, Object> word = Messages.readWord(bytes);
        return word != null && "text".equals(word.get("w")) ? word : null;
    }

    public static Map<String, Object> msg(Map<String, Object> word) { return Strict.object(word.get("msg")); }
}
