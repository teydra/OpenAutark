// Owns: this phone's side of a pairing request (identity-sync P5, 30.11.2026: "Enter a code" – a Company ID or My ID),
// byte for byte as apps/desktop/src/runtime/remote/join.ts and shared/link/sas.ts: remote1 (v 2) with the phone's own
// key, an X25519 key and the code; the device that answers must be the one found under the code and its certificate must
// prove the code with the meaning it names (Proofs: 'company' – its company key's Company ID – or 'personal' – that
// user's Personal ID); the transcript covers that role ('company' or 'personal:<user>'); remote2 with the phone's nonce and
// signature, the other device's nonce and signature, the 4-digit code of the exchange; this phone shows it and a person types
// it on the device of the company (`types`; an older one shows it too, and the person compares). After nine typed digits, or a
// link another app opened, four more digits stand behind it that only this phone knows: the other device answers 'typed' with the proof that it was given
// them, before this phone says more, takes an answer or repeats a word of it. Were they wrong, this phone says so (`again`)
// and they are typed once more, three wrong ones at most by its own count. remote3 waits for the person – the accepted
// answer carries the grant (a long one in pieces) sealed under the session key (Membership: certificate, row, company, its
// PCs). The whole wait ends when the other device's request does; a lost connection does not end it, only that device's own
// answer (Refused) or the person.
// Never: trusts a device whose certificate does not prove the code, an acceptance without the session key's MAC, or a grant
// that does not open with that key, is not for this phone or is from another company than the certificate that answered.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.phoneuse.Again;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.BooleanSupplier;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

public final class RemotePair {
    /** One sealed request step to the device found and its opened reply. */
    public interface Transport { Map<String, Object> send(Map<String, Object> body, long timeoutMs) throws IOException; }

    /** The pairing protocol (remote1 `v`): 2 since P5 (apps/desktop/src/runtime/remote/requests.ts PAIR_PROTOCOL). */
    public static final int PROTOCOL = 2;
    private static final long STEP_MS = 20_000;
    private static final long WAIT_MS = 70_000;
    /** The other device holds a request for 5 minutes from remote2 on (requests.ts REQUEST_TTL_MS); a minute more for its last answer. */
    static final long HELD_MS = 5 * 60_000;
    static final long REQUEST_MS = HELD_MS + 60_000;
    /** After wrong digits it holds the request a minute more at least (request-limits.ts heldUntil), and here too a minute for its last answer. */
    static final long AGAIN_MS = 2 * 60_000;
    /** That device answers each wait within 55 s: no answer after this long means that its answer got lost. */
    static final long LOST_MS = 60_000;
    /** A long grant comes in pieces (requests.ts GRANT_PART, 11,000 characters); openGrant takes 400,000 characters. */
    private static final int PARTS_MAX = 37;
    /** One piece is asked for this often at least, and for a minute: that long the other device holds it (request-limits.ts heldUntil).
     *  Past its burst the meeting server lets one request through every 2 s. */
    private static final int PART_TRIES = 4;
    static final long PART_MS = 60_000;
    long partPauseMs = 2_500;
    /** Wrong last four digits one request takes (typed-code.ts CODE_TRIES). */
    static final int CODE_TRIES = 3;
    /** The rest after a 'pending' that came at once (join.ts wait); tests take a short one. */
    long againPauseMs = 3_000;
    private static final long AT_ONCE_MS = 1_000;
    /** remote1 names at most this many people (requests.ts onAsk): a list this long may be cut. */
    private static final int PEOPLE_MAX = 200;

    /** The account cannot join this company under its name: final, no other device is asked. */
    static final class AccountRefused extends IOException {
        AccountRefused(String message) { super(message); }
    }

    /** The other device did not take this phone's way back (Proofs.back) and ended the request: it may be asked once more, as a new device. */
    static final class AskAgain extends IOException {
        AskAgain(String message) { super(message); }
    }

    /** The other device's own answer that it does not do this: asking again brings the same. Any other failure is the way's. */
    static final class Refused extends IOException {
        Refused(String message) { super(message); }
    }

