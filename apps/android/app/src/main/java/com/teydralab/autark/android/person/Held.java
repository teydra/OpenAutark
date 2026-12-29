// One request of a new device while the desk holds it (My ID, joining), as the desktop's runtime/person/join/held.ts: from its first word
// until it is let in, refused or gone.
// Owns: what is known of it. Never: a rule (Desk).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.DigitProof;
import java.util.Map;

final class Held {
    enum Place { SERVER, NEAR, SCAN }

    static final Runnable NOTHING = () -> {};

    /** The same request comes by both ways; this tells that it is the same. */
    final String id;
    final DigitProof.Heard heard;
    /** Notes.Card.PC or PHONE, as it says itself. */
    final String kind;
    final long until;
    Place place;
    SealedTalk talk;
    /** Who sent it, on the own network; null: it came through the server. */
    String address;
    Object timer;
    /** What the same device's request without the server is called (Twins); null: it sent none. */
    String both;
    /** The person sees that one instead. */
    boolean hidden;
    /** Digits were typed against it. */
    boolean tried;
    /** Our proof went out to it: from here on it has had its try. */
    boolean answered;
    /** Its own proof was looked at, once. */
    boolean looked;
    /** It asked once whether a device was removed. */
    boolean asked;
    /** Null until its proof was right. */
    DigitProof.Proven proven;
    /** The word of its key, once it was proved; null: it did not come yet. */
    Map<String, Object> join;
    boolean over;
    /** The next step of the other side came, or it is gone. */
    Runnable moved = NOTHING;

    Held(String id, Place place, DigitProof.Heard heard, SealedTalk talk, String kind, long until, String address) {
        this.id = id;
        this.place = place;
        this.heard = heard;
        this.talk = talk;
        this.kind = kind;
        this.until = until;
        this.address = address;
    }
}
