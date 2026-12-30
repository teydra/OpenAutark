// One request to join a company that goes two ways at once (29.12.2026), as the desktop's remote/join-lanes.ts: the new one over public
// relays (relay/find/Pairing), and the old one through our server (PhonePairing), which is all that older devices understand.
// - One claim. The new way has it when a device proved the right digits, QR code or join code; the old one right before this phone gives
//   the join code's secret or keeps the company it was given. The other way then ends, and nothing of it is kept.
// - One set of digits: the new way shows four, and the old one asks for eight that end in the same four. The old request names the new
//   one (`ask2`), so a device that hears both shows one.
// - The old way not reaching anybody is no news: our server may be away for good. It asks again while the digits stand.
// - A person's no and digits that were wrong for good end both.
// Nine typed digits can be an older My ID: then the old way is alone. So the new way begins once the server said that it is a company,
// or after HEAR_FIRST_MS without a word from it.
// Owns: the two ways of one request, the claim, the digits, the sentence at the end. Never: a proof, the server's steps, what is stored.
// The server's half goes in one cut: "the old way" below, with PhonePairing.ask, PairWay and RemotePair.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.Asker;
import com.teydralab.autark.android.relay.find.Pairing;
import com.teydralab.autark.android.relay.find.Rules;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

final class PairLanes {
    static final String NOTHING = "Nothing answered. Ask someone in the company to open Autark and check the number.";
    static final String NO_QR_DEVICE = "Nothing answered. Check the internet on both devices, then scan the QR code that is on the screen there now.";
    static final String NO_INVITE_DEVICE = "The device that made this join code did not answer. Start Autark there, or check the internet on both.";
    static final String DECLINED = "The other device declined.";
    static final String WRONG = "The numbers typed there were wrong three times. Ask again, or use the QR code.";
    static final String NOT_TAKEN = "The company could not let this phone in. Look there for the reason, then ask again.";
    static final String BUSY = "The other device takes no more requests right now. Try again in a few minutes.";
    static final String CODE_OVER = "This code has ended. Ask for a new one.";
    static final String NOT_IN_TIME = "Nobody accepted it in time.";
    static final String HERE = "You already have this company on this phone.";
    static final String UNREADABLE = "This phone could not read the company's answer. Update Autark on both devices, then ask again.";

    /** The new way's door: the app's Pairing; a test has one of its own. */
    interface Door {
        String digits();
        Asked ask(Pairing.To to, Collection<String> places, Rules.Self me, Map<String, Object> about, Asker.App app);
    }
    interface Asked {
        /** Which request this is, as both sides name it. */
        String both();
        void stop();
    }

    /** Null without relays: then there is only the old way. */
    static Door door(Pairing pairing) {
        return pairing == null ? null : new Door() {
            @Override public String digits() { return Pairing.newDigits(); }
            @Override public Asked ask(Pairing.To to, Collection<String> places, Rules.Self me, Map<String, Object> about, Asker.App app) {
                Pairing.Asking asking = pairing.ask(ProofV2.COMPANY, to, places, me, about, app);
                return new Asked() {
                    @Override public String both() { return asking.q + "|" + asking.rk; }
                    @Override public void stop() { asking.stop(); }
                };
            }
        };
    }

    /** How long the server may say first whether nine digits are a company. */
    long hearFirstMs = 4_000;
    /** The old way once more after a search that found nobody. */
    long againMs = 30_000;
    /** A QR code or a join code names one device: it answers soon or not at all. */
    long soonMs = 60_000;

    private enum Way { NEW, OLD }

    private final String relay;
    private final PairTarget target;
    private final PhoneConnection.Pairing pairing;
    private final PhoneConnection.Codes codes;
    private final Door door;
    private final String label;
    final byte[] seed = Crypto.newSeed();
    final String deviceId = RemotePair.newDeviceId();
    final String four;

    private Way claimed;
    private PhoneConnection.Paired paired;
    private IOException failed;
    /** The best reason so far, for the end when nothing came of it. */
    private String met;
    // the new way
    private Asked asked;
    private boolean begun, out, personal;
    // the old way
    private PhoneConnection.Pairing old;
    private boolean oldOver, oldRests;

    PairLanes(String relay, PairTarget target, String label, PhoneConnection.Pairing pairing, PhoneConnection.Codes codes, Door door) {
        this.relay = relay;
        this.target = target;
        this.label = label;
        this.pairing = pairing;
        this.codes = codes;
        this.door = door;
        four = target.whole() ? null : door.digits();
        oldOver = target.qr != null; // an older device shows none of these
    }