    /** What the phone shows while a person compares the code on a device of the company. */
    public static final class Asked {
        public final String code;
        public final String pcName;
        public final String pcDeviceId;
        /** 'company' (a Company ID) or 'personal' (a My ID: `user`'s); `company` and `person` as the other device named them ("" if none). */
        public final String kind;
        public final long user;
        public final String company;
        public final String person;
        /** The company's people as the other device named them (a Company ID). */
        final List<String> people = new ArrayList<>();
        /** The key of the company whose certificate answered: the grant has to be this company's. */
        final String companyKey;
        final String lookup;
        final String session;
        final byte[] key;
        final byte[] transcript;
        /** The device took the account's name with remote2; an Autark before 0.3.67 gets it after (joinAs). */
        boolean named;
        /** The device takes the code typed (remote1 `types`); an older Autark shows its own to compare. */
        boolean types;
        /** The four digits behind the code that only this phone knows (`digitsAlone`); null: none. */
        String last;
        /** When remote2 went out (`now`): the request lives there from then on. */
        long from;
        Asked(String code, Map<String, Object> pc, String kind, long user, String company, String person, String companyKey, String lookup, String session, byte[] key, byte[] transcript) {
            String name = label(Json.str(pc, "name"));
            this.code = code; this.pcName = name.isEmpty() ? "Device" : name; this.pcDeviceId = Json.str(pc, "id");
            this.kind = kind; this.user = user; this.company = company; this.person = person; this.companyKey = companyKey; this.lookup = lookup; this.session = session; this.key = key; this.transcript = transcript;
        }

        /** What stands on the screen: four digits, or eight after nine typed ones. */
        String shown() { return last == null ? code : code + last; }

        /** The other device's name as it may stand beside a code (CodeWords.masked). */
        String name() { return CodeWords.masked(pcName); }

        /** "Joining Teydra Lab as Ana's device" (a My ID) or "Joining Teydra Lab as Ana" (a Company ID: the account picked here). */
        public String joining(String account) {
            String into = "Joining " + (company.isEmpty() ? "the company" : CodeWords.masked(company));
            if (!"personal".equals(kind)) return account == null ? into : into + " as " + account;
            return into + (person.isEmpty() ? " as a device of person " + user : " as " + CodeWords.masked(person) + "'s device");
        }
    }

    /** The accepted answer: the phone's id at the device, what it keeps of its company and the company's PCs (identity-sync P8: no token – the link names the phone). */
    public static final class Accepted {
        public final String deviceId;
        public final Membership company;
        public final List<PhoneConnection.Pc> pcs;
        public final List<Accepted> companies = new ArrayList<>();
        public int missed;
        Accepted(String deviceId, Membership company, List<PhoneConnection.Pc> pcs) {
            this.deviceId = deviceId; this.company = company; this.pcs = pcs;
        }

        // Every extra membership in the sealed answer must independently certify this phone.
        void include(Object grants, String pub) {
            if (!(grants instanceof List)) return;
            for (Object value : (List<?>) grants) {
                if (companies.size() >= 50) break;
                Map<String, Object> grant = value instanceof Map ? cast(value) : null;
                Membership other = Membership.of(grant, pub);
                Object phone = grant == null ? null : grant.get("phone");
                String id = phone instanceof Map ? Json.str(cast(phone), "deviceId") : null;
                if (other == null || company.companyPub.equals(other.companyPub) || id == null || !id.matches(DEVICE_ID)
                        || deviceId.equals(id) || Membership.pcs(grant).isEmpty()) { missed++; continue; }
                companies.add(new Accepted(id, other, Membership.pcs(grant)));
            }
        }
    }

