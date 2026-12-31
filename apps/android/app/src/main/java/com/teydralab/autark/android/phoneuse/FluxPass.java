// Owns: the access with which this phone opens a live line at Deepgram (voice.liveLogin, asked with the device key's proof): a pass of a few
// minutes the PC trades the person's key for, or the key itself where Deepgram gives it no passes. One per company, in this process's memory only.
// Any refusal rests that way for REST_MS and the ChatGPT plan's line goes on: no key there, another ear chosen, an older PC, no link.
// Never: stores, logs or shows a pass, or dials anything but wss.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.LinkedHashMap;
import java.util.Map;

final class FluxPass {
    static final long REST_MS = 60_000;
    /** The PC trades its key at Deepgram meanwhile (at most 2.5 s there). */
    static final long ASK_MS = 3000;
    /** A pass opens a line until it expires; an open line lives on. */
    private static final long SPARE_MS = 30_000;

    // ---- under FluxPass.class, by place ----
    private static final Map<String, FluxPass> held = new LinkedHashMap<>();
    private static final Map<String, Long> resting = new LinkedHashMap<>();
    /** Counts every forget: a pass asked for before one is not used after it. */
    private static int forgets;

    final String url, token;
    /** How Deepgram wants the token: "Bearer" for a pass, "Token" for a key. */
    final String scheme;
    private final String asked;
    private final long expires;

    private FluxPass(String url, String token, String scheme, String asked, long expires) { this.url = url; this.token = token; this.scheme = scheme; this.asked = asked; this.expires = expires; }

    /** The pass for `language` (a tag or null): the one at hand, or a new one from the PC; null when there is none now. */
    static FluxPass of(PlanHearing.Pc pc, String place, String language, long now) throws InterruptedException {
        int before;
        synchronized (FluxPass.class) {
            Long until = resting.get(place);
            if (until != null && now < until) return null;
            FluxPass known = held.get(place);
            if (known != null && known.expires - now > SPARE_MS && (language == null ? known.asked == null : language.equals(known.asked))) return known;
            before = forgets;
        }
        FluxPass given = null;
        try {
            Map<String, Object> answer = pc.live(language);
            String url = Json.str(answer, "url"), token = Json.str(answer, "token");
            long expires = Json.num(answer, "expiresAt", -1);
            if (url != null && url.startsWith("wss://") && token != null && token.matches("[\\x21-\\x7e]+") && expires - now > SPARE_MS) given = new FluxPass(url, token, "Token".equals(Json.str(answer, "scheme")) ? "Token" : "Bearer", language, expires);
        } catch (PlanHearing.Missed none) { /* it rests below */ }
        synchronized (FluxPass.class) {
            if (before != forgets) return null;
            if (given == null) resting.put(place, now + REST_MS); else held.put(place, given);
            return given;
        }
    }

    /** The header line that opens the line. */
    String header() { return "Authorization: " + scheme + " " + token + "\r\n"; }

    /** Deepgram did not hear with it: the plan's line takes over for a while. */
    static void rest(String place, long now) {
        synchronized (FluxPass.class) {
            held.remove(place);
            resting.put(place, now + REST_MS);
        }
    }

    /** The phone left the company at `place`, or was removed there; null: everywhere. */
    static void forget(String place) {
        synchronized (FluxPass.class) {
            forgets++;
            if (place == null) { held.clear(); resting.clear(); } else { held.remove(place); resting.remove(place); }
        }
    }
}
