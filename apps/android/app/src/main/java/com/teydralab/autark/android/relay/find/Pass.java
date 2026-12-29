// Owns: one login to a company PC that passes sealed packets on (29.12.2026): where it is, the two words and until when, as they
// travel in the `pass` of a hello or an offer. For two devices whose networks block each other.
// Never: the room behind it (the PC's relay-desk.ts), or a log line.
package com.teydralab.autark.android.relay.find;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

public final class Pass {
    /** turn:ip:port?transport=udp or tcp. */
    public final List<String> urls;
    public final String user, word;
    /** Seconds since 1970. */
    private final long until;

    private Pass(List<String> urls, String user, String word, long until) {
        this.urls = urls;
        this.user = user;
        this.word = word;
        this.until = until;
    }

    /** From a message or a PC's answer; null when it is none or no good. */
    public static Pass of(Object value) {
        Map<String, Object> from = Strict.object(value);
        if (from == null) return null;
        Object until = from.get("until");
        if (until instanceof Double && (Double) until == Math.rint((Double) until)) until = ((Double) until).longValue(); // relay/Json reads every number so
        Map<String, Object> pass = Strict.map("urls", from.get("urls"), "user", from.get("user"), "word", from.get("word"), "until", until);
        if (!Messages.isPass(pass)) return null;
        List<String> urls = new ArrayList<>();
        for (Object url : Strict.list(pass.get("urls"))) urls.add((String) url);
        return new Pass(Collections.unmodifiableList(urls), (String) pass.get("user"), (String) pass.get("word"), (Long) until);
    }

    Map<String, Object> map() { return Strict.map("urls", new ArrayList<Object>(urls), "user", user, "word", word, "until", until); }
}