    /** Milliseconds this phone was awake: how long it waited for one answer. Tests pass their own. */
    java.util.function.LongSupplier awake = () -> System.nanoTime() / 1_000_000;
    /** Milliseconds of the request's time, which goes on at the other device while this phone sleeps (Pairing.clock). */
    java.util.function.LongSupplier now = awake;
    /** How a rest passes; tests let their own clock run instead. */
    interface Sleep { void of(long ms) throws InterruptedException; }
    Sleep sleep = Thread::sleep;
    private final Transport transport;
    private final byte[] seed;
    private final Map<String, Object> info;
    /** What cancel() takes back: known from remote1's answer on, null again once the other device was told. */
    private volatile String open;
    private byte[] openKey;
    static final String DEVICE_ID = "dev_[a-z0-9]{10,40}";
    private static final String UNPROVEN = "The other device could not prove its identity – or one of the two runs an older Autark: update both.";
    private static final String TOO_LATE = "Nobody accepted it in time.";
    private static final String NOBODY_TYPED = "Nobody typed the code in time.";
    /** The device answers and does not know the request, long before its time is over. */
    static final String FORGOTTEN = "The other device no longer has this request. It may have restarted. Ask again.";
    static final String NO_WAY = "The other device is not reachable any more. Check the internet on both devices, then try again.";
    /** The time ended in a break or while this phone slept: the other device may have accepted, and its answer never came. */
    static final String LOST = "The connection to the other device was lost. If you accepted there, its Settings › Devices may list an unused phone: remove it, then ask again.";
    static final String FOUR_ONLY = "Type only the 4 digits this phone shows. Ask again.";
    /** Ours, by the status or the error's code, as long as the other device has not proved itself (reason). */
    static final String NOT_ACCEPTED = "The other device did not accept. Look there for the reason, or ask again with the QR code.";
    static final String TOO_MANY = "Too many requests. Try again in a few minutes, or use the QR code.";
    static final String NOT_REACHABLE = "The other device is not reachable.";
    static final String NAME_OR_EARLIER = "The name you join with may be taken there, or an earlier request of this device still waits. Try another name, wait a minute, or use the QR code.";
    static final String REFUSED = "The other device refused the request. Try again, or use the QR code.";
    /** A sentence of the other device is cut here. */
    private static final int SAID_MAX = 200;
    static final String NOT_THESE = "The other device did not have the right code. Nothing was added here. Look in Settings › Devices on your other device and remove one you do not know. Then ask again. If it happens twice, a different device is answering: use the QR code.";
    /** Nine typed digits or an opened link named the company, no key this phone can rely on: the device that answers has to prove the last four digits first. */
    boolean digitsAlone;
    /** With another way asking at the same time (PairLanes): the four digits both show (null: this request makes its own), what a PC
     *  that hears both recognises the other one by, and whether this one may still join – asked right before anything is given or kept. */
    String four;
    String ask2;
    BooleanSupplier claim = () -> true;
    /** A person there said no, or the digits were wrong for good: asking this company once more needs a new request. */
    volatile boolean settled;
    /** The join code this request is made with, else null: it stands in for the digits and the Accept. */
    Invite invite;
    static final String TAKEN = "This request was cancelled.";
    /** The other device had the last four digits (`digitsAlone`). */
    private volatile boolean proven;
    /** remote2 went out: a device took this request up. */
    volatile boolean revealed;
    /** What this phone says about itself with every wait (AboutPhone): the companies it holds (null: not known), its device
     *  mark and, on the way back to a company it deleted, Proofs.back. */
    List<String> have;
    String mark;
    Map<String, Object> back;

    /** `deviceId` "dev_…" and `name` (≤ 60 characters) as the company will store them; `seed` the phone's Ed25519 key. */
    public RemotePair(Transport transport, byte[] seed, String deviceId, String name) {
        this.transport = transport;
        this.seed = seed;
        this.info = about(deviceId, name, seed);
    }

    /** This phone as a company stores it. */
    static Map<String, Object> about(String deviceId, String name, byte[] seed) {
        String label = name == null ? "" : name.replaceAll("[\\p{Cntrl}]", " ").trim();
        if (label.length() > 60) label = label.substring(0, 60).trim();
        return Json.map("id", deviceId, "name", label.isEmpty() ? "Android phone" : label, "kind", "phone",
                "pub", Crypto.b64url(Crypto.ed25519Public(seed)), "addresses", new ArrayList<Object>());
    }

    /** A new device id the PC accepts (dev_ + 20 base-36 characters). */
    public static String newDeviceId() {
        StringBuilder out = new StringBuilder("dev_");
        String digits = "0123456789abcdefghijklmnopqrstuvwxyz";
        for (byte b : Crypto.random(20)) out.append(digits.charAt((b & 0xff) % 36));
        return out.toString();
    }

    /** remote1 and remote2: the code both screens show. `pub` and `company`: the device found under `code` (its key, its certificate's company key). */
    public Asked ask(String code, String pub, String company) throws IOException { return ask(code, pub, company, null, false); }

