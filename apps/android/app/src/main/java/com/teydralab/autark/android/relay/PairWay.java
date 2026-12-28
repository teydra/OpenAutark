// Owns: one pairing's direct exchanges after introduction – the connection of this request's key (a new one when it ended meanwhile:
// choosing an account and typing the four digits take their time), the devices found under the code, and every sealed step to
// the one that was asked. A step that got no answer makes the next one start afresh: a new connection, since a phone that
// changed its network may still hold a dead one, and that same device looked up again, since an Autark that restarted has a
// new box key. A person's cancel ends all of it; only the word that the request ends still goes out (Pairing.end).
// Never: asks another device than the one it was made for, asks a server that wants fewer requests for more (RelayLink.Busy),
// or decides how long to go on – that is RemotePair's.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.Collections;
import java.util.List;
import java.util.Map;

final class PairWay {
    private final String relay;
    private final byte[] seed;
    private final PhoneConnection.Pairing pairing;
    private final PairPace pace;
    private volatile RelayLink.Busy limited;
    private RelayLink listedOn;
    private long listedAt;

    /** Connects at once: `seed` is this request's own key, which the connection of an earlier one does not speak for. */
    PairWay(String relay, byte[] seed, PhoneConnection.Pairing pairing) throws IOException {
        this.relay = relay;
        this.seed = seed;
        this.pairing = pairing;
        this.pace = new PairPace(pairing, Thread::sleep);
        connect();
    }

    List<RelayLink.Found> find(PairTarget target) throws IOException {
        listedOn = forFind(false);
        listedAt = pairing.clock.getAsLong();
        return lookup(listedOn, target, null, false);
    }

    private RelayLink forFind(boolean cancel) throws IOException {
        if (limited != null) throw limited;
        pace.before(cancel);
        return cancel && pairing.cancelled ? pairing.link : up();
    }

    private List<RelayLink.Found> lookup(RelayLink link, PairTarget target, String fingerprint, boolean cancel) throws IOException {
        if (!cancel && pairing.cancelled) throw new IOException("Cancelled.");
        try { return link.find(target, fingerprint); }
        catch (RelayLink.Busy busy) { limited = busy; throw busy; }
        finally { pace.spent(); }
    }

    /** The way to `found`, a device of these nine digits. */
    RemotePair.Transport to(RelayLink.Found found, String digits) {
        RelayLink.Found[] device = { found };
        boolean[] spent = { false };
        boolean[] lost = { false }; // both the pairing's own thread's: the thread of a cancel only sends its last word
        return (body, timeoutMs) -> {
            Map<String, Object> message = Json.map("op", "pair", "body", body);
            if ("remoteCancel".equals(body.get("kind"))) {
                RelayLink link = forFind(true);
                return link.request(again(link, found, digits, true), message, timeoutMs);
            }
            if (pairing.cancelled) throw new IOException("Cancelled.");
            if (lost[0]) {
                pairing.link.close();
                lost[0] = false;
            }
            try {
                if (limited != null) throw limited;
                RelayLink link = listedOn;
                if (spent[0] || link != pairing.link || !link.isUp() || pairing.clock.getAsLong() - listedAt >= 50_000) {
                    link = forFind(false);
                    device[0] = again(link, device[0], digits, false);
                }
                if (pairing.cancelled) throw new IOException("Cancelled.");
                spent[0] = true;
                return link.request(device[0], message, timeoutMs);
            }
            catch (RelayLink.Busy busy) { throw busy; }
            catch (IOException failed) { lost[0] = true; throw failed; }
        };
    }

    /** The same device as it waits there now. Its company's key goes along, so no other company with these digits is in the way;
     *  each request needs its own single-use grant. */
    private RelayLink.Found again(RelayLink link, RelayLink.Found device, String digits, boolean cancel) throws IOException {
        for (RelayLink.Found now : lookup(link, PairTarget.of(device.cert.company + "#" + digits), device.fingerprint, cancel)) if (now.fingerprint.equals(device.fingerprint)) return now;
        throw new IOException("That device is no longer available.");
    }

    private RelayLink up() throws IOException {
        RelayLink link = pairing.link;
        if (link.isUp()) return link;
        link.close();
        return connect();
    }

    private RelayLink connect() throws IOException {
        RelayLink link = new RelayLink(seed, Collections.emptyMap(), new RelayLink.Events() {
            @Override public void presence(boolean online) {}
            @Override public void down(String reason) {}
        });
        pairing.link = link;
        if (pairing.cancelled) throw new IOException("Cancelled.");
        link.connect(relay);
        return link;
    }
}