    /** Asks until one way has it or both are over; on the pairing's thread. */
    PhoneConnection.Paired run() throws IOException {
        pairing.lanes = this;
        if (pairing.cancelled) stop();
        // What names a company for certain needs no server for that.
        boolean certain = target.whole() || Crypto.shiftedCompanyId(target.digits);
        if (certain) who(true);
        if (target.whole()) RelayLink.LATER.schedule(this::soon, soonMs, TimeUnit.MILLISECONDS);
        if (!oldOver) new Thread(this::old, "autark-pair-server").start();
        if (!certain) {
            rest(hearFirstMs, true);
            boolean start;
            synchronized (this) { start = !begun && !personal && !over(); }
            if (start) who(true);
        }
        synchronized (this) {
            boolean interrupted = false;
            while (!over()) try { wait(); } catch (InterruptedException stop) { interrupted = true; stop(); }
            if (interrupted) Thread.currentThread().interrupt();
            if (paired == null) throw failed;
            return paired;
        }
    }

    private boolean over() { return paired != null || failed != null; }

    /** The person left, or the app: whoever was asked hears it. */
    synchronized void stop() { end("Cancelled."); }

    /** Which account joins, once the code is known to be a company's; the new way begins with it. Null: none is named. */
    String who(boolean company) {
        if (!company) { synchronized (this) { if (!begun) personal = out = true; notifyAll(); } return null; } // an older My ID: the old way alone
        String name = pairing.whoJoins != null && target.invite == null ? pairing.account() : null;
        begin(name);
        return name;
    }

    /** Whether the four digits stand on the screen, so that an older device's come beside them. */
    synchronized boolean shows() { return begun && four != null; }

    /** Whether who joins was entered as a new person (Pairing.choose). */
    boolean fresh() { return pairing.fresh; }

    // ---------------------------------------------------------------- the new way

    private synchronized void begin(String name) {
        if (begun || over() || pairing.cancelled) return;
        begun = true;
        try {
            Rules.Self me = new Rules.Self() {
                final String key = Crypto.b64url(Crypto.ed25519Public(seed));
                @Override public String key() { return key; }
                @Override public String sign(String text) { return Crypto.b64url(Crypto.sign(seed, Crypto.utf8(text))); }
            };
            Pairing.To to = target.qr != null ? Pairing.To.qr(target.qr) : target.invite != null ? Pairing.To.code(target.invite.last43) : Pairing.To.number(target.digits, four);
            Map<String, Object> about = Json.map("dev", RemotePair.about(deviceId, label, seed));
            if (name != null) about.put("name", name);
            asked = door.ask(to, target.qr != null ? target.qr.at : Collections.<String>emptyList(), me, about, new Asker.App() {
                @Override public void found(Rules.Met taker) { hear(taker); }
                @Override public void keep(Map<String, Object> done, Rules.Met taker, Asker.Kept kept) { take(done, taker, kept); }
                @Override public void end(String why) { newOver(why); }
            });
        } catch (RuntimeException none) { out = true; } // the old way is left
        if (!out && four != null) codes.digits(four);
        notifyAll();
        quiet();
    }

    private synchronized void hear(Rules.Met taker) {
        if (!claim(Way.NEW)) { asked.stop(); return; }
        if (pairing.have != null && pairing.have.contains(taker.id)) { end(HERE); return; }
        if (target.invite == null) codes.right(target.qr != null);
    }

    private synchronized void take(Map<String, Object> done, Rules.Met taker, Asker.Kept kept) {
        if (over() || claimed != Way.NEW) { kept.no(); return; }
        PhoneConnection.Paired read;
        try { read = read(done, taker); } catch (RuntimeException broken) { read = null; }
        if (read == null) { kept.no(); end(UNREADABLE); return; }
        pairing.kept = kept;
        paired = read;
        notifyAll();
    }

    /** The company in a device's last word: from the one that proved itself, for this phone, and of the number that was asked for. */
    private PhoneConnection.Paired read(Map<String, Object> done, Rules.Met taker) {
        String pub = Crypto.b64url(Crypto.ed25519Public(seed));
        Map<String, Object> grant = Proofs.openGrant(taker.session, taker.q, done.get("grant"));
        Membership company = grant == null ? null : Membership.of(grant, pub);
        if (company == null || !company.companyPub.equals(taker.id)) return null;
        if (target.companyKey != null && !target.companyKey.equals(company.companyPub)) return null;
        if (!target.digits.isEmpty() && !Crypto.companyMatches(company.companyPub, target.digits)) return null;
        Map<String, Object> phone = map(grant.get("phone")), dev = map(done.get("dev"));
        String id = phone == null ? null : Json.str(phone, "deviceId");
        if (id == null || !id.matches("dev_[a-z0-9]{10,40}") || dev == null || !taker.key.equals(Json.str(dev, "pub"))) return null;
        String name = Json.str(dev, "name");
        return PhonePairing.paired(relay, seed, id, Membership.pcs(grant), company, taker.key, name == null ? "PC" : name, Json.str(dev, "id"));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) { return value instanceof Map ? (Map<String, Object>) value : null; }