    /** With a Company ID `account` goes along in remote2, so nobody accepts before it is known; `fresh`: a new one, never someone who is there. */
    public Asked ask(String code, String pub, String company, String account, boolean fresh) throws IOException {
        byte[][] eph = Crypto.x25519Pair();
        Map<String, Object> hello = Json.map("kind", "remote1", "v", PROTOCOL, "accountPhone", true, "device", info, "eph", Crypto.b64url(eph[1]), "code", code);
        if (invite != null) hello.put("invite", invite.id());
        Map<String, Object> first = step(hello, STEP_MS);
        Object device = first.get("device");
        String session = Json.str(first, "session");
        String commit = Json.str(first, "commit");
        String kind = Json.str(first, "kind");
        long user = Proofs.n(first.get("user"));
        byte[] ephA = bytes(Json.str(first, "eph"), 32);
        if (!(device instanceof Map) || session == null || commit == null || ephA == null || !("company".equals(kind) || ("personal".equals(kind) && user > 0))) {
            throw new IOException("Update Autark on the other device.");
        }
        Map<String, Object> pc = cast(device);
        String pcPubText = Json.str(pc, "pub");
        byte[] pcPub = bytes(pcPubText, 32);
        Proofs.Cert cert = pcPub == null ? null : Proofs.cert(first.get("cert"), pcPubText);
        if (cert == null || !pcPubText.equals(pub) || !cert.company.equals(company) || !Proofs.means(cert, code, kind, user)) {
            throw new IOException("A different device answered than the one found under this code.");
        }
        byte[] t = transcript(pc, info, ephA, eph[1], commit, Proofs.role(kind, user));
        byte[] nb = Crypto.random(16);
        byte[] key;
        try { key = Crypto.hkdf(Crypto.x25519(eph[0], ephA), t, "wf-remote-v1 key", 32); }
        catch (IllegalArgumentException weak) { throw new IOException(UNPROVEN, weak); }
        openKey = key;
        open = session;
        if (invite != null && !(Boolean.TRUE.equals(first.get("invite")) && "company".equals(kind))) {
            cancel();
            throw new IOException("The device that answered does not know join codes. Update Autark on the device that made the code.");
        }
        Map<String, Object> reveal = Json.map("kind", "remote2", "session", session, "nb", Crypto.b64url(nb), "sig", Crypto.b64url(Crypto.sign(seed, signed("B", t))));
        if (account != null && "company".equals(kind)) {
            reveal.put("name", account); reveal.put("new", fresh); reveal.put("mac", mac(key, "remote-name", session, account, fresh));
        }
        boolean types = Boolean.TRUE.equals(first.get("types"));
        String last = !digitsAlone || !types ? null : four != null ? four : String.format(Locale.ROOT, "%04d", Crypto.RANDOM.nextInt(10_000));
        if (ask2 != null) reveal.put("ask2", ask2);
        if (last != null) reveal.put("digits", 8);
        else if (back != null) reveal.put("back", true); // the PC waits for what the first wait says, before it asks a person
        long from = now.getAsLong();
        revealed = true;
        Map<String, Object> second = transport.send(reveal, STEP_MS);
        Object refusal = second.get("error");
        if (refusal instanceof Map && "conflict".equals(cast(refusal).get("code"))) throw new AccountRefused(reason(second));
        if (!Boolean.TRUE.equals(second.get("ok"))) throw new IOException(reason(second));
        byte[] na = bytes(Json.str(second, "na"), 16);
        byte[] sig = bytes(Json.str(second, "sig"), 64);
        if (na == null || sig == null || !commitment(ephA, eph[1], na).equals(commit) || !Crypto.verify(pcPub, signed("A", t), sig)) throw new IOException(UNPROVEN);
        Asked asked = new Asked(code(t, na, nb), pc, kind, user, label(Json.str(first, "company")), "personal".equals(kind) ? label(Json.str(first, "person")) : "", cert.company, code, session, key, t);
        if (first.get("people") instanceof List) for (Object name : (List<?>) first.get("people")) if (name instanceof String) asked.people.add((String) name);
        asked.named = Boolean.TRUE.equals(second.get("named"));
        asked.types = types;
        asked.last = last;
        asked.from = from;
        return asked;
    }

