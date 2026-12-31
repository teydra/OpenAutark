// Owns: pairing this phone with a company by a code (identity-sync P5: a Company ID or My ID, the steps in PhonePairing),
// the hello's signed row and a phone-paired-before's one re-enrolment (Enrol, onEnrolled), the company's unpinned devices the
// meeting server shows under protocol 2 as the fallback while no pinned PC is online (PhonePairing.order), and afterwards keeping an
// encrypted channel to EVERY PC of the company that is online (B-084 M1, at most PcLinks.CAP), each a tunnel through the
// one meeting-server connection – the phone belongs to the company, not to one PC: it pins every PC it knows (the list
// grows with phoneUse.attach, phoneuse/UseLink), reconnects at once after the
// server or a PC went away and, when a try fails, with backoff per PC – the one waiting rule (phoneuse/Again): the FRONT
// pace while the app is in front (0.5 s … 2 s, front(); owner 27.11.2026: it reconnects fast by itself), the LINK pace
// behind (1 s … 30 s); a PC that comes online is tried at once unless its channels keep dying – PcLinks.cameOnline –, and hands the page's frames (PageLink, identity-sync P8:
// the one frame set, no streams) the channel the page uses (PcLinks: the first one up that is not behind – owner 27.11.2026, no PC picker; 11.12.2026: a PC
// whose welcome names a lower link protocol than another linked PC's is behind, the page moves off it by itself; the
// page takes it as soon as it is up, not after the round's other PCs); when that PC drops, the page moves to another
// channel at once. A PC below FRAMES_PROTOCOL (an older Autark) gives no channel: "Update Autark on <PC>"; a PC newer than
// this app links with says so in a {t:'floor'} frame before it closes: "This app is older than <PC> – update it" (floor(),
// PhoneFloor – the page's connection line shows either until a channel to another PC carries the page). check() (resume,
// network change) resets the backoff and probes the link at once; onLinked hears the page reach another PC, or its PC
// again after its channel ended (the page then hears 'resume'); refused() (the PC refused the page, 4401) moves the
// page to a PC of the company that has not refused while this connection lives.
// A better way to the same PC never cuts the page (owner 27.11.2026): its frames move to the new way – the PC answers on
// its newest channel – and the old one takes nothing new and closes once the calls running on it are answered (Leaving).
// F29 stage 1 (16.11.2026): a channel goes straight to the PC whenever one of its addresses (phoneUse.attach, kept with
// the PC) answers – Route races them and falls back to the tunnel, the same handshake either way; the direct socket
// replaces that PC's tunnel. After a resume or a network change the page's PC, if reached through the tunnel, is tried
// directly once and a direct channel takes its place (home Wi-Fi while mobile data stays up). While the
// page stays on the tunnel it is tried again on DirectAgain's steps (30 s … 5 min, 08.12.2026; from 5 s where a direct way is
// likely, 25.12.2026), with a longer bound for a
// busy PC's upgrade answer; the addresses on the phone's own networks go first (DirectPipe.nearFirst).
// Same Wi-Fi first (25.12.2026): a known PC is dialed without the meeting server's word – beside the try to reach the server
// (reach) and while the server does not list it (openDirect); which and when is Known's.
// 02.12.2026 (identity-sync §6 answer 4): those are the only two ways – the WebRTC way (F25, 16.11.2026) is gone from the
// phone; WebRTC stays PC ↔ PC. The PC counts this phone's tunnel bytes and says in its STATUS.md when they pass a share
// of the meeting server's daily budget.
// W (19.11.2026): wake() sends a closed PC's wake over the same meeting-server link (Wake) – it needs no PC online.
// Leave (Stanislaus 21.12.2026): a pinned PC's {t:'left'} on its authenticated channel – this phone's person left the company
// on all their devices – goes to onLeft; a close code alone never means that. 2.1.118: so does the leave a PC still carries that
// this phone does not pin (it left the company itself: LeaveHeard), and the phone answers {t:'leftHeard'}; a kept wish is
// told over a connection without a page (start() alone, LeaveTeller).
// 8.1.8 (23.12.2026): a pinned PC's {t:'removed'} – this phone has no access there any more, the PC closes next – goes to onRemoved.
// Never: stores anything itself (the caller keeps Paired), polls the PC, or talks to a PC it does not pin.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class PhoneConnection {
    /** A redial keeps the call; a new Android process has lost it, even when the service reconnects at once. */
    private static final String CALL_RUN = java.util.UUID.randomUUID().toString();

    /** One PC of the company as the phone keeps it. */
    public static final class Pc {
        public final String fingerprint;
        public final String publicKey;
        public final String name;
        public final String deviceId;
        /** F29: the PC's peer listener addresses (http(s) base URLs, at most 8) the phone dials directly. */
        public final List<String> addresses;
        public Pc(String fingerprint, String publicKey, String name, String deviceId) { this(fingerprint, publicKey, name, deviceId, null); }
        public Pc(String fingerprint, String publicKey, String name, String deviceId, List<String> addresses) {
            this.fingerprint = fingerprint; this.publicKey = publicKey; this.name = name == null ? "PC" : name; this.deviceId = deviceId == null ? "" : deviceId;
            this.addresses = addresses == null ? Collections.emptyList() : Collections.unmodifiableList(new ArrayList<>(addresses));
        }
    }

    /** What pairing gives the phone (kept in app-private storage by the caller). */
    public static final class Paired {
        public final String relay;
        public final String seed;
        public final String deviceId;
        public final List<Pc> pcs;
        /** P5: the certificate, row and company (Membership); null for a phone paired before until it re-enrolled (Enrol). */
        public final Membership company;
        /** The fingerprint of the device that answered this pairing and proved its key; null for everything stored or that came another way. */
        public final String answered;

        public Paired(String relay, String seed, String deviceId, List<Pc> pcs) { this(relay, seed, deviceId, pcs, null); }

        public Paired(String relay, String seed, String deviceId, List<Pc> pcs, Membership company) { this(relay, seed, deviceId, pcs, company, null); }

        public Paired(String relay, String seed, String deviceId, List<Pc> pcs, Membership company, String answered) { // identity-sync P8: no token – the link names the phone
            this.answered = answered;
            this.relay = relay; this.seed = seed; this.deviceId = deviceId;
            this.pcs = Collections.unmodifiableList(new ArrayList<>(pcs));
            this.company = company;
        }

        /** The PCs as JSON (app storage). */
        public String pcsJson() {
            List<Object> out = new ArrayList<>();
            for (Pc pc : pcs) {
                Map<String, Object> row = Json.map("fingerprint", pc.fingerprint, "publicKey", pc.publicKey, "name", pc.name, "deviceId", pc.deviceId);
                if (!pc.addresses.isEmpty()) row.put("addresses", new ArrayList<Object>(pc.addresses));
                out.add(row);
            }
            return Json.write(out);
        }

        /** PCs from storage JSON or from phoneUse.attach's `pcs` (keys fingerprint, publicKey, name, deviceId); bad rows are skipped. */
        public static List<Pc> pcsOf(Object value) { return PhonePairing.pcsOf(value); }

        public Paired withPcs(List<Pc> next) { return new Paired(relay, seed, deviceId, next, company); }
    }

    public interface Status {
        void changed(String text, boolean connected);
        /** F25 p14 (1.12.2026): one line for the phone's log when its server link or a channel ends – how long it lived and why. */
        default void log(String line) {}
    }

    /** Shows the code while a person decides on a device of the company; `joining`: "Joining Teydra Lab as Ana's device". */
    public interface Codes {
        /** An older device shows the same four digits, and the person accepts there. */
        void code(String code, String pcName, String joining);
        /** The person types this code on `pcName`: four digits, or eight after nine typed ones. For the screen, never for a log. */
        default void type(String code, String pcName, String joining) { code(code, pcName, joining); }
        /** Nine digits alone named the company and the device is an older one: the person types the four digits the other device shows into `check`, then code() follows. Returns at once. */
        default void check(CodeCheck check) throws IOException { throw new IOException("Nine digits alone need a person who compares the code. Use the QR code or its link."); }
        /** The person types these four on any device of the company; what an older one asks for comes beside them (older, check). */
        default void digits(String four) { type(four, null, null); }
        /** Eight digits for an older device that took the request up; null: it is over there. */
        default void older(String eight) {}
        /** A device proved the digits, or with `scanned` the QR code: somebody there accepts now. */
        default void right(boolean scanned) {}
    }

    /** A pairing in progress; cancel() ends it (the PC hears it). */
    public static final class Pairing {
        public final List<Paired> companies = new java.util.ArrayList<>();
        public int missed;
        /** What this phone says about itself (AboutPhone): the companies it holds (null: not known) and its device mark. */
        public volatile List<String> have;
        public volatile String mark;
        volatile java.util.function.Function<String, Map<String, Object>> back;
        /** This phone was in the company as `gone` until its delete at `at`: a PC of the same person lets it in again without an Accept. */
        public void comesBack(Paired gone, long at) { back = (pub) -> Proofs.back(gone, at, pub); }
        /** Milliseconds that go on while the phone sleeps, for how long the code is good: the app hands in Android's (this package runs without Android too). */
        public volatile java.util.function.LongSupplier clock = () -> System.nanoTime() / 1_000_000;
        /** It failed because no device of the company is online. */
        public volatile boolean nobody;
        /** Runs on the pairing's thread when the code is a Company ID: the person picks the account that joins, then choose(). Null: no account is named. */
        public Runnable whoJoins;
        private final java.util.concurrent.CompletableFuture<String> account = new java.util.concurrent.CompletableFuture<>();
        private final java.util.concurrent.atomic.AtomicBoolean who = new java.util.concurrent.atomic.AtomicBoolean();
        /** Both ways of asking, while they run (PairLanes). */
        volatile PairLanes lanes;
        volatile com.teydralab.autark.android.relay.find.Asker.Kept kept;
        /** Whether the pairing was stored here: the device that let this phone in waits for that word and takes it out again without one. */
        public void stored(boolean yes) { com.teydralab.autark.android.relay.find.Asker.Kept told = kept; kept = null; if (told != null) { if (yes) told.yes(null); else told.no(); } }
        volatile boolean fresh;
        volatile boolean cancelled;
        volatile RelayLink link;
        volatile RemotePair exchange;
        volatile CodeCheck check;
        /** The account's name; created: a new one, so it must not be someone's the company already has. */
        public void choose(String name, boolean created) { fresh = created; account.complete(name); }
        /** Waits for choose(); null once cancelled. */
        String account() { if (!account.isDone() && who.compareAndSet(false, true)) whoJoins.run(); return account.join(); }
        /** The 3 s the cancel waits for its answer and a little more: then the link ends, also one that takes no byte. */
        private static final long END_MS = 3_500;
        /** Returns at once; the other device hears it on a thread of its own. */
        public void cancel() {
            cancelled = true;
            account.complete(null);
            CodeCheck open = check;
            if (open != null) open.end();
            PairLanes both = lanes;
            if (both != null) { both.stop(); return; }
            RelayLink.LATER.schedule(() -> { RelayLink current = link; if (current != null) current.kill(); }, END_MS, java.util.concurrent.TimeUnit.MILLISECONDS);
            new Thread(this::end, "autark-pair-cancel").start();
        }
        /** Closes the link; after cancel() only when the device asked was told (≤ 3 s), else an Accept there would still add this phone. */
        void end() {
            RemotePair asked = exchange;
            if (cancelled && asked != null) asked.cancel();
            RelayLink current = link;
            if (current != null) current.close();
        }
        public boolean cancelled() { return cancelled; }
    }

    /** The loop looks at its links at least this often (a link silent too long ends, RelayLink.checkAlive): a check, not a try again. */
    private static final long CHECK_MS = 15_000;

    /** The pause after `attempt` failed tries in a row (0 = none yet failed): the one waiting rule (Einfach-Runde 29.11.2026) –
     *  the FRONT pace while the app is in front (owner 27.11.2026: short steps, 0.5 s … 2 s), else the LINK pace (1 s … 30 s). */
    static long backoff(int attempt, boolean front) {
        return com.teydralab.autark.android.phoneuse.Again.againIn(Math.max(0, attempt) + 1,
                front ? com.teydralab.autark.android.phoneuse.Again.FRONT : com.teydralab.autark.android.phoneuse.Again.LINK);
    }

    /** Pairs a new phone key with the company `code` names (PairTarget: a Company ID or My ID, with the company's key where it is known): the code shows through `codes`, then a person accepts on a device of the company. */
    public static Paired pair(String relay, String code, String name, Pairing pairing, Codes codes) throws IOException {
        return PhonePairing.pair(relay, code, name, pairing, codes);
    }

    private volatile Paired paired;
    private final byte[] seed;
    private final Status status;
    private final Object lock = new Object();
    /** Serialises what tells the page's side its link: the choice of its channel with linked()/unlinked() (settle, pageCarried) and a channel's own end (channelEnded) – a late end of A never takes B's page down. Order: pageGate, then lock. */
    private final Object pageGate = new Object();
    private Entrance entrance;
    /** P8: the page's and the app's frames on the page's channel. */
    private final PageLink pageLink = new PageLink(this::used, PageLink.background());
    /** The tunnels a direct channel took the place of, while calls still run on them. */
    private final Leaving leaving = new Leaving(pageLink);
    private Thread worker;
    private volatile RelayLink link;
    private final PcLinks<PeerChannel> links = new PcLinks<>(PeerChannel::lost);
    /** The page's channel and PC last announced, and whether the loop owes the app a linked notice (pageGate). */
    private PeerChannel shown;
    private String shownPc;
    private boolean linkedDue;
    /** The app is in front: the pauses between tries stay short. */
    private volatile boolean front = true;
    private volatile boolean stopped;
    private boolean wake;
    private volatile int attempt;
    private volatile boolean probeNow;
    /** 25.12.2026: the PCs dialed directly without the meeting server's word. */
    private final Known knownPcs = new Known(this::addressesOf);
    /** 08.12.2026: the page on the tunnel tries its PC directly again on these steps, without a resume. */
    private final DirectAgain directAgain = new DirectAgain(() -> knownPcs.likely(links.usedPc()));
    /** Direct channels that owed an answer and whose place was dialed once since the last question (standIns). The loop's thread only. */
    private final Set<PeerChannel> doubted = new HashSet<>();
    /** The PCs taken off the list since the loop last looked (update, endDropped): a channel to one of them that was still opening is not taken over (take). */
    private final Set<String> dropped = java.util.concurrent.ConcurrentHashMap.newKeySet();
    /** The PC that runs on this phone came, went or has another port (OnThisPhone): it is dialed now, also while the page rides a tunnel to it. */
    private final Runnable here = () -> { links.cameOnline(); directAgain.now(); nudge(); };
    /** 24.12.2026: a device without an address (another phone that holds Autark) is asked over the tunnel for a port, and that is dialed. */
    private final Door door = new Door(pageLink::appCallOn, this::openAsked, this::nudge);
    private volatile boolean errand;
    /** 29.12.2026: the PCs found on the public relays, without the meeting server (openFound). */
    final FoundPcs relays;
    private volatile PageTexts texts;
    /** What it uses there now (the loop's thread sets it); null: this phone has no relays. */
    private volatile Found found;
    /** Why a PC gave this app no channel (floor hint 0.3.29), or null. */
    private volatile PhoneFloor floor;
    private volatile Runnable linked;
    /** P5: a phone paired before asks a PC for its certificate once (Enrol); onEnrolled hears the pairing that gives. */
    private final Enrol enrol;
    private volatile java.util.function.Consumer<Paired> enrolled;
    /** The person's companies on other devices, as this link's pinned PCs offer them; null: nobody asked for them (offers()). */
    private volatile Offers offers;
    /** 21.12.2026: a pinned PC said {t:'left'} – this phone's person left the company on all their devices (onLeft). */
    private volatile java.util.function.Consumer<Runnable> left;
    private volatile java.util.function.BiConsumer<Map<String, Object>, Runnable> others;
    private volatile java.util.function.Consumer<String> turnedAway;
    private volatile Runnable removed;
    private volatile Runnable letGo;
    private volatile Runnable served;
    private volatile Runnable unlisted;
    private final Unlisted unlistedAsks = new Unlisted();
    /** 2.1.118: the meeting server knows a device key once, a second registration ends the first. So of several connections with
     *  one key the others use the first one's link (lender, lent), and that one pins the others' PCs as well (guests). */
    private volatile java.util.function.Supplier<PhoneConnection> lender = () -> null;
    private volatile List<Pc> guests = Collections.emptyList();
    /** Those that use this one's link: what it hears of it, they hear too, instead of at their own next round (up to minutes behind the screen). */
    private final java.util.Set<PhoneConnection> borrowers = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private volatile boolean lent;
    /** P5: unpinned devices of the company whose channel failed on this server connection (another phone never answers one). */
    private final java.util.Set<String> unwilling = java.util.concurrent.ConcurrentHashMap.newKeySet();

    public PhoneConnection(Paired paired, Status status) {
        this.paired = paired;
        this.seed = Crypto.fromB64url(paired.seed);
        this.enrol = new Enrol(seed);
        this.relays = new FoundPcs(this, seed);
        this.status = status;
    }

    /** Opens the local entrance on 127.0.0.1:`port` with the app's own interface `ui` and starts connecting; returns its origin. */
    public String start(int port, String gate, UiFiles ui) throws IOException {
        entrance = new Entrance(port, gate, ui, mark());
        start();
        return entrance.origin();
    }

    /** The connection alone, without the entrance a page needs. */
    void start() {
        worker = new Thread(this::run, "autark-connection");
        worker.setDaemon(true);
        OnThisPhone.listen(here);
        worker.start();
    }

    public void stop() {
        stopped = true;
        OnThisPhone.quiet(here);
        nudge();
        relays.close();
        endLink(); // first: it ends the tunnels too and never waits for a stuck send (UI thread)
        closeChannels();
        closeEntrance();
    }

    private void closeChannels() {
        for (PeerChannel open : links.all()) open.close();
        for (PeerChannel open : door.kept().values()) open.close();
        leaving.closeAll();
    }

    /** Frees the local entrance's port now (a loopback listener: no network write, fine on Android's main thread). */
    public void closeEntrance() { if (entrance != null) entrance.close(); }

    /** P8: the page's and the app's frames (NativePort and UseLink use it). */
    public PageLink pageLink() { return pageLink; }

    /** P8: an ```app frame the page fetched over the link, served by the entrance; its path there (null: refused). */
    public String frame(String key, String html, String policy) { return entrance == null ? null : entrance.frame(key, html, policy); }

    /** The page's PC refused the page (4401, the page's 'refused'): the page moves to the next PC of the company
     *  that has not refused in this connection; when every linked PC refused, the page stays where it is ('Not paired'). */
    public void refused() {
        if (links.refuse(links.usedPc())) nudge();
    }

    /** How long the page stays pinned to the PC that rang (PcLinks.want): the answer, a link flap in it and the media leg's set-up. */
    static final long PIN_MS = 60_000;

    /** The fingerprint of the PC with this company device id, or null (this phone does not pin it). */
    private String fingerprintOf(String deviceId) {
        String fp = null;
        for (Pc pc : paired.pcs) if (deviceId.equals(pc.deviceId)) fp = pc.fingerprint;
        return fp;
    }

    /** True when this phone pins the PC with this company device id (the page can ride it). */
    public boolean knows(String deviceId) { return fingerprintOf(deviceId) != null; }

    /** 21.1.69: a ring is answered by the PC that rang (its company device id) – only that one holds the call live. The page is
     *  pinned to it for PIN_MS: it goes there as soon as that PC's channel is open and returns when that channel comes back
     *  after a flap. True when the page's frames ride that PC's open channel now; false: not yet (or this phone has no such
     *  PC – knows() says), the caller asks again. */
    public boolean pageTo(String deviceId) {
        String fp = fingerprintOf(deviceId);
        if (fp == null) return false;
        links.wantFor(fp, PIN_MS);
        synchronized (pageGate) { if (shown != null && !shown.lost() && fp.equals(shownPc)) return true; }
        nudge();
        return false;
    }

    /** The page's live voice runs in this chat, or none any more (null): the page belongs to the PC that holds it (PcLinks.held). */
    public void held(String chat) { links.held(chat); }

    /** Try now instead of after the pause. */
    public void nudge() {
        synchronized (lock) { wake = true; lock.notifyAll(); }
    }

    /** The app came to the front or the network changed: the backoff starts over, the link and every direct channel prove that they
     *  live (Probe: from 2 s without an answer on their place is dialed, after 5 s they end), and a page on the tunnel tries its PC directly once (F29). */
    public void check() {
        attempt = 0;
        links.retryNow();
        directAgain.now();
        knownPcs.now();
        askForOffers();
        probe();
    }

    /** The app came to the front (true) or went behind (false). */
    public void front(boolean inFront) { front = inFront; relays.front(inFront); }

    /** The link and every direct channel are probed on the connection's own thread (a stuck send never blocks the caller). */
    public void probe() {
        probeNow = true;
        nudge();
    }

    /** Runs on the connection's thread whenever the page moves to a new channel – another PC, or its PC again after a drop (the page then hears `resume`). */
    public void onLinked(Runnable listener) { linked = listener; }

    /** Runs on the connection's thread when a re-enrolment gave this phone its certificate, row, company and pins: the caller stores it. */
    public void onEnrolled(java.util.function.Consumer<Paired> listener) { enrolled = listener; }

    /** From here on this link asks for the person's other companies (Offers); before start(). `name` and `mark`: the phone as an added company lists it. */
    public void offers(String name, String mark, Offers.Listener listener) { offers = new Offers(seed, name, mark, listener); }

    /** What is offered now; empty when nobody asked for it. */
    public List<Offers.Offer> offers() { Offers asked = offers; return asked == null ? Collections.emptyList() : asked.list(); }

    /** The page looks at the list: the PCs are asked again, so a company that began after the last question shows too. */
    public void lookForOffers() { if (offers != null) { askForOffers(); nudge(); } }

    /** The person tapped the offer of company `key`: the listener hears how it ends. */
    public void addOffered(String key) { Offers asked = offers; if (asked != null) { asked.tap(key); nudge(); } }

    /** Runs on the channel's thread when a pinned PC of this company said {t:'left'} over its authenticated channel, or another
     *  one showed a leave a pinned PC signed (LeaveHeard): it names this phone (its person left the company on all their
     *  devices). The listener runs what it is given once the deletion is sure to happen: that tells the PC. Never on a close code or an error. */
    public void onLeft(java.util.function.Consumer<Runnable> listener) { left = listener; }

    /** Runs on the channel's thread for each leave of another company with this device key that a pinned PC still carries
     *  (LeaveHeard.others), with what tells the PC that this phone has it. */
    public void onOthers(java.util.function.BiConsumer<Map<String, Object>, Runnable> listener) { others = listener; }

    /** Runs on the connection's thread when a pinned PC that is online ended the handshake before its welcome, with that
     *  PC's fingerprint. It does so for a phone it removed, for one it does not know yet, and while it quits: once proves nothing. */
    public void onTurnedAway(java.util.function.Consumer<String> listener) { turnedAway = listener; }

    /** Runs on the channel's thread when a pinned PC said {t:'removed'}: the company removed this phone, or its person's access
     *  ended. An older PC only closes, and a phone without a channel at that moment hears nothing. */
    public void onRemoved(Runnable listener) { removed = listener; }

    /** 2.1.199: runs right after it when the PC also said gone:true – the company let this phone go, not only that PC. */
    public void onLetGo(Runnable listener) { letGo = listener; }

    /** Runs on the channel's thread at the first frame of the one frame set on each channel: a PC serves this phone, so it is in the company. */
    public void onServed(Runnable listener) { served = listener; }

    /** Runs on the connection's thread when a runtime on this phone is missing in the list of PCs (Unlisted): the listener asks the
     *  linked PC for the list again (updatePcs). It must not wait there. */
    public void onUnlisted(Runnable listener) { unlisted = listener; }

    /** While `lender` names another connection (one with this device key), its meeting-server link is used and never closed here. */
    public void through(java.util.function.Supplier<PhoneConnection> lender) { this.lender = lender; }

    /** This connection only brings a leave or looks for one (LeaveTeller): no page rides it, so no port is asked for. Before start(). */
    void errand() { errand = true; }

    /** PCs of other companies that a connection borrowing this link may reach; this one never dials them. One more of them while
     *  this link stands registers it again, since the server only lets the named ones through. */
    public void guests(List<Pc> pcs) {
        RelayLink outdated = null;
        synchronized (lock) {
            java.util.Set<String> before = keysOf(guests), now = keysOf(pcs);
            if (before.equals(now)) return;
            guests = pcs;
            if (!lent && !before.containsAll(now)) outdated = link;
        }
        if (outdated != null) outdated.close();
        nudge();
    }

    private static java.util.Set<String> keysOf(List<Pc> pcs) { return pcs.stream().map(pc -> pc.publicKey).collect(java.util.stream.Collectors.toSet()); }

    List<Pc> guests() { return guests; }
    /** The company's chat lines go over the public relays while no link stands; before start(). */
    public void texts(PageTexts box) {
        texts = box;
        box.between(() -> paired.pcs.stream().map(pc -> pc.publicKey).collect(java.util.stream.Collectors.toList()), relays::hears);
    }
    public PageTexts texts() { return texts; }

    /** {t:'left'} from a PC this channel authenticated (desktop runtime/devices/rendezvous/phone.ts tellLeft): true when heard. */
    public static boolean heardLeft(Map<String, Object> message, Runnable listener) {
        if (message == null || !"left".equals(Json.str(message, "t"))) return false;
        if (listener != null) listener.run();
        return true;
    }


    /** The company's PCs changed (phoneUse.attach). */
    public void updatePcs(List<Pc> pcs) { if (!pcs.isEmpty()) update(before -> before.withPcs(pcs)); }

    /** One change of the kept pairing at a time (phoneUse.attach's PCs, a re-enrolment): a new or removed pin re-registers at
     *  the server (its tunnels end and come back), a new order only is kept. Returns the new pairing, or null when nothing changed. */
    private Paired update(java.util.function.UnaryOperator<Paired> change) {
        Paired before, next;
        RelayLink outdated;
        synchronized (lock) {
            before = paired;
            next = change.apply(before);
            if (next == null || (next.company == before.company && before.pcsJson().equals(next.pcsJson()))) return null;
            paired = next;
            for (Pc pc : before.pcs) if (!pinned(pc.fingerprint)) dropped.add(pc.fingerprint);
            outdated = lent || registersAs(before, next) ? null : link; // the link of this moment: one that ensureLink() makes from here on knows the new PCs
        }
        // A live voice does not use the channel. A PC taken off the list ends it too, even with another PC still up.
        if (!stopped && before.company == next.company) {
            for (Pc old : before.pcs) {
                if (!old.deviceId.isEmpty() && next.pcs.stream().noneMatch(pc -> old.fingerprint.equals(pc.fingerprint)))
                    pageLink.pcRemoved(old.deviceId);
            }
        }
        if (outdated != null) outdated.close(); // register again
        for (Pc pc : before.pcs) if (!pinned(pc.fingerprint)) cut(pc.fingerprint);
        nudge();
        return next;
    }

    /** Close the channels of a PC taken off the list, including any held for unfinished calls.
     *  On whatever thread brought the new list, because the loop may be dialing another PC for 15 s. */
    private void cut(String fp) {
        leaving.drop(fp);
        PeerChannel open = links.open(fp);
        if (open != null) open.close();
    }

    /** Both register alike at the meeting server: the same pins, and the same certificate (with a new one it registers with protocol 2). */
    private static boolean registersAs(Paired a, Paired b) { return a == b || (a.company == b.company && PhonePairing.samePins(a.pcs, b.pcs)); }

    public Paired paired() { return paired; }

    /** The pinned PCs in the phone's order. */
    public List<Pc> pcs() { return paired.pcs; }

    /** W (19.11.2026): wakes a PC of mine whose app is closed (its helper key `wakePub`) through this connection's
     *  meeting-server link (Wake) – no PC needs to be online. Any thread but the main one (network). */
    public void wake(String wakePub, String name) throws IOException {
        RelayLink current = link;
        IOException failed;
        if (current == null || !current.isUp()) {
            nudge();
            failed = new IOException("This phone can't reach the meeting server right now – try again in a moment.");
        } else {
            try { Wake.send(current, seed, wakePub, name, System.currentTimeMillis()); return; }
            catch (IOException error) { failed = error; }
        }
        relays.wake(lender.get(), wakePub, name, failed);
    }

    /** A pinned PC says over the public relays that this phone was removed or its person left: what the same PC says on a
     *  channel ({t:'removed'}, {t:'left'}), and here only with the signature. `stored` tells it that the phone has it. */
    void heardGone(String by, Map<String, Object> entry, Runnable stored) {
        if (stopped || !pinned(by)) return;
        byte[] own = Crypto.ed25519Public(seed);
        if (FoundPcs.removes(entry, Crypto.b64url(own))) {
            Runnable gone = removed, out = letGo;
            if (gone != null) gone.run();
            if (out != null) out.run();
            stored.run();
        } else if (LeaveHeard.carried(entry, paired.pcs, own)) {
            java.util.function.Consumer<Runnable> heardBy = left;
            if (heardBy != null) heardBy.accept(stored);
        } // any other device's: the PC goes on saying it until its link brings this phone the new list
    }

    /** The fingerprint of the PC the page uses now, or null while there is none. */
    public String usedPc() { return links.usedPc(); }

    /** The name of the PC the page uses now, or null while there is none. */
    public String pcName() {
        String fp = links.usedPc();
        return fp == null ? null : nameOf(fp);
    }

    /** Open channels to PCs of the company (the page's one included). */
    public int linkedCount() { return links.live(); }

    /** The channel the page's frames take now (PageLink): its PC's; null while there is none. Never waits. */
    public PeerChannel used() { return links.used(); }

    private void run() {
        while (!stopped) {
            try {
                watch();
                openHere();
                openFound();
                ensureLink();
                RelayLink current = link;
                List<String> order = order();
                for (PeerChannel gone : links.prune(order)) gone.close();
                leaving.prune(order);
                boolean portFirst = keptBack(order);
                if (links.used() == null && links.live() > 0) settle(order, current, null); // the page's PC dropped: move now, not after this round's opens
                Exception failure = null;
                for (String fp : links.toOpen(order, fp -> serverHas(current, fp), System.currentTimeMillis())) {
                    if (stopped || portFirst || door.keeps()) break; // the others open in the round that gives the kept tunnel to the page (keptBack), or in the next when a port is dialed first
                    progress("Connecting to " + nameOf(fp) + "…");
                    try { openChannel(fp, false); }
                    catch (IOException | RuntimeException error) {
                        links.failed(fp, System.currentTimeMillis(), front);
                        if (paired.pcs.stream().noneMatch(pc -> pc.fingerprint.equals(fp))) unwilling.add(fp); // P5: an unpinned device is tried once per server connection
                        if (error instanceof PeerChannel.Refused && turnedAway != null && pinned(fp) && current.isUp() && current.online(fp)) turnedAway.accept(fp);
                        if (!(failure instanceof RelayLink.UpdateRequired)) failure = error;
                        continue;
                    }
                    if (links.used() == null) settle(order, current, null); // the first channel up takes the page now, not after the round's other PCs
                }
                if (!portFirst && !door.keeps()) openDirect(false); // the known PCs the server does not list
                settle(order, current, failure == null ? null : failure.getMessage());
                openBeside(order);
                Paired enrolledNow = update(enrol::apply); // P5: a re-enrolment's answer, kept here and stored by the caller
                if (enrolledNow != null && enrolled != null) enrolled.accept(enrolledNow);
                Offers asking = offers;
                if (asking != null) asking.turn(System.currentTimeMillis());
                upgrade(order, current);
                if (portFirst) nudge(); // the port is dialed: the others open now
                long now = System.currentTimeMillis();
                long rest = Math.min(Math.min(CHECK_MS, links.nextRetry(now)), Math.min(directAgain.waitMs(Door.nowMs()), door.waitMs()));
                rest = Math.min(rest, Math.max(1_000, knownPcs.waitMs(links.toOpen(order, fp -> Known.dialable(fp, addressesOf(fp)) && !OnThisPhone.up(fp) && !serverHas(current, fp), now))));
                Found way = found;
                if (way != null) rest = Math.min(rest, way.serverWaitMs());
                rest = untilAsked(rest);
                pause(asking == null ? rest : Math.min(rest, asking.waitMs(now)));
            } catch (IOException | RuntimeException error) {
                if (stopped) break; // stop() came while the link was being made (it closed what it could reach): the failure is its doing, nothing is said or reported
                String here = OnThisPhone.waiting(order());
                if (!pageCarried() && !openDirect(true)) whenUnlinked(here != null ? here : error.getMessage() == null ? "Connection failed." : error.getMessage());
                openBeside(order());
                pause(untilAsked(backoff(attempt++, front)));
            }
        }
        closeChannels(); // stop() may have come while a link or channel was being made: what I made last ends here
        endLink();
    }

    /** Each round, before ensureLink(): the watchdogs of the meeting-server link and of every channel, and a probe asked for
     *  (check(), probe()). 16.12.2026: behind ensureLink() they never ran while the meeting server was unreachable, so a
     *  half-open direct channel was never checked and kept the page until a restart. Also at each step of a try to reach the
     *  server (reach), so what ends here never waits for that server. */
    private void watch() {
        endDropped();
        boolean probing = probeNow;
        probeNow = false;
        RelayLink current = link;
        if (current != null) { if (probing) current.probe(); current.checkAlive(); }
        for (PeerChannel open : links.all()) { if (probing) open.probe(); open.checkAlive(); }
        if (!probing) return;
        doubted.clear();
        RelayLink.LATER.schedule(this::nudge, Probe.LATE_MS + 50, java.util.concurrent.TimeUnit.MILLISECONDS); // one without an answer is late by then
    }

    /**
     * A PC taken off the list lost its channels (update), and the page moves on now, even when that PC is back meanwhile. The
     * round settles only once the server answered or the try failed, which takes 15 s, longer with each further change.
     * Not pageCarried() here: with the link down order() holds the pinned PCs alone, and the direct channel to another device of
     * the company, which nobody took away, would end with it.
     */
    private void endDropped() {
        boolean off = false;
        for (String fp : dropped) {
            dropped.remove(fp); // first: taken off once more from here on, it is in again
            if (!pinned(fp)) cut(fp); // here too: update() may have yet to, and did not see a tunnel that this loop was just handing to `leaving`
            off = true;
        }
        if (!off || links.used() != null) return;
        if (links.live() > 0) settle(order(), link, null);
        else progress("Reaching the meeting server…"); // ensureLink() says it too, but not when the change came just after it looked
    }

    /** The page's PC after this round. A move to another PC, or its own PC back after its channel ended, tells the page's
     *  frames (PageLink: the page reconnects) and the listener. A better way to the same PC only moves the frames. */
    private void settle(List<String> order, RelayLink current, String failure) {
        Runnable after;
        PeerChannel announced;
        synchronized (pageGate) {
            settleGated(order, current, failure);
            announced = shown;
            after = linkedDue ? linked : null;
            linkedDue = false;
        }
        // Also after a handover on a reader thread: the app's own listener stays on the loop, outside the gate.
        if (after != null && !stopped && announced == links.used()) after.run();
    }

    private void settleGated(List<String> order, RelayLink current, String failure) {
        PeerChannel next;
        String pc;
        synchronized (lock) { next = links.pick(order); pc = links.usedPc(); lock.notifyAll(); }
        if (stopped) return; // a stopped connection (company switch, forget) never speaks to the page: the next one owns it
        if (next != null && pc != null) {
            if (current != null && current.isUp()) attempt = 0; // a channel that needs no meeting server leaves the pauses towards it as they are
            PhoneFloor said = floor;
            if (said != null && !pc.equals(said.fingerprint)) floor = null; // another PC carries the page now
            boolean otherPc = !pc.equals(shownPc);
            boolean back = next != shown && (shown == null || shown.lost() || shown.late()); // late: what the PC said on it may be lost, as on one that ended
            boolean moved = next != shown;
            shown = next;
            shownPc = pc;
            int others = links.live() - 1;
            if (next.direct()) sawLimit(0); // before the line below, which the page reads together with it
            say("Connected to " + nameOf(pc) + (next.direct() ? " directly" : "") + (others > 0 ? " (+" + others + ")" : "") + ".", true);
            if (otherPc || back) linkedDue = true;
            if (moved || otherPc) pageLink.linked(next, nameOf(pc), otherPc || back); // P8: the page's frames take it
            return;
        }
        boolean any = false;
        for (String fp : order) any |= online(current, fp);
        String here = OnThisPhone.waiting(order);
        if (!any) failure = here != null ? here : "No device of the company is online. Autark has to be running on at least one of them.";
        unlinkedGated(failure);
    }

    private void unlinkedGated(String failure) {
        if (shown != null) pageLink.unlinked();
        shown = null;
        linkedDue = false;
        if (failure != null) say(failure, false);
        else if (lastConnected) say("Reconnecting…", false);
    }

    /** The reader may already have moved the page since the loop decided to try another PC. */
    private void progress(String text) {
        if (connectionHint() == null) whenUnlinked(text); // keep an update instruction through the next attempt
    }
    private void whenUnlinked(String text) {
        synchronized (pageGate) { if (links.used() == null) say(text, false); }
    }

    /**
     * A round failed before settle() (ensureLink(): the network or the meeting server is gone): the page's channel may have
     * ended meanwhile, and nothing else would tell the page's side – the bubble's call kept its listening and showed a running
     * call for the whole time the PC took to notice (task_avfwcb0x, S9 3.12.2026: 68 s). Returns true when a channel still carries the page.
     */
    private boolean pageCarried() {
        if (stopped) return true; // silent: a stopped connection reports nothing, the failure is its own doing
        try {
            List<String> order = order();
            for (PeerChannel gone : links.prune(order)) gone.close();
            leaving.prune(order);
            if (links.live() > 0) { settle(order, link, null); return true; }
            synchronized (pageGate) {
                if (stopped) return true;
                if (links.live() > 0) { settleGated(order, link, null); return true; } // one came in meanwhile: it carries the page
                unlinkedGated(null);
            }
        } catch (RuntimeException ignored) { /* the failure that brought us here is what the loop reports */ }
        return false;
    }

    /**
     * 16.12.2026: the meeting server cannot be reached and no channel carries the page – the pinned PCs with addresses are
     * dialed directly (home Wi-Fi, a fixed IP, a forwarded port), each failure on its own backoff (PcLinks). Before, the
     * phone only watched its channels while the server was down and stayed apart from a PC it could reach. True when one
     * now carries the page.
     * 25.12.2026: also beside the try to reach the server (reach), and while the server is there and does not list the PC;
     * which PCs are due is Known's, and with the server there a failure waits Known's steps. `late`: the server keeps the
     * phone waiting.
     */
    private boolean openDirect(boolean late) {
        if (stopped) return true;
        RelayLink current = link;
        boolean up = serves(current);
        List<String> order = order();
        standIns(order, current, up);
        for (String fp : links.toOpen(order, fp -> knownPcs.due(fp, addressesOf(fp), up, up && serverHas(current, fp), late), System.currentTimeMillis())) {
            if (stopped) return true;
            if (!up && links.used() == null && Known.near(addressesOf(fp))) progress("Connecting to " + nameOf(fp) + "…");
            knownPcs.begin(fp);
            try { openKnown(fp, up || late); }
            catch (IOException | RuntimeException error) {
                knownPcs.failed(fp);
                if (!up) links.failed(fp, System.currentTimeMillis(), front);
                continue;
            }
            if (links.used() == null) settle(order, link, null);
        }
        if (links.live() == 0) return false;
        settle(order, link, null);
        return true;
    }

    private static boolean serves(RelayLink link) { return link != null && link.serves(); }

    /**
     * 25.12.2026: a direct channel that owes the answer to a ping (Probe) has not ended yet, and what takes its place is dialed now,
     * once per question. On one of the phone's own networks only directly: a busy PC answers late, and that must not put it on
     * the tunnel. Elsewhere the phone may have left the PC's Wi-Fi: there the tunnel follows as soon as it did before. The late
     * channel stays for what still runs on it (Leaving), or ends by itself (Probe.DEAD_MS); one that answers first keeps its place.
     */
    private void standIns(List<String> order, RelayLink current, boolean up) {
        for (String fp : order) {
            PeerChannel old = links.open(fp);
            List<String> addresses = addressesOf(fp);
            if (stopped || old == null || !old.direct() || !old.late() || !Known.dialable(fp, addresses)) continue;
            boolean near = Known.near(addresses);
            if (!near && !(up && serverHas(current, fp)) || !doubted.add(old)) continue;
            try { standIn(fp, old, addresses, !near); }
            catch (IOException | RuntimeException error) {
                if (old.late() || old.isClosed()) knownPcs.failed(fp);
                continue;
            }
            settle(order, link, null);
            leaving.hold(fp, old);
        }
    }

    private void standIn(String fp, PeerChannel old, List<String> addresses, boolean tunnel) throws IOException {
        long window = tunnel ? Route.DIRECT_MS : Probe.DEAD_MS - Probe.LATE_MS, end = Door.nowMs() + window;
        List<Route.Opener> ways = new ArrayList<>();
        for (Route.Opener way : DirectPipe.openers(addresses, fp, (int) window, DirectPipe.ownNets(addresses))) ways.add(Route.keyed(way.key(), () -> needed(old, way.open())));
        try { openChannel(fp, true, ways, window, () -> Math.max(1_000, end - Door.nowMs()), null); }
        catch (IOException | RuntimeException error) {
            if (!tunnel || !old.late()) throw error;
            openChannel(fp, false, Collections.emptyList(), window, () -> PeerChannel.HANDSHAKE_MS, rowOf(paired.company));
        }
    }

    /** `pipe`, unless `old` has answered by now. */
    private static Pipe needed(PeerChannel old, Pipe pipe) throws IOException {
        if (Probe.stillLate(old::late) || old.isClosed()) return pipe;
        pipe.close();
        throw new IOException("The channel answered after all.");
    }

    /**
     * 23.12.2026: the PC that runs on this phone itself is dialed each round before anything waits for the meeting server – a
     * company without a PC opens in flight mode too. Its loopback address passes the pinned handshake like any other, a failure
     * waits its own backoff (PcLinks).
     */
    private void openHere() {
        List<String> order = order();
        for (String fp : links.toOpen(order, fp -> pinned(fp) && OnThisPhone.up(fp), System.currentTimeMillis())) {
            if (stopped) return;
            try { openChannel(fp, true); }
            catch (IOException | RuntimeException error) { links.failed(fp, System.currentTimeMillis(), front); continue; }
            if (links.used() == null) settle(order, link, null);
        }
        openBeside(order);
    }

    /**
     * 29.12.2026: what the public relays brought since the last look: a new address of a PC is dialed, or the connection made with
     * its answer is taken. It takes the place of a tunnel; a direct channel that lives stays. A failure waits for the next knock
     * (find.Pair) and holds back no other way to that PC. Also at each step of a try to reach the meeting server (reach).
     */
    private void openFound() {
        found = relays.now(lender.get());
        Found way = found;
        if (way == null) return;
        for (String fp : order()) {
            if (stopped) return;
            if (!pinned(fp) || OnThisPhone.belongs(fp)) continue;
            PeerChannel old = links.open(fp);
            boolean stands = old != null && old.direct() && !old.late() && !old.isClosed();
            way.linked(fp, stands);
            List<String> addresses = way.addresses(fp);
            Pipe pipe = way.take(fp);
            if (stands || (pipe == null && addresses.isEmpty())) {
                if (pipe != null) pipe.close();
                continue;
            }
            List<Route.Opener> ways = pipe != null ? Collections.singletonList(() -> pipe) : DirectPipe.openers(addresses, fp, DirectPipe.CONNECT_MS, DirectPipe.ownNets(addresses));
            try { openChannel(fp, true, ways, Route.DIRECT_MS, () -> PeerChannel.HANDSHAKE_MS, rowOf(paired.company)); }
            catch (IOException | RuntimeException error) {
                if (pipe != null) pipe.close();
                continue;
            }
            way.linked(fp, true);
            settle(order(), link, null);
            if (old != null) leaving.hold(fp, old);
        }
    }

    /**
     * 28.12.2026: the runtime inside this phone, in a company that lives on other PCs. The page stays where it is; beside it
     * one direct channel to 127.0.0.1 carries what works on this phone's screen, and takes the place of a tunnel to it. It is
     * dialed only once a PC carries the page: a channel that is there first would get the page itself. Also from openHere, so
     * that it does not wait for the meeting server; one that did not answer rests BESIDE_MS.
     */
    private static final long BESIDE_MS = 2_000;
    private long besideFrom;

    /** 28.12.2026: that runtime may have joined the company after this phone's list of PCs came: then the list is asked for again. */
    private void askForUnlisted() {
        Runnable ask = unlisted;
        if (ask == null || stopped || errand || links.used() == null) return;
        java.util.Map<String, Integer> missing = OnThisPhone.besides();
        missing.keySet().removeIf(this::pinned);
        if (unlistedAsks.due(missing, Door.nowMs())) ask.run();
    }

    private long untilAsked(long rest) { return links.used() == null ? rest : Math.min(rest, unlistedAsks.waitMs(Door.nowMs())); }

    private void openBeside(List<String> order) {
        askForUnlisted();
        PeerChannel now = null;
        for (String fp : order) {
            if (stopped || errand || !pinned(fp) || !OnThisPhone.isBeside(fp)) continue;
            PeerChannel old = links.open(fp), used = links.used();
            if (used != null && old != used && (old == null || !old.direct()) && Door.nowMs() >= besideFrom) {
                try {
                    openChannel(fp, true);
                    if (old != null) leaving.hold(fp, old);
                } catch (IOException | RuntimeException error) {
                    besideFrom = Door.nowMs() + BESIDE_MS;
                    status.log("the runtime inside this phone does not answer: " + error.getMessage());
                }
            }
            PeerChannel open = links.open(fp);
            if (open != null && open.direct() && !open.isClosed()) now = open;
        }
        pageLink.here(now);
    }

    /** Online at the meeting server, or running on this phone. */
    private static boolean online(RelayLink current, String fp) { return OnThisPhone.up(fp) || (current != null && current.online(fp)); }

    /** The meeting server can make the link to `fp`, and the public relays do not come first (Found.server). */
    private boolean serverHas(RelayLink current, String fp) {
        Found way = found;
        return current != null && current.online(fp) && (way == null || errand || OnThisPhone.belongs(fp) || way.server(fp));
    }

    /** The pinned PCs' fingerprints in the phone's order, then (P5) the company's unpinned devices as a fallback (PhonePairing.order). */
    private List<String> order() {
        RelayLink current = link;
        return PhonePairing.order(paired.pcs, fp -> online(current, fp),
                mates(current).keySet(), links::live, unwilling);
    }

    private String nameOf(String fp) {
        for (Pc pc : paired.pcs) if (pc.fingerprint.equals(fp)) return pc.name;
        return "a device of the company";
    }

    /** A pinned PC's key, else (P5) the key the server showed for a device of the company (checked there: Presence). */
    private byte[] keyOf(String fp) {
        for (Pc pc : paired.pcs) if (pc.fingerprint.equals(fp)) return Crypto.fromB64url(pc.publicKey);
        return mates(link).get(fp);
    }

    /** The unpinned devices of this company; a lent link shows those of the company it was made for, never this one's. */
    private Map<String, byte[]> mates(RelayLink current) { return current == null || lent ? Collections.<String, byte[]>emptyMap() : current.mates(); }

    /** One of this phone's own pinned PCs (not a device of the company the server showed, keyOf's P5 fallback). */
    private boolean pinned(String fp) {
        for (Pc pc : paired.pcs) if (pc.fingerprint.equals(fp)) return true;
        return false;
    }

    /** Taken off the list, and one of its channels may still be opening. False for a device of the company that never was on it, and for one that is back. */
    private boolean takenOff(String fp) { return dropped.contains(fp) && !pinned(fp); }

    private List<String> addressesOf(String fp) {
        for (Pc pc : paired.pcs) if (pc.fingerprint.equals(fp)) return OnThisPhone.addresses(fp, pc.addresses);
        return Collections.emptyList();
    }

    /** 08.12.2026: while the page rides the tunnel to a PC with addresses, it is tried directly on DirectAgain's steps –
     *  not only after a resume or a network change. One without an address is asked for a port on the same steps (Door). */
    private void upgrade(List<String> order, RelayLink current) {
        String fp;
        PeerChannel used;
        synchronized (links) { fp = links.usedPc(); used = links.used(); } // the reader can move the page between the two
        if (fp == null || used == null || used.direct()) { directAgain.reset(); return; }
        boolean asks = asks(fp);
        if (!asks && addressesOf(fp).isEmpty()) { directAgain.reset(); return; }
        directAgain.onTunnel(Door.nowMs());
        boolean due = directAgain.begin(Door.nowMs());
        if (asks) {
            if (due) directAgain.failed(Door.nowMs()); // the answer comes later: the next step counts from the question
            if (!door.link(fp, used, due)) return;
            settle(order, current, null); // as in tryDirect: the page's frames move first, then the tunnel leaves
            leaving.hold(fp, used);
            directAgain.reset();
            return;
        }
        if (!due) return;
        if (tryDirect(order, current)) directAgain.reset();
        else directAgain.failed(Door.nowMs());
    }

    /** Only a device without any address is asked for a port – pinned, or of the company, as a phone that joined through a PC meets
     *  the other phone – and never the one that belongs on this phone. */
    private boolean asks(String fp) { return !errand && !OnThisPhone.belongs(fp) && addressesOf(fp).isEmpty(); }

    /** The small tunnels Door keeps from the page while its question is out: a direct channel takes the place of one, or the page gets it after all.
     *  True when the page got one whose answered port is still open: upgrade() dials it in this round, and a silent device opened before that would outlast it. */
    private boolean keptBack(List<String> order) {
        boolean portFirst = false;
        for (Map.Entry<String, PeerChannel> one : door.kept().entrySet()) {
            String fp = one.getKey();
            PeerChannel tunnel = one.getValue();
            if (!order.contains(fp)) { door.release(fp); tunnel.close(); continue; } // let go meanwhile, or a pinned PC is back
            boolean linked = door.link(fp, tunnel, false);
            if (!linked && !tunnel.isClosed() && door.waiting(tunnel)) continue;
            door.release(fp);
            if (linked || links.live(fp)) leaving.hold(fp, tunnel);
            else if (tunnel.isClosed()) links.failed(fp, System.currentTimeMillis(), front);
            else { take(fp, tunnel); portFirst |= door.portOpen(tunnel); }
        }
        return portFirst;
    }

    /** F29: the page's PC, reached through the tunnel, tried directly once; true when a direct channel took its place: the
     *  page's frames move (P8: the PC answers on its newest channel), then the tunnel leaves, and closes once no call runs on it
     *  (Leaving) – closed first, it reads as a lost channel and the page reconnects and reloads. */
    private boolean tryDirect(List<String> order, RelayLink current) {
        String fp;
        PeerChannel used;
        synchronized (links) { fp = links.usedPc(); used = links.used(); }
        if (fp == null || used == null || used.direct() || addressesOf(fp).isEmpty()) return false;
        try { openChannel(fp, true); } catch (IOException | RuntimeException error) { return false; } // it stays on the tunnel
        settle(order, current, null);
        leaving.hold(fp, used);
        return true;
    }

    private void ensureLink() throws IOException {
        while (!stopped) {
            PhoneConnection other = lender.get();
            if (other != null) { other.borrowers.add(this); borrow(other.link); return; }
            RelayLink old = link;
            if (serves(old) || register(old, paired)) return;
        }
        throw new IOException("Stopped.");
    }

    /** False: the list changed during registration, or the previous link recovered only briefly. Try again with the current list. */
    private boolean register(RelayLink old, Paired with) throws IOException {
        Map<String, byte[]> pins = new LinkedHashMap<>();
        List<Pc> beside = guests;
        for (Pc pc : beside) pins.put(pc.fingerprint, Crypto.fromB64url(pc.publicKey));
        for (Pc pc : with.pcs) pins.put(pc.fingerprint, Crypto.fromB64url(pc.publicKey));
        unwilling.clear();
        long[] upAt = { 0 };
        RelayLink next = new RelayLink(seed, pins, with.company, new RelayLink.Events() { // P5: with its certificate, protocol 2 where the server offers it
            // a PC came online: a failed one is tried now, not after its backoff – a flapping one keeps its pause (PcLinks.cameOnline)
            @Override public void presence(boolean online) { if (online) links.cameOnline(); nudge(); tell(online); }
            @Override public void down(String reason) {
                long at = upAt[0];
                status.log("meeting-server link ended " + (at > 0 ? (System.currentTimeMillis() - at) + " ms after it registered" : "before it registered") + ": " + Ended.kind(reason));
                nudge();
            }
            @Override public void limit(long at) { sawLimit(at); }
            @Override public void limited(String why) { status.log("a tunnel opens as a limited one, for small messages only (" + why + ")"); }
        });
        progress("Reaching the meeting server…"); // a page that a direct channel carries stays connected
        if (!reach(next, old, with)) return serves(old);
        upAt[0] = System.currentTimeMillis();
        boolean borrowed = lent, current;
        synchronized (lock) {
            current = registersAs(with, paired) && beside == guests;
            if (current) { link = next; lent = false; }
        }
        if (!current) { next.close(); return false; }
        if (old != null && !borrowed) old.kill(); // 25.12.2026: late until now; the server let go of it when the new one registered, and a dead one never hears that
        knownPcs.linked();
        tell(true);
        return true;
    }

    /** The borrowers look at this link now; `online`: a PC that failed for them is tried again too. */
    private void tell(boolean online) {
        borrowers.removeIf(one -> one.stopped);
        for (PhoneConnection one : borrowers) { if (online) one.links.cameOnline(); one.nudge(); }
    }

    /**
     * 25.12.2026, same Wi-Fi first: a try to reach the meeting server takes up to 40 s (a name that does not resolve, a server
     * that is off), and the PC beside the phone waited it out. The try now runs on a thread of its own; this loop, the only
     * one that opens a channel, goes on watching its channels and dials the known PCs meanwhile (openDirect).
     * `old`: the link so far (null: none). When it was only late and answers before `next` registered, it stays: then false.
     * Also false when the PCs are no longer those of `with`, which `next` registers: it is closed, not waited for.
     * The PC on this phone itself may come up only now: it is dialed here too (openHere).
     */
    private boolean reach(RelayLink next, RelayLink old, Paired with) throws IOException {
        next.beside(old);
        Exception[] failure = { null };
        java.util.concurrent.CountDownLatch ended = new java.util.concurrent.CountDownLatch(1);
        Thread reaching = new Thread(() -> {
            try { next.connect(with.relay); }
            catch (IOException | RuntimeException error) { failure[0] = error; }
            finally { ended.countDown(); nudge(); }
        }, "phone-link-reach");
        reaching.setDaemon(true);
        reaching.start();
        for (long since = Door.nowMs(); ended.getCount() > 0; watch()) {
            if (serves(old) && next.takeBack()) return false;
            if (!registersAs(with, paired)) { if (!next.takeBack()) next.close(); return false; }
            openHere();
            openFound();
            long left = attempt > 0 ? 0 : since + Known.SERVER_MS - Door.nowMs();
            openDirect(left <= 0);
            if (stopped) { next.close(); throw new IOException("Stopped."); }
            if (ended.getCount() > 0) pause(Math.min(old != null && old.isUp() ? 250 : left > 0 ? left : CHECK_MS, links.nextRetry(System.currentTimeMillis())));
        }
        if (failure[0] != null && serves(old)) return false;
        if (failure[0] instanceof IOException) throw (IOException) failure[0];
        if (failure[0] != null) throw (RuntimeException) failure[0];
        return true;
    }

    private void borrow(RelayLink theirs) throws IOException {
        if (theirs == null || !theirs.isUp()) throw new IOException("The phone's own meeting-server link is not up.");
        if (theirs == link) return;
        RelayLink own = lent ? null : link;
        synchronized (lock) { link = theirs; lent = true; }
        if (own != null) own.close();
    }

    /** Ends the meeting-server link, unless it is another connection's. */
    private void endLink() {
        RelayLink current;
        synchronized (lock) { current = lent ? null : link; }
        if (current != null) current.close();
    }

    /** A channel to `fp`: straight to one of its addresses when one answers, else (unless `directOnly`) through the tunnel. */
    private void openChannel(String fp, boolean directOnly) throws IOException {
        List<String> addresses = !directOnly && knownPcs.missed(fp) ? Collections.emptyList() : addressesOf(fp); // dialed a moment ago
        openChannel(fp, directOnly, DirectPipe.openers(addresses, fp, directOnly ? DirectPipe.UPGRADE_ANSWER_MS : DirectPipe.CONNECT_MS, DirectPipe.ownNets(addresses)),
                directOnly ? Route.UPGRADE_MS : Route.DIRECT_MS, () -> PeerChannel.HANDSHAKE_MS, rowOf(paired.company));
    }

    /** A direct channel to `fp` without the meeting server's word (openDirect); `patient`: nothing else could carry the page, so a busy PC gets
     *  the time an upgrade gives it. The hello is the plain one: a PC that has not heard of this phone hears of it through the tunnel. */
    private void openKnown(String fp, boolean patient) throws IOException {
        List<String> addresses = addressesOf(fp);
        openChannel(fp, true, DirectPipe.openers(addresses, fp, patient ? DirectPipe.UPGRADE_ANSWER_MS : DirectPipe.CONNECT_MS, DirectPipe.ownNets(addresses)),
                patient ? Route.UPGRADE_MS : Route.DIRECT_MS, () -> PeerChannel.HANDSHAKE_MS, null);
    }

    private static Map<String, Object> rowOf(Membership company) { return company == null ? null : company.row; }

    /** A channel to the port that `fp` opened on this phone's question (Door), or none: socket and handshake have `withinMs` together. */
    private void openAsked(String fp, List<String> addresses, long withinMs) throws IOException {
        long end = Door.nowMs() + withinMs;
        openChannel(fp, true, Door.openers(addresses, fp, withinMs), withinMs, () -> Math.max(1, Math.min(Door.handshakeMs, end - Door.nowMs())), rowOf(paired.company));
    }

    /** `windowMs`: how long the ways in `direct` get for a socket; `welcomeMs`: how long the device then gets for the handshake; `row`: this
     *  phone's signed row in the hello (P5), so a PC that has not heard of this phone takes it; null: none. */
    private void openChannel(String fp, boolean directOnly, List<Route.Opener> direct, long windowMs, java.util.function.LongSupplier welcomeMs, Map<String, Object> row) throws IOException {
        byte[] pcPub = keyOf(fp);
        if (pcPub == null) throw new IOException("That PC is not one of yours.");
        RelayLink relay = link;
        Pipe[] byServer = { null };
        boolean[] server = { false }; // the meeting server made this channel: a tunnel, or only the introduction to a direct one
        Route.Opener tunnel = directOnly ? null : () -> byServer[0] = relay.open(fp);
        PeerChannel[] holder = new PeerChannel[1];
        LeaveHeard answer = new LeaveHeard();
        // 2.1.121: the PC may call the moment the handshake stands, before this thread has the channel. Such a call was dropped
        // and waited out its whole time there; now it waits here until the channel is known (the PC's own channel.ts keeps a backlog).
        java.util.concurrent.CountDownLatch known = new java.util.concurrent.CountDownLatch(1);
        long[] openedAt = { 0 };
        boolean[] serves = { false };
        boolean ours = pinned(fp); // a device of the company that was never on the list is heard as before
        PeerChannel.Listener listener = new PeerChannel.Listener() {
            @Override public void message(Map<String, Object> message) {
                try { known.await(); } catch (InterruptedException error) { Thread.currentThread().interrupt(); }
                PeerChannel current = holder[0];
                if ((ours || dropped.contains(fp)) && !pinned(fp)) { // not heard from the moment it is off the list
                    if (current != null) current.close(); // it missed a frame: should the PC be back a moment later, it starts anew
                    return;
                }
                if (enrol.heard(current, message)) { nudge(); return; } // P5: the PC's answer to {t:'enrol'}, applied on the loop thread
                if (pinned(fp)) LeaveHeard.others(message, current, others);
                Offers asking = offers;
                if (asking != null && asking.heard(current, message, paired)) { nudge(); return; }
                java.util.function.Consumer<Runnable> heardBy = left;
                if (heardLeft(message, heardBy != null && (pinned(fp) || LeaveHeard.carried(message.get("left"), paired.pcs, Crypto.ed25519Public(seed)))
                        ? () -> heardBy.accept(answer) : null)) return; // 21.12.2026: the PC closes next; MainActivity forgets the company here – an unpinned mate's bare one never counts
                if ("removed".equals(message.get("t"))) {
                    Runnable gone = removed, out = letGo;
                    if (!pinned(fp)) return;
                    if (gone != null) gone.run();
                    if (out != null && Boolean.TRUE.equals(message.get("gone"))) out.run();
                    return;
                }
                PhoneFloor heard = PhoneFloor.heard(message, fp, nameOf(fp));
                if (heard != null) { floor = heard; say(heard.text(), false); return; } // the PC closes next: this app is older than it links with
                if (current == null) return;
                Runnable first = serves[0] ? null : served;
                serves[0] = true;
                if (first != null) first.run();
                pageLink.fromPc(current, message); // P8: the one frame set
            }
            @Override public void closed() { channelEnded(fp, holder[0], openedAt[0]); }
        };
        PeerChannel next;
        try {
            next = Route.open(direct, windowMs, tunnel,
                    (pipe) -> {
                        server[0] = pipe == byServer[0];
                        return PeerChannel.connect(pipe, seed, paired.deviceId, pcPub, listener, row, welcomeMs.getAsLong());
                    });
            openedAt[0] = System.currentTimeMillis();
            // First on every supported channel, before even an answer to a PC that spoke during the handshake.
            if (next.peerProtocol() >= PeerChannel.PROTOCOL) {
                try { next.send(Json.map("t", "callRun", "run", CALL_RUN)); }
                catch (RuntimeException error) { next.close(); throw error; }
            }
            holder[0] = next;
            answer.opened(next);
        } finally { known.countDown(); }
        if (next.isClosed()) throw new IOException(nameOf(fp) + " closed the connection."); // waits its backoff, never a tight loop
        if (next.peerProtocol() < PeerChannel.PROTOCOL) { next.close(); floor = PhoneFloor.pcOld(fp, nameOf(fp)); throw new IOException(floor.text()); } // P8: no frames there
        if (next.small() && links.used() == null && asks(fp) && door.keep(fp, next)) return; // the page would use it up: the question goes first (keptBack)
        take(fp, next);
        Found way = found;
        String without = !server[0] || errand || way == null ? null : way.without(fp);
        if (without != null) status.log("server-used, " + without);
    }

    /** The channel serves from now on; what it asks for itself follows. One to a PC that was taken off the list while it opened ends here. */
    private void take(String fp, PeerChannel next) {
        boolean off;
        synchronized (lock) { // atomic with update(): if it is taken off later, cut() can find the channel
            off = takenOff(fp);
            if (!off) adopt(fp, next);
        }
        if (off) { next.close(); return; }
        if (next.isClosed()) pageLink.channelClosed(next);
        else enrol.opened(next, paired.company != null || enrolled == null); // nobody to store the answer (LeaveTeller): the company's own link asks
        askForOffers(fp);
    }

    /** The pinned PCs' open channels (all, or one PC's) are asked what they offer; a device the phone does not pin never is. */
    private void askForOffers(String... only) {
        Offers asking = offers;
        if (asking == null) return;
        List<PeerChannel> due = new ArrayList<>();
        for (Pc pc : paired.pcs) {
            PeerChannel open = only.length == 0 || only[0].equals(pc.fingerprint) ? links.open(pc.fingerprint) : null;
            if (open != null) due.add(open);
        }
        asking.due(due);
    }

    /** A channel to `fp` is kept from now on (the loop's openChannel; host tests set one up the same way). */
    void adopt(String fp, PeerChannel channel) {
        synchronized (lock) { links.put(fp, channel, System.currentTimeMillis(), channel.peerProtocol()); } // the PC's protocol decides whether it is behind (PcLinks.pick)
    }

    /** The loop's settle() with the current pairing, for host tests that drive the page's channel without the loop. */
    void settleNow() { settle(order(), link, null); }

    /** `channel` to `fp` ended (its listener, on whatever thread ended it): logged, counted, its calls answered, the loop woken. */
    void channelEnded(String fp, PeerChannel channel, long openedAt) {
        if (channel != null) status.log("channel to " + nameOf(fp) + " ended " + (System.currentTimeMillis() - openedAt) + " ms after its handshake, " + (channel.direct() ? "direct" : "tunnel") + ": " + channel.why());
        if (channel != null) leaving.ended(channel);
        if (channel != null) links.ended(fp, channel, System.currentTimeMillis()); // one that dies within 5 s of opening waits (PcLinks)
        if (channel != null) pageLink.channelClosed(channel);
        if (channel != null && knownPcs.ended(fp, channel.direct(), System.currentTimeMillis() - openedAt)) directAgain.stood();
        synchronized (pageGate) {
            // The loop may be waiting for another PC's welcome. Move the page now, but never undo a newer choice.
            if (!stopped && shown != null && shown.lost()) {
                if (links.live() > 0) settleGated(order(), link, null);
                else unlinkedGated(null);
            }
        }
        nudge();
    }

    private void pause(long ms) {
        synchronized (lock) {
            if (!wake && !stopped) try { lock.wait(Math.max(1, ms)); } catch (InterruptedException error) { Thread.currentThread().interrupt(); }
            wake = false;
        }
    }

    /** Only the two local update instructions belong on the page, never a transport error. */
    public String connectionHint() {
        String text = lastStatus;
        return RelayLink.UPDATE_DEVICES.equals(text) || RelayLink.UPDATE_SERVER.equals(text) ? text : null;
    }

    private volatile String lastStatus = "";
    private volatile boolean lastConnected;
    private void say(String text, boolean connected) {
        if (stopped || text.equals(lastStatus)) return; // a stopped link (company switch, forget) never speaks over the next one
        lastStatus = text;
        lastConnected = connected;
        status.changed(text, connected);
    }

    /** Floor hint 0.3.29: why a PC of the company gave this app no channel (this app or that PC is too old), or null. */
    public PhoneFloor floor() { return floor; }

    /** When the meeting server's daily limit was seen (0: not, or a full tunnel or a direct way for the page since) – kept across its links. */
    private volatile long limitSeen;

    /**
     * Konrad #1425: while the meeting server's daily limit holds for this phone, when it ends at the latest (the next 00:00
     * UTC after it was seen, RelayLink.limitEnds; a server restart ends it sooner); 0 otherwise. The page's 'status' carries it.
     */
    public long limitUntil() { return limitUntil(limitSeen, System.currentTimeMillis()); }

    static long limitUntil(long seenAt, long now) {
        if (seenAt <= 0) return 0;
        long until = RelayLink.limitEnds(seenAt);
        return until > now ? until : 0;
    }

    /**
     * The limit seen or ended: the last line goes out once more, so the page's status learns the new end. 25.12.2026: a page
     * on a direct channel has none – its PC is reached without the meeting server –, also when a tunnel to another PC meets it
     * (a page that has to go back to a tunnel hears of the limit when that one opens).
     */
    void sawLimit(long at) {
        long before = limitUntil();
        PeerChannel page = links.used();
        limitSeen = page != null && page.direct() ? 0 : at;
        if (limitUntil() != before && !stopped && !lastStatus.isEmpty()) status.changed(lastStatus, lastConnected);
    }

    /** This phone's own fingerprint. */
    public String self() { return Crypto.fingerprint(Crypto.ed25519Public(seed)); }

    /** The mark of this pairing for the page (24.12.2026, UiFiles): every pairing makes a new device key, so another pairing has
     *  another mark. One way from the key's public half under a name of its own – no name, no fingerprint, no key can be read from it. */
    String mark() { return mark(Crypto.ed25519Public(seed)); }

    static String mark(byte[] devicePublic) {
        return Crypto.hex(Crypto.sha256(Crypto.utf8("autark-pairing|" + Crypto.b64url(devicePublic)))).substring(0, 32);
    }

}