    private synchronized void newOver(String why) {
        if (over() || why == null || claimed == Way.OLD) return;
        out = true;
        boolean code = target.whole();
        if ("declined".equals(why)) { end(DECLINED); return; }
        if ("wrong".equals(why)) { end(WRONG); return; }
        if ("busy".equals(why) && met == null) met = BUSY;
        if ("ended".equals(why)) { end(code ? CODE_OVER : NOT_TAKEN); return; }
        if (claimed == Way.NEW) { end("broken".equals(why) ? NOT_TAKEN : "busy".equals(why) ? BUSY : NOT_IN_TIME); return; }
        quiet();
    }

    /** A code names one device; when that one has not answered by now, it will not. */
    private synchronized void soon() {
        if (over() || claimed != null || out) return;
        out = true;
        if (asked != null) asked.stop();
        quiet();
    }

    // ---------------------------------------------------------------- the old way, through our server

    /** On its own thread, one request after the other while it reaches nobody. */
    private void old() {
        for (;;) {
            PhoneConnection.Pairing one = new PhoneConnection.Pairing();
            synchronized (this) {
                if (over() || claimed == Way.NEW) return;
                one.have = pairing.have;
                one.mark = pairing.mark;
                one.clock = pairing.clock;
                old = one;
                oldRests = false;
            }
            boolean again;
            try {
                PhoneConnection.Paired got = PhonePairing.ask(relay, target, label, one, codes, this);
                synchronized (this) {
                    old = null;
                    if (over()) return;
                    pairing.companies.addAll(one.companies);
                    pairing.missed = one.missed;
                    paired = got;
                    notifyAll();
                    return;
                }
            } catch (IOException | RuntimeException error) { again = oldFailed(one, error); }
            if (!again) return;
            rest(againMs, false);
        }
    }

    /** True: nobody was reached, so it asks again. */
    private synchronized boolean oldFailed(PhoneConnection.Pairing one, Exception error) {
        old = null;
        if (over() || claimed == Way.NEW) return false;
        String said = error instanceof IOException && error.getMessage() != null ? error.getMessage() : "The other device's answer could not be read.";
        RemotePair exchange = one.exchange;
        boolean unreached = one.nobody || exchange == null && error instanceof IOException
            && !(error instanceof RelayLink.Busy || error instanceof RelayLink.UpdateRequired || PairTarget.SEVERAL.equals(said));
        if (unreached && !out) return oldRests = true;
        oldOver = true;
        if (!unreached) {
            boolean last = claimed == Way.OLD || target.invite != null || error instanceof RemotePair.AccountRefused || CodeCheck.ENDED.equals(said) || exchange != null && exchange.settled;
            if (last) { end(said); return false; }
            met = said;
            codes.older(null);
        }
        quiet();
        return false;
    }

    /** Whether the old way may still join (RemotePair.claim). */
    boolean claimOld() { return claim(Way.OLD); }

    /** What the old request says the new one is; null while there is none. */
    synchronized String ask2() { return asked == null || out ? null : asked.both(); }

    // ----------------------------------------------------------------

    private synchronized boolean claim(Way way) {
        if (over() || claimed != null && claimed != way) return false;
        if (claimed == null) {
            claimed = way;
            if (way == Way.NEW) endOld(); else if (asked != null && !out) asked.stop();
            notifyAll();
        }
        return true;
    }

    private void endOld() {
        PhoneConnection.Pairing one = old;
        old = null;
        oldOver = true;
        if (one != null) one.cancel();
    }

    /** Nothing is left to wait for. */
    private void quiet() {
        if (over() || claimed != null || !out) return;
        if (!oldOver && !oldRests) return; // the server's answer or a person there is still awaited
        end(met != null ? met : target.invite != null ? NO_INVITE_DEVICE : target.qr != null ? NO_QR_DEVICE : NOTHING);
    }

    private void end(String why) {
        if (over()) return;
        failed = new IOException(why);
        endOld();
        if (asked != null && !out) asked.stop();
        notifyAll();
    }

    /** Until the time is up or it is over; `first`: or the company is known. */
    private synchronized void rest(long ms, boolean first) {
        long until = System.nanoTime() + ms * 1_000_000;
        while (!over() && claimed == null && !(first && (begun || personal))) {
            long left = (until - System.nanoTime()) / 1_000_000;
            if (left <= 0) return;
            try { wait(left); } catch (InterruptedException stop) { Thread.currentThread().interrupt(); return; }
        }
    }
}