    /**
     * For an Autark before 0.3.67, which did not take the name in remote2: names the account that joins with a
     * Company ID (MAC'd, remote/requests.ts onName); the company still decides by its
     * Accept. A new account never takes the name of someone who is in the company: there it would be that person, and of
     * two people with one name it would be the first. So this checks what that Autark does not – with its whole list only.
     */
    void joinAs(Asked asked, String name, boolean fresh) throws IOException {
        if (!"company".equals(asked.kind) || asked.named) return; // My ID names its person itself
        try {
            String plain = label(name), wanted = plain.toLowerCase(Locale.ROOT); // what that Autark makes of it: "Ana!" is Ana there
            if (plain.isEmpty()) throw new AccountRefused("This name has no letters or digits. Use another name."); // there it would join under the phone's own name
            int same = 0;
            for (String person : asked.people) if (label(person).toLowerCase(Locale.ROOT).equals(wanted)) same++;
            if (fresh && same > 0) throw new AccountRefused("Someone called " + name + " is already in this company. Use another name – or My ID, if that is you.");
            if (same > 1) throw new AccountRefused("More than one person here is called " + name + ". Join with My ID instead.");
            if (asked.people.isEmpty() || asked.people.size() >= PEOPLE_MAX) throw new AccountRefused("Update Autark on the other device, then try again.");
            step(Json.map("kind", "remoteName", "session", asked.session, "name", plain, "mac", mac(asked.key, "remote-name", asked.session, plain)), STEP_MS);
        } catch (IOException failed) { cancel(); throw failed; }
    }

    /** Gives the join code's secret to the device that made it, sealed for it alone; that is its Accept. It works once, so the claim comes first. */
    void redeem(Asked asked) throws IOException {
        try {
            if (!claim.getAsBoolean()) throw new IOException(TAKEN);
            Map<String, Object> reply = step(Json.map("kind", "remoteInvite", "session", asked.session, "sealed", invite.sealed(asked.key, asked.transcript)), STEP_MS);
            if (!"accepted".equals(Json.str(reply, "status"))) throw new IOException("Update Autark on the device that made the join code.");
        } catch (IOException | RuntimeException failed) { cancel(); throw failed; }
    }

    /** remote3 until a person decides on a device of the company (each wait ≤ 55 s there); accepted: the grant, opened and checked.
     *  With digits only this phone knows, 'typed' comes first: until that is right, no wait says what this phone holds. A wrong one
     *  is typed again there. Each answer names its try, so one that comes twice or late costs none.
     *  A wait that gets no answer is asked again, with a growing rest, until the request's time is over: the other device keeps its answer that long.
     *  Whatever ends it here is told to the other device, so no request stays open there; one it ended itself needs no word. */
    public Accepted await(Asked asked, BooleanSupplier cancelled) throws IOException {
        try { return decided(asked, cancelled); }
        catch (IOException | RuntimeException ended) { cancel(); throw ended; }
    }

