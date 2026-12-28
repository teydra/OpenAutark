// Owns: the companies the person has on other devices, as a pinned PC offers them, and the one tap that adds one (CEO
// 23.12.2026; the PC's half: runtime/remote/company-offers.ts). {t:'companies', offers:{mark?}} goes to each pinned PC once
// when its channel opens, and again when the app comes to the front and each time the page looks at the list (no PC says by
// itself that a company began since: 28.12.2026), one PC at a time; a PC without this answer stays silent:
// after WAIT_MS the next one is asked. The answer is taken off the asked channel only (never the page's) and adds nothing.
// A tap makes a fresh key and sends {t:'added'}'s question {t:'add', company, device:{name, pub}, mark?, sig} to a PC that
// offers the company, signed by this link's key; a grant counts only for that company and that key. One tap runs at a time.
// Without an answer in TAP_MS the tap fails for the person, but its key stays: a grant that comes later still adds the
// company, and the next tap on it asks with the same key again, so no PC keeps an entry nobody uses.
// Never: adds by itself, stores (the listener does), or hands out a seed before its grant.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.ConnectionAddress;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class Offers {
    static final long WAIT_MS = 20_000;
    /** A bit over what the PCs need at most, where a busy one starts the company first (follow-lock.ts, 5 min): no error while an answer can still come. */
    public static final long TAP_MS = 7 * 60_000;
    private static final int MAX = 100, NAME_MAX = 80, ICON_MAX = 48_000;

    /** One company: `on` the device that has it (off: that one is offline), ask: a device of the company accepts first, with the Company ID `code`. */
    public static final class Offer {
        public final String key, name, icon, on;
        public final boolean off, ask;
        public Offer(String key, String name, String icon, String on, boolean off, boolean ask) {
            this.key = key; this.name = name; this.icon = icon; this.on = on; this.off = off; this.ask = ask;
        }
    }

    /** Hears on the connection's or a channel's thread; `key` is the company's. A tap ends in exactly one of the last four. */
    public interface Listener {
        /** The offers changed or were heard again (offers()). */
        void offered();
        void added(String key, PhoneConnection.Paired paired);
        /** An ordinary pairing request to the Company ID `code`, and an Accept there. */
        void ask(String key, String code);
        /** The device `on` that has it is offline. */
        void off(String key, String on);
        void failed(String key);
    }

    private static final class Tap {
        final byte[] seed = Crypto.newSeed();
        final String pub = Crypto.b64url(Crypto.ed25519Public(seed));
        PeerChannel channel;
        long at;
        /** The person waits for it; false once it failed for them and only its key is kept. */
        boolean runs;
    }

    private final byte[] linkSeed;
    private final String myName, mark;
    private final Listener listener;
    /** Open channels not asked since they opened or the app came to the front. */
    private final Set<PeerChannel> due = new LinkedHashSet<>();
    private final Map<PeerChannel, List<Offer>> heard = new LinkedHashMap<>();
    /** By company; at most one of them runs. */
    private final Map<String, Tap> taps = new HashMap<>();
    private PeerChannel asked;
    private long askedAt;

    /** `linkSeed`: this link's device key; `myName`: the phone as the company will list it; `mark`: AboutPhone.mark, or null. */
    Offers(byte[] linkSeed, String myName, String mark, Listener listener) { this.linkSeed = linkSeed; this.myName = myName; this.mark = mark; this.listener = listener; }

    /** These channels are asked (again), one after the other. */
    synchronized void due(List<PeerChannel> channels) { due.removeIf(PeerChannel::isClosed); due.addAll(channels); }

    /** What the PCs connected now offer, each company once: one that can come now before one whose device is offline. */
    public synchronized List<Offer> list() {
        Map<String, Offer> out = new LinkedHashMap<>();
        heard.keySet().removeIf(PeerChannel::isClosed);
        for (List<Offer> offers : heard.values()) for (Offer offer : offers) {
            Offer known = out.get(offer.key);
            if (known == null || known.off && !offer.off) out.put(offer.key, offer);
        }
        return new ArrayList<>(out.values());
    }

    /** The person's tap (any thread; the caller wakes the connection, which sends it). A second one on the same company while it runs does nothing. */
    void tap(String key) {
        synchronized (this) {
            Tap tap = taps.get(key);
            if (tap != null && tap.runs) return;
            PeerChannel to = null;
            boolean busy = false;
            for (Tap other : taps.values()) busy |= other.runs;
            for (Map.Entry<PeerChannel, List<Offer>> pc : heard.entrySet()) for (Offer offer : pc.getValue())
                if (offer.key.equals(key) && !pc.getKey().isClosed() && (to == null || !offer.off)) to = pc.getKey();
            if (to != null && !busy) {
                if (tap == null) taps.put(key, tap = new Tap());
                tap.channel = to;
                tap.at = 0; // not sent yet
                tap.runs = true;
                return;
            }
        }
        listener.failed(key);
    }

    /** The connection's thread, once a round: sends what is due and ends a tap that waited too long. Nothing is sent or told inside the lock. */
    void turn(long now) {
        PeerChannel question = null, to = null;
        Map<String, Object> add = null;
        String over = null;
        synchronized (this) {
            for (Map.Entry<String, Tap> row : taps.entrySet()) {
                Tap tap = row.getValue();
                if (!tap.runs) continue;
                if (tap.channel.isClosed() || tap.at != 0 && now - tap.at >= TAP_MS) { tap.runs = false; over = row.getKey(); continue; }
                if (tap.at != 0) continue;
                tap.at = now;
                to = tap.channel;
                add = Json.map("t", "add", "company", row.getKey(), "device", Json.map("name", myName, "pub", tap.pub), "sig", Proofs.add(linkSeed, row.getKey(), tap.pub));
                if (mark != null) add.put("mark", mark);
            }
            if (asked == null || asked.isClosed() || now - askedAt >= WAIT_MS) {
                asked = null;
                for (Iterator<PeerChannel> it = due.iterator(); question == null && it.hasNext(); it.remove()) {
                    PeerChannel channel = it.next();
                    if (!channel.isClosed()) question = channel;
                }
                if (question != null) { asked = question; askedAt = now; }
            }
        }
        if (over != null) listener.failed(over);
        if (to != null) to.send(add);
        if (question != null) question.send(Json.map("t", "companies", "offers", mark == null ? Json.map() : Json.map("mark", mark)));
    }

    /** How long the connection may rest until a running tap is over. */
    synchronized long waitMs(long now) {
        long out = Long.MAX_VALUE;
        for (Tap tap : taps.values()) if (tap.runs && tap.at != 0) out = Math.min(out, Math.max(1, tap.at + TAP_MS - now));
        return out;
    }

    /** True when `message` is an answer to this class (it never goes to the page). `paired`: the link it came over. */
    boolean heard(PeerChannel channel, Map<String, Object> message, PhoneConnection.Paired paired) {
        if ("added".equals(message.get("t"))) { answered(channel, message, paired); return true; }
        if (!"companies".equals(message.get("t"))) return false;
        synchronized (this) {
            if (channel == null || channel != asked) return true;
            asked = null;
            if (message.get("offers") instanceof Collection) heard.put(channel, read((Collection<?>) message.get("offers")));
            else heard.remove(channel); // a PC from before
        }
        listener.offered();
        return true;
    }

    private void answered(PeerChannel channel, Map<String, Object> message, PhoneConnection.Paired paired) {
        String key = Json.str(message, "company");
        Tap tap;
        boolean runs;
        synchronized (this) {
            tap = taps.get(key);
            if (tap == null || channel == null || channel != tap.channel) return;
            taps.remove(key);
            runs = tap.runs;
        }
        PhoneConnection.Paired added = granted(message.get("grant"), key, tap, paired.relay);
        String code = Json.str(message, "code"), on = Json.str(message, "on");
        if (added != null) listener.added(key, added); // also after the person was told no: the PC has let this key in
        else if (!runs) return;
        else if (Boolean.TRUE.equals(message.get("ask")) && (Crypto.codeOk(code) || Crypto.shiftedCompanyId(code))) listener.ask(key, code);
        else if (Boolean.TRUE.equals(message.get("off")) && on != null) listener.off(key, on);
        else listener.failed(key);
    }

    /** The pairing of a grant for exactly the company and the key that were asked for; else null. */
    private static PhoneConnection.Paired granted(Object value, String key, Tap tap, String relay) { return paired(value, key, tap.seed, tap.pub, relay); }

    /** The same for a company that came over My ID. */
    public static PhoneConnection.Paired paired(Object value, String key, byte[] seed) { return paired(value, key, seed, Crypto.b64url(Crypto.ed25519Public(seed)), ConnectionAddress.DEFAULT_RELAY); }

    private static PhoneConnection.Paired paired(Object value, String key, byte[] seed, String pub, String relay) {
        if (!(value instanceof Map)) return null;
        @SuppressWarnings("unchecked") Map<String, Object> grant = (Map<String, Object>) value;
        Membership company = Membership.of(grant, pub);
        Object phone = grant.get("phone"), id = phone instanceof Map ? ((Map<?, ?>) phone).get("deviceId") : null;
        List<PhoneConnection.Pc> pcs = Membership.pcs(grant);
        if (company == null || !company.companyPub.equals(key) || pcs.isEmpty() || !(id instanceof String) || !((String) id).matches(RemotePair.DEVICE_ID)) return null;
        return new PhoneConnection.Paired(relay, Crypto.b64url(seed), (String) id, pcs, company);
    }

    /** What a PC offers, every field checked; a row that does not read is left out. */
    private static List<Offer> read(Collection<?> rows) {
        List<Offer> out = new ArrayList<>();
        for (Object item : rows) {
            if (!(item instanceof Map) || out.size() >= MAX) continue;
            @SuppressWarnings("unchecked") Map<String, Object> row = (Map<String, Object>) item;
            String key = Json.str(row, "key"), name = label(Json.str(row, "name")), icon = Json.str(row, "icon"), on = label(Json.str(row, "on"));
            if (key == null || !key.matches(Proofs.KEY) || name.isEmpty()) continue;
            if (icon != null && (icon.length() > ICON_MAX || !icon.startsWith("data:image/"))) icon = null;
            out.add(new Offer(key, name, icon, on, Boolean.TRUE.equals(row.get("off")), Boolean.TRUE.equals(row.get("ask"))));
        }
        return out;
    }

    private static String label(String text) {
        String clean = text == null ? "" : text.replaceAll("[\\p{Cntrl}\\s]+", " ").trim();
        return clean.length() > NAME_MAX ? clean.substring(0, NAME_MAX).trim() : clean;
    }
}