    private Accepted decided(Asked asked, BooleanSupplier cancelled) throws IOException {
        boolean proved = asked.last == null;
        String about = proved ? AboutPhone.seal(asked.key, asked.transcript, have, mark, back) : null; // once: the same text goes with every wait
        long ends = asked.from + REQUEST_MS;
        int lost = 0; // waits in a row without an answer
        int wrong = 0; // wrong last four digits, by this phone's own count
        while (!cancelled.getAsBoolean()) {
            long since = now.getAsLong(), woken = awake.getAsLong();
            // the first question after a break goes out even past the end, so that the other device says how it ended
            if (since >= ends && lost != 1) throw new IOException(lost == 0 ? late(asked) : proved ? LOST : NO_WAY);
            Map<String, Object> reply;
            Map<String, Object> wait = Json.map("kind", "remote3", "session", asked.session, "parts", true, "mac", mac(asked.key, "remote-wait", asked.session));
            if (about != null) wait.put("about", about);
            if (proved && asked.last != null) wait.put("proved", true);
            else if (wrong > 0) wait.put("again", mac(asked.key, "remote-again", asked.session, wrong));
            try { reply = step(wait, WAIT_MS); }
            catch (Refused | RelayLink.SearchLimit | RelayLink.UpdateRequired no) { throw no; }
            catch (IOException way) {
                // an Autark before 0.3.68 (never one with `types`) sends a long answer whole, and the meeting server drops it without a word
                if (!asked.types && awake.getAsLong() - woken >= LOST_MS) throw new IOException("No answer came from " + (known() ? asked.name() : "your other device") + ". If you accepted there, its Autark is too old for an account with several companies: update it, then try again.");
                rest(Math.min(Again.againIn(++lost, Again.LINK), ends - now.getAsLong()), cancelled);
                continue;
            }
            long took = now.getAsLong() - since;
            boolean missed = lost > 0;
            lost = took > WAIT_MS ? 1 : 0; // no wait lasts that long: the phone slept, which is a break too
            String status = Json.str(reply, "status");
            boolean numbered = reply.containsKey("try");
            boolean old = !proved && "typed".equals(status) && numbered && Proofs.n(reply.get("try")) != wrong + 1; // about another try: no answer yet
            if (old || "pending".equals(status)) { if (took < AT_ONCE_MS) rest(againPauseMs, cancelled); continue; }
            if ("expired".equals(status) && now.getAsLong() - asked.from < HELD_MS) throw new IOException(FORGOTTEN);
            if ("expired".equals(status) && missed && proved) throw new IOException(LOST);
            if ("declined".equals(status)) {
                open = null; // ended there
                settled = true;
                String why = known() ? said(Json.str(reply, "reason"), "The other device declined.") : NOT_ACCEPTED;
                throw back != null && proved && Boolean.TRUE.equals(reply.get("again")) ? new AskAgain(why) : new IOException(why);
            }
            if (!proved || asked.last != null && "typed".equals(status)) { // one proof, and nothing else before it
                String typed = !proved && "typed".equals(status) ? Json.str(reply, "typed") : null;
                if (!proved && !"typed".equals(status) && !"accepted".equals(status)) throw new IOException(late(asked));
                if (typed == null || !constantEquals(typedMac(asked, wrong + 1), typed)) {
                    if (proved || !"typed".equals(status) || !numbered || ++wrong >= CODE_TRIES) { settled = true; throw new IOException(NOT_THESE); }
                    ends = Math.max(ends, now.getAsLong() + AGAIN_MS);
                    continue;
                }
                proved = true;
                proven = true;
                about = AboutPhone.seal(asked.key, asked.transcript, have, mark, back);
                continue;
            }
            if ("typed".equals(status)) { settled = true; throw new IOException(FOUR_ONLY); } // eight typed there, but this phone showed four
            if (!"accepted".equals(status)) throw new IOException(late(asked));
            Object device = reply.get("device");
            String given = Json.str(reply, "mac");
            if (!(device instanceof Map) || given == null || !constantEquals(mac(asked.key, "remote-accept", device, Crypto.b64url(asked.transcript)), given)) {
                throw new IOException("The other device could not prove its identity.");
            }
            Map<String, Object> grant = Proofs.openGrant(asked.key, asked.transcript, reply.containsKey("parts") ? collect(asked, Proofs.n(reply.get("parts")), cancelled) : reply.get("grant"));
            if (grant == null) throw new IOException("The answer did not open with this request's key – update Autark on both devices.");
            Membership company = Membership.of(grant, Crypto.b64url(Crypto.ed25519Public(seed)));
            Object phone = grant.get("phone");
            String deviceId = phone instanceof Map ? Json.str(cast(phone), "deviceId") : null;
            if (company == null) throw new IOException("The company's answer is not for this phone – update Autark on both devices.");
            if (!company.companyPub.equals(asked.companyKey) || ("company".equals(asked.kind) && !company.companyId.equals(asked.lookup))) throw new IOException("The answer is from another company than the one you asked for. Nothing was added.");
            if (deviceId == null) throw new IOException("Update Autark on the other device.");
            Accepted primary = new Accepted(deviceId, company, Membership.pcs(grant));
            if ("personal".equals(asked.kind)) primary.include(grant.get("companies"), Crypto.b64url(Crypto.ed25519Public(seed)));
            if (!claim.getAsBoolean()) throw new IOException(TAKEN); // it came in the other way; this one is taken back there
            return primary;
        }
        throw new IOException("Cancelled.");
    }

    /** The other device's proof that it was given the last four digits, for try `n`: from the second on the number is in it. */
    private static String typedMac(Asked asked, int n) {
        return n > 1 ? mac(asked.key, "remote-typed", asked.session, asked.last, n) : mac(asked.key, "remote-typed", asked.session, asked.last);
    }

    /** What did not happen before the time was over; once the eight digits were typed only the acceptance is still open. */
    private String late(Asked asked) { return asked.types && !proven ? NOBODY_TYPED : TOO_LATE; }

    /** The rest before the next question, so none ever spins; a cancel ends it at once. */
    private void rest(long ms, BooleanSupplier cancelled) throws IOException {
        for (long left = ms; left > 0 && !cancelled.getAsBoolean(); left -= 50) {
            try { sleep.of(Math.min(50, left)); } catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new IOException("Interrupted"); }
        }
    }

    /** The sealed grant from its pieces (remote3 with `part`, MAC'd); only the whole opens. A piece that fails is asked for again. */
    private String collect(Asked asked, long parts, BooleanSupplier cancelled) throws IOException {
        if (parts < 1 || parts > PARTS_MAX) throw new IOException("The other device's answer is too long for this app – update Autark on both devices.");
        StringBuilder sealed = new StringBuilder();
        int tries = 0;
        long since = now.getAsLong();
        for (long part = 0; part < parts; ) {
            if (cancelled.getAsBoolean()) throw new IOException("Cancelled.");
            IOException failed = null; // still null after the call: the request ended there
            try {
                Map<String, Object> reply = step(Json.map("kind", "remote3", "session", asked.session, "part", part, "mac", mac(asked.key, "remote-part", asked.session, part)), STEP_MS);
                String piece = Json.str(reply, "grant");
                if ("part".equals(Json.str(reply, "status")) && Json.num(reply, "part", -1) == part && piece != null) { sealed.append(piece); part++; tries = 0; since = now.getAsLong(); continue; }
            } catch (RelayLink.SearchLimit | RelayLink.UpdateRequired limited) { throw limited; }
            catch (IOException error) { failed = error; }
            if (failed == null || ++tries >= PART_TRIES && now.getAsLong() - since >= PART_MS) throw new IOException("The other device accepted, but its answer did not arrive completely. Try again.", failed);
            rest(partPauseMs, cancelled);
        }
        return sealed.toString();
    }

    /** Tells the other device this request ends, once (≤ 3 s, errors ignored); whoever comes second waits until that is done. */
    public synchronized void cancel() {
        String session = open;
        if (session == null) return; // nothing a person there could accept
        open = null;
        try { transport.send(Json.map("kind", "remoteCancel", "session", session, "mac", mac(openKey, "remote-cancel", session)), 3_000); }
        catch (IOException ignored) { /* the other device lets it expire */ }
    }

    /** The other device is the one that was meant: the company's key named it, or it had the last four digits. */
    private boolean known() { return !digitsAlone || proven; }

    private Map<String, Object> step(Map<String, Object> body, long timeoutMs) throws IOException {
        Map<String, Object> reply = transport.send(body, timeoutMs);
        if (Boolean.TRUE.equals(reply.get("ok"))) return reply;
        throw new Refused(reason(reply));
    }

    /** Why it refused: in its own words once it is known, before that in ours, picked by the error's code alone. */
    private String reason(Map<String, Object> reply) {
        Map<String, Object> error = reply.get("error") instanceof Map ? cast(reply.get("error")) : null;
        if (known()) return said(error == null ? null : Json.str(error, "message"), "The other device refused the request.");
        Object code = error == null ? null : error.get("code");
        return "rate_limited".equals(code) ? TOO_MANY : "unavailable".equals(code) ? NOT_REACHABLE : "conflict".equals(code) ? NAME_OR_EARLIER : REFUSED;
    }

    /** A sentence of the other device as one short line without a run of digits; `none` when nothing readable is left. */
    private static String said(String text, String none) {
        String line = text == null ? "" : CodeWords.drawn(text).replaceAll("[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp} ]+", " ").trim();
        if (line.length() > SAID_MAX) line = line.substring(0, SAID_MAX).trim();
        return line.isEmpty() ? none : CodeWords.masked(line);
    }

    /** A name as one plain line of at most 80 characters, "" when nothing readable is left: as the desktop's shared/text/device-label.ts leaves it after a second pass. */
    private static String label(String text) {
        String clean = text == null ? "" : Normalizer.normalize(CodeWords.drawn(text), Normalizer.Form.NFC).replaceAll("[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}_]", " ")
                .replaceAll("[^\\p{L}\\p{M}\\p{N} ·.,'’()+-]", "").replaceAll(" +", " ").trim();
        clean = Normalizer.normalize(clean, Normalizer.Form.NFC); // "e!" + an accent meet once the "!" is gone, and the PC composes them
        return clean.length() > 80 ? clean.substring(0, 80).trim() : clean;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }

    private static byte[] bytes(String b64, int length) {
        if (b64 == null || b64.length() > 100) return null;
        try { byte[] out = Crypto.fromB64url(b64); return out.length == length ? out : null; }
        catch (IllegalArgumentException error) { return null; }
    }

    // ------------------------------------------------------------------ the desktop's shared/link/sas.ts, exactly

    /** sha256 over length-prefixed parts ("<length>:" + bytes each). */
    static byte[] hash(Object... parts) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (Object part : parts) {
                byte[] bytes = part instanceof byte[] ? (byte[]) part : ((String) part).getBytes(StandardCharsets.UTF_8);
                digest.update((bytes.length + ":").getBytes(StandardCharsets.US_ASCII));
                digest.update(bytes);
            }
            return digest.digest();
        } catch (GeneralSecurityException error) { throw new IllegalStateException(error); }
    }

    static String commitment(byte[] ephA, byte[] ephB, byte[] na) { return Crypto.b64url(hash("wf-remote-v1 commit", ephA, ephB, na)); }

    static byte[] transcript(Map<String, Object> a, Map<String, Object> b, byte[] ephA, byte[] ephB, String commit, String role) {
        return hash("wf-remote-v1 transcript", stable(a), stable(b), ephA, ephB, commit, role);
    }

    static String code(byte[] t, byte[] na, byte[] nb) {
        byte[] h = hash("wf-remote-v1 code", t, na, nb);
        long value = ((h[0] & 0xffL) << 24) | ((h[1] & 0xffL) << 16) | ((h[2] & 0xffL) << 8) | (h[3] & 0xffL);
        return String.format(java.util.Locale.ROOT, "%04d", value % 10_000);
    }

    static byte[] signed(String side, byte[] t) { return Crypto.concat(("wf-remote-v1 " + side + "|").getBytes(StandardCharsets.US_ASCII), t); }

    static String mac(byte[] key, String label, Object... parts) {
        StringBuilder text = new StringBuilder("wf-pair-v1|").append(label).append('|');
        for (int i = 0; i < parts.length; i++) { if (i > 0) text.append('|'); text.append(stable(parts[i])); }
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return Crypto.b64url(mac.doFinal(text.toString().getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException error) { throw new IllegalStateException(error); }
    }

    /** pair-proof.ts stable(): sorted keys, JSON.stringify for every leaf. */
    static String stable(Object value) {
        StringBuilder out = new StringBuilder();
        stable(out, value);
        return out.toString();
    }

    private static void stable(StringBuilder out, Object value) {
        if (value instanceof Map) {
            List<String> keys = new ArrayList<>();
            for (Object key : ((Map<?, ?>) value).keySet()) keys.add(String.valueOf(key));
            Collections.sort(keys); // JS sort(): UTF-16 code unit order, as String.compareTo
            out.append('{');
            for (int i = 0; i < keys.size(); i++) {
                if (i > 0) out.append(',');
                quote(out, keys.get(i));
                out.append(':');
                stable(out, ((Map<?, ?>) value).get(keys.get(i)));
            }
            out.append('}');
        } else if (value instanceof List) {
            out.append('[');
            List<?> list = (List<?>) value;
            for (int i = 0; i < list.size(); i++) { if (i > 0) out.append(','); stable(out, list.get(i)); }
            out.append(']');
        } else if (value instanceof String) quote(out, (String) value);
        else out.append(Json.write(value));
    }

    /** JSON.stringify of a string (ES2019 well-formed: lone surrogates escaped). */
    private static void quote(StringBuilder out, String text) {
        out.append('"');
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            switch (c) {
                case '"': out.append("\\\""); break;
                case '\\': out.append("\\\\"); break;
                case '\b': out.append("\\b"); break;
                case '\f': out.append("\\f"); break;
                case '\n': out.append("\\n"); break;
                case '\r': out.append("\\r"); break;
                case '\t': out.append("\\t"); break;
                default:
                    boolean high = Character.isHighSurrogate(c) && i + 1 < text.length() && Character.isLowSurrogate(text.charAt(i + 1));
                    boolean low = Character.isLowSurrogate(c) && i > 0 && Character.isHighSurrogate(text.charAt(i - 1));
                    if (c < 0x20 || (Character.isSurrogate(c) && !high && !low)) out.append(String.format(java.util.Locale.ROOT, "\\u%04x", (int) c));
                    else out.append(c);
            }
        }
        out.append('"');
    }

    private static boolean constantEquals(String a, String b) {
        return MessageDigest.isEqual(a.getBytes(StandardCharsets.US_ASCII), b.getBytes(StandardCharsets.US_ASCII));
    }
}
