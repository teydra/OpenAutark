// Owns: this phone's one connection to Autark's meeting server (services/remote-relay) – registration with the phone's
// own device key and the PCs it pins (B-078: every PC of the company it belongs to, in the order the app keeps them);
// identity-sync P5: with protocol 2 when the server offers it (`max` ≥ 2) and the phone has its company certificate, so
// the server shows it every device of its company (Presence: pinned PCs and those "mates", each checked) –, presence,
// finding the devices of a company by a code (a Company ID or My ID, each entry's certificate checked – Proofs – and only
// those of the company meant: PairTarget) or a wake helper by its key, sealed pairing requests and tunnels it opens –
// mirroring the PC side (rendezvous/relay-client.ts). B-084: every frame counts as traffic (the server's pings too); a
// connection silent for 65 s ends, probe() asks one whether it still lives (Probe: late after 2 s, ended after 5 s), and a dead
// one is killed. 25.12.2026: a connect beside a late link can be taken back until its registration went out (takeBack).
// identity-sync P1 (30.11.2026): the server's text beat (with every 30 s ping) is echoed – inbound data that keeps its host awake.
// My ID: the same connection over a Pipe, with the person's own key and no company. RelayPeers handles its pins and incoming tunnels.
// Never: trusts a box key its PC's device key did not sign, or – for a company – accepts tunnels or makes this phone findable.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;

public final class RelayLink implements WebSocketClient.Listener {
    public interface Events {
        /** A PC this phone pins came online (true) or left (false) at the server. */
        void presence(boolean online);
        /** The server connection ended. */
        void down(String reason);
        /**
         * Konrad #1425: the server's daily tunnel budget was seen used up at `at` (a signalling tunnel only, a refused
         * request or a tunnel it closed with 'quota'), or – 0 – a full tunnel opened again.
         */
        default void limit(long at) {}
        /** The tunnel that opens now is a limited one: small messages, enough to agree on a direct way. `why`: Ended.server. */
        default void limited(String why) {}
    }

    /** My ID: what its connection asks and hears, all on the thread its pipe speaks on. */
    public interface Person extends Events {
        /** Whom this device wants to meet (fingerprint → raw key), asked again at every challenge. */
        Map<String, byte[]> pins();
        /** Requests are counted over all connections of the person. */
        int ref();
        /** The server took the registration. */
        void ready();
        /** One of those devices opened a tunnel to this one; it speaks first. */
        void incoming(Pipe tunnel);
        /** Joining: `ask`, `say`, `end` and `full` as the server says them, and `asked` before whoever waits for it hears of it (person/ServerTalks). */
        default void talks(Map<String, Object> frame) {}
    }

    private static final long DAY_MS = 86_400_000L;

    /** When a daily limit seen at `seenAt` ends at the latest: the server counts per UTC day, so the next 00:00 UTC (a restart of it ends it sooner). */
    public static long limitEnds(long seenAt) { return (Math.floorDiv(seenAt, DAY_MS) + 1) * DAY_MS; }

    /** The words for the limit, its end in this phone's time (shared/model/relay.ts relayLimitText says the same on the page). */
    public static String limitText(long until) {
        String at = java.time.Instant.ofEpochMilli(until).atZone(java.time.ZoneId.systemDefault()) // API 26 has no LocalTime.ofInstant
                .format(java.time.format.DateTimeFormatter.ofPattern("HH:mm"));
        return "The meeting server's daily limit is used up. Through it, this works normally again by " + at + " at the latest.";
    }

    public static final String PAIR_INFO = "wf-relay-pair-v1";
    public static final String TUNNEL_INFO = "wf-relay-tunnel-v1";
    private static final long WATCHDOG_MS = 65_000;
    /** One daemon thread for every one-shot check of the relay package (a probe's answer, a stream's first bytes). */
    static final ScheduledExecutorService LATER = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread thread = new Thread(task, "autark-relay-later");
        thread.setDaemon(true);
        return thread;
    });

    public static final class Found {
        public final String fingerprint;
        public final byte[] publicKey;
        public final String box;
        /** Its company certificate, which proves the code it was found under (null: a wake helper found by its key, findKey). */
        public final Proofs.Cert cert;
        Found(String fingerprint, byte[] publicKey, String box, Proofs.Cert cert) { this.fingerprint = fingerprint; this.publicKey = publicKey; this.box = box; this.cert = cert; }
    }

    /** The meeting server answers, but wants fewer requests: this connection stands, only a rest helps. */
    static final class Busy extends IOException { Busy(String message) { super(message); } }

    /** An answer somebody waits for; `wants`: the only kind that counts beside an error (null: any). */
    private static final class Asked extends CompletableFuture<Map<String, Object>> {
        final String wants;
        Asked(String wants) { this.wants = wants; }
    }

    private final DeviceKey key;
    private final byte[] publicKey;
    /** The pinned PCs and (P5, protocol 2) the other devices of the company online now, with their box keys. */
    private final Presence presence;
    /** P5: this phone's certificate and numbers for a protocol-2 hello (null: protocol 1 only). */
    private final Membership company;
    private final Events events;
    private final byte[][] box;
    private final String boxPub;
    private final Map<Integer, Asked> pending = new ConcurrentHashMap<>();
    private final Map<Integer, Tunnel> tunnels = new ConcurrentHashMap<>();
    private final AtomicInteger nextRef = new AtomicInteger(1);
    private final CompletableFuture<Boolean> ready = new CompletableFuture<>();
    private volatile WebSocketClient socket;
    private volatile boolean down;
    private final RelayPeers peers;
    /** My ID alone: the pipe and its listener, on the pipe's thread. */
    private final Pipe line;
    private final Person person;
    private volatile Probe probe;
    /** The link this one is to replace (beside), and whether the registration went out or never will (takeBack): whichever came first. */
    private volatile RelayLink old;
    private boolean registering, takenBack;

    /** `pins`: fingerprint → key of the PCs this phone belongs to (empty while pairing: nothing pinned). */
    public RelayLink(byte[] seed, Map<String, byte[]> pins, Events events) { this(seed, pins, null, events); }

    /** With `company` (P5): a server of protocol 2 gets the certificate in the hello and shows this phone every device of its company. */
    public RelayLink(byte[] seed, Map<String, byte[]> pins, Membership company, Events events) {
        this.key = DeviceKey.of(seed);
        this.publicKey = key.pub();
        this.company = company;
        this.presence = new Presence(pins, company == null ? null : company.companyPub);
        this.events = events;
        this.box = Crypto.x25519Pair();
        this.boxPub = Crypto.b64url(box[1]);
        this.line = null;
        this.person = null;
        this.peers = new RelayPeers(presence, events, this::isUp, this::sendJson, this::tunnel);
    }

    /** My ID: over `line`, which is open and not listened to yet; `box` stays the same over all connections of the person. */
    public RelayLink(DeviceKey key, byte[][] box, Pipe line, Person person) {
        this.key = key;
        this.publicKey = key.pub();
        this.company = null;
        this.presence = new Presence(java.util.Collections.emptyMap(), null);
        this.events = person;
        this.box = box;
        this.boxPub = Crypto.b64url(box[1]);
        this.line = line;
        this.person = person;
        this.peers = new RelayPeers(presence, events, this::isUp, this::sendJson, this::tunnel);
        line.listen(new Pipe.Listener() {
            @Override public void message(byte[] data, boolean text) {
                if (down) return;
                try { if (text) text(new String(data, java.nio.charset.StandardCharsets.UTF_8)); else binary(data); }
                catch (RuntimeException notNow) { close(); } // the record cannot be read, or its key is let go: the next connection begins anew
            }
            @Override public void closed() { RelayLink.this.closed("closed"); }
        });
    }

    /** Connects and registers; returns once the server said ready. */
    public void connect(String url) throws IOException {
        WebSocketClient.connect(url, this);
        try { ready.get(15, TimeUnit.SECONDS); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); close(); throw new IOException("Interrupted"); }
        catch (ExecutionException | TimeoutException error) { close(); throw new IOException("The meeting server did not register this phone."); }
    }

    /** 24.12.2026: known before the first frame is read. The server's challenge comes at once; on a busy phone it was read before connect() had the socket, the hello was lost, and the registration ran out after 15 s. */
    @Override public void opened(WebSocketClient ws) {
        probe = new Probe(ws);
        socket = ws;
        if (down) ws.kill(); // closed while the socket was being made
    }

    public boolean isUp() { return !down && ready.isDone(); }

    /** Up, but the answer to a ping is owed (Probe): another link may be opened beside it. */
    boolean late() {
        if (line != null) return !down && line.late();
        Probe asked = probe;
        return !down && asked != null && asked.late();
    }

    /** Up, and no answer is late. */
    boolean serves() { return isUp() && !late(); }

    /** This link is made while `late` is: it registers only if that one still owes its answer then, for the server ends the older of a phone's two links. */
    void beside(RelayLink late) { old = late; }

    /** Closes a link that did not register yet (true); once it did, this one counts. */
    boolean takeBack() {
        synchronized (this) {
            if (registering) return false;
            takenBack = true;
        }
        close();
        return true;
    }

    private boolean registers() {
        RelayLink before = old;
        old = null;
        boolean needed = before == null || Probe.stillLate(before::late) || !before.isUp();
        synchronized (this) {
            registering = needed && !takenBack;
            return registering;
        }
    }

    /** True when the server reported the pinned PC (or device of the company) `fp` online. */
    public boolean online(String fp) { return presence.online(fp); }

    /** P5: the unpinned devices of the company online now (fingerprint → raw key, in the order they came; empty under protocol 1). */
    public Map<String, byte[]> mates() { return presence.mates(); }

    /** Ends the connection when nothing arrived for 65 s (the server pings every 30 s). */
    public void checkAlive() {
        if (line != null) { line.checkAlive(); return; }
        WebSocketClient ws = socket;
        if (!down && ws != null && System.currentTimeMillis() - ws.lastFrameAt() > WATCHDOG_MS) ws.kill();
    }

    /** Pings the server now; the link ends when nothing at all arrives for as long as Probe allows. */
    public void probe() {
        if (line != null) { line.probe(); return; }
        Probe asked = probe;
        if (!down && asked != null) asked.ask();
    }

    /** Ends the connection at once, also while a write is stuck in it. */
    void kill() {
        WebSocketClient ws = socket;
        if (ws != null) ws.kill();
    }

    public void close() {
        if (line != null) { line.close(); closed("closed"); return; }
        WebSocketClient ws = socket;
        if (ws != null) ws.close();
        else closed("closed");
    }

    // ------------------------------------------------------------------ requests

    /** The devices that accept requests under this code (a Company ID or My ID, P5): box signed by the device's key, its
     *  certificate signed by the company key for that key and proving the code (Proofs.proves) – entries without one are
     *  devices from before and skipped; for a My ID that person's own devices come before the CEOs' devices answering for it.
     *  With the company's key only that company's devices count, whatever else has these digits; digits that several
     *  companies have ask for the key (a server from before several sends their devices together). */
    public List<Found> find(PairTarget target) throws IOException {
        Map<String, Object> query = Json.map("t", "find", "id", target.digits);
        if (target.companyKey != null) query.put("company", target.companyKey);
        Map<String, Object> reply = ask(query, 10_000);
        boolean several = Boolean.TRUE.equals(reply.get("several"));
        String company = target.companyKey;
        List<Found> own = new ArrayList<>(), others = new ArrayList<>();
        for (Map<String, Object> entry : entries(reply)) {
            byte[] key = signedKey(entry);
            Proofs.Cert cert = Proofs.proves(entry, Json.str(entry, "pub"), target.digits);
            if (cert == null) continue;
            if (company == null) company = cert.company;
            if (!company.equals(cert.company)) { several = true; continue; }
            long as = Proofs.n(entry.get("as"));
            (as == 0 || as == cert.user ? own : others).add(new Found(Crypto.fingerprint(key), key, Json.str(entry, "box"), cert));
        }
        if (several && target.companyKey == null) throw new IOException(PairTarget.SEVERAL);
        own.addAll(others);
        return own;
    }

    /** The device with exactly this key, waiting under its own key's Remote ID – a closed PC's wake helper (relay/Wake; it
     *  registers without a certificate) – or null when it is not there. */
    public Found findKey(byte[] key) throws IOException {
        String fp = Crypto.fingerprint(key);
        for (Map<String, Object> entry : entries(ask(Json.map("t", "find", "id", Crypto.remoteId(fp), "fp", fp), 10_000))) if (java.util.Arrays.equals(signedKey(entry), key)) return new Found(fp, key, Json.str(entry, "box"), null);
        return null;
    }

    /** A find's entries (at most 4) whose box their own key signed. */
    private static List<Map<String, Object>> entries(Map<String, Object> reply) {
        Object entries = reply.get("entries");
        List<Map<String, Object>> out = new ArrayList<>();
        if (entries instanceof List) for (Object item : (List<?>) entries) if (item instanceof Map && out.size() < 4 && signedKey(cast(item)) != null) out.add(cast(item));
        return out;
    }

    /** The raw key of a find entry whose box that key signed, else null. */
    private static byte[] signedKey(Map<String, Object> entry) {
        String pub = Json.str(entry, "pub");
        byte[] key;
        try { key = pub == null || pub.length() > 64 ? null : Crypto.fromB64url(pub); } catch (IllegalArgumentException error) { return null; }
        return key != null && key.length == 32 && boxSigned(key, Json.str(entry, "box"), Json.str(entry, "boxSig")) ? key : null;
    }

    /** One sealed message to a device found by its code and its opened reply. */
    public Map<String, Object> request(Found pc, Object body, long timeoutMs) throws IOException {
        byte[][] eph = Crypto.x25519Pair();
        byte[] boxRaw = Crypto.fromB64url(pc.box);
        byte[] shared;
        try { shared = Crypto.x25519(eph[0], boxRaw); } catch (IllegalArgumentException weak) { throw new IOException("The other device's key cannot be used.", weak); }
        byte[] okm = Crypto.hkdf(shared, Crypto.concat(eph[1], boxRaw), PAIR_INFO, 64);
        byte[] toOwner = java.util.Arrays.copyOfRange(okm, 0, 32);
        byte[] toOpener = java.util.Arrays.copyOfRange(okm, 32, 64);
        String sealed = Crypto.b64url(Crypto.seal(toOwner, 0, Crypto.utf8(Json.write(body))));
        Map<String, Object> reply = ask(Json.map("t", "pair", "to", pc.fingerprint, "e", Crypto.b64url(eph[1]), "c", sealed), timeoutMs);
        if (reply.get("error") instanceof String) throw new IOException(refusal(String.valueOf(reply.get("error"))));
        String c = Json.str(reply, "c");
        try {
            byte[] raw = c == null ? null : Crypto.fromB64url(c);
            byte[] plain = raw == null ? null : Crypto.open(toOpener, 0, raw, 0, raw.length);
            if (plain != null) return Json.object(new String(plain, java.nio.charset.StandardCharsets.UTF_8));
        } catch (IllegalArgumentException unreadable) { /* the same answer for the person */ }
        throw new IOException("The reply could not be opened.");
    }

    /** A tunnel to the pinned PC (or device of the company) `fp`; the opener's ephemeral key is signed with this phone's device key. */
    public Tunnel open(String fp) throws IOException {
        RelayPeers.Opening opening = peers.opening(fp, key);
        if (opening == null) throw new IOException("This device is not online at the meeting server.");
        Tunnel tunnel = opening.opened(ask(opening.frame, 10_000));
        if (tunnel == null) throw new IOException("The meeting server did not open a tunnel.");
        return tunnel;
    }

    /** The same without waiting (My ID): completes with the tunnel, or with an error or null when there is none; cancelled, it counts no more. */
    public CompletableFuture<Map<String, Object>> open(String fp, java.util.function.Consumer<Pipe> then) {
        RelayPeers.Opening opening = peers.opening(fp, key);
        if (opening == null) { then.accept(null); return null; }
        Asked asked = asked(opening.frame, "opened");
        asked.whenComplete((reply, error) -> then.accept(error != null || "error".equals(reply.get("t")) ? null : opening.opened(reply)));
        return asked;
    }

    private Tunnel tunnel(int tid, String fp, byte[] sendKey, byte[] receiveKey, boolean small) {
        Tunnel tunnel = new Tunnel(tid, fp, new Tunnel.Link() {
            @Override public boolean down() { return RelayLink.this.down; }
            @Override public void send(byte[] frame) {
                if (line != null) {
                    if (!line.full()) { line.sendBinary(frame); return; }
                    Tunnel slow = tunnels.get(tid); // the server takes less than is said: this tunnel goes, the connection stays
                    if (slow != null) slow.close();
                    return;
                }
                WebSocketClient ws = socket;
                try { if (ws != null) ws.sendBinary(frame); } catch (IOException error) { ws.kill(); }
            }
            @Override public void close(int id) {
                tunnels.remove(id);
                sendJson(Json.map("t", "close", "tid", id));
            }
        }, sendKey, receiveKey, person != null);
        tunnel.small = small; // The server can reserve it for signalling only (quota or off).
        tunnels.put(tunnel.tid, tunnel);
        if (down) { tunnels.remove(tid, tunnel); return null; } // closed() may have ended the others just before
        return tunnel;
    }

    /** `take` or `have`: whose number it is, and the chain that leads to this device. Cancel it when the answer takes too long. */
    public CompletableFuture<Map<String, Object>> number(String command, Map<String, Object> proof) { return asked(Json.map("t", command, "person", proof), "number"); }

    /** My ID: which devices have this number. Nothing in the answer is checked yet (person/Found). Cancel it as above. */
    public CompletableFuture<Map<String, Object>> findPerson(String digits) { return asked(Json.map("t", "find", "id", digits), "found"); }

    /** My ID: a sealed request to a device `findPerson` named. `scanned`: this device read its code, so it needs none of the few places. */
    public CompletableFuture<Map<String, Object>> askPerson(String to, String e, String c, boolean scanned) {
        Map<String, Object> frame = Json.map("t", "ask", "to", to, "e", e, "c", c);
        if (scanned) frame.put("scanned", true);
        return asked(frame, "asked");
    }

    /** A word of such an exchange, or its end. */
    public void talk(Map<String, Object> frame) { sendJson(frame); }

    /** Whom this device wants to meet from now on, and whether the server may show it to somebody who types the number. */
    public void peers(Map<String, byte[]> pins, boolean findable) { peers.update(pins, findable, tunnels.values()); }

    /** Says it and waits for nothing; it ends with an error when the connection does. */
    private Asked asked(Map<String, Object> frame, String wants) {
        Asked asked = new Asked(wants);
        if (!isUp()) { asked.completeExceptionally(new IOException("The meeting server is not connected.")); return asked; }
        int ref = person != null ? person.ref() : nextRef.getAndIncrement();
        pending.put(ref, asked);
        asked.whenComplete((reply, error) -> pending.remove(ref));
        if (down) { asked.completeExceptionally(new IOException("closed")); return asked; }
        frame.put("ref", ref);
        sendJson(frame);
        return asked;
    }

    private Map<String, Object> ask(Map<String, Object> frame, long timeoutMs) throws IOException {
        if (!isUp()) throw new IOException("The meeting server is not connected.");
        Asked future = asked(frame, null);
        try {
            Map<String, Object> reply = future.get(timeoutMs, TimeUnit.MILLISECONDS);
            if ("error".equals(reply.get("t"))) {
                String code = String.valueOf(reply.get("code"));
                if ("quota".equals(code)) events.limit(System.currentTimeMillis());
                throw "rate_limited".equals(code) ? new Busy(refusal(code)) : new IOException(refusal(code));
            }
            return reply;
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            future.cancel(false);
            throw new IOException("Interrupted");
        } catch (ExecutionException error) {
            throw new IOException("The meeting server connection ended.");
        } catch (TimeoutException error) {
            future.cancel(false); // forgets the request
            throw new IOException("No answer in time. The device may be switched off or Autark is not running on it. Try again, or open Autark on another device of the company.");
        }
    }

    /** What a person reads when the meeting server refuses a request (25.11.2026): the code in words, never raw. */
    static String refusal(String code) {
        if ("unavailable".equals(code) || "offline".equals(code) || "not-found".equals(code))
            return "This device is not online right now. Try again in a moment, or open Autark on another device of the company.";
        if ("quota".equals(code)) return limitText(limitEnds(System.currentTimeMillis())); // Konrad #1425: the reason and its end, never "(quota)"
        return "The meeting server could not complete this" + (code != null && code.matches("[a-z]{1,12}([-_][a-z]{1,12})?") ? " (" + code + ")" : "") + ". Try again in a moment.";
    }

    private void sendJson(Map<String, Object> frame) {
        if (line != null) { if (!down) line.sendText(Json.write(frame)); return; }
        WebSocketClient ws = socket;
        if (ws == null) return;
        try { ws.sendText(Json.write(frame)); } catch (IOException error) { ws.kill(); }
    }

    // ------------------------------------------------------------------ frames from the server

    @Override public void text(String text) {
        Map<String, Object> frame;
        try { frame = Json.object(text); } catch (IllegalArgumentException error) { return; }
        String type = Json.str(frame, "t");
        if (type == null) return;
        switch (type) {
            case "challenge": {
                String n = Json.str(frame, "n");
                if (n == null || n.length() > 64) { close(); return; }
                if (person != null) {
                    if (!Double.valueOf(1).equals(frame.get("numbers"))) { close(); return; } // it gives out no numbers: it hears neither the key nor whom it knows
                    peers.challenge(person);
                }
                if (registers()) sendJson(hello(n, Proofs.n(frame.get("max")) >= 2));
                else close();
                return;
            }
            case "ready": {
                if (person != null) { ready.complete(true); peers.announce(); person.ready(); }
                Object online = frame.get("online");
                if (online instanceof List) for (Object entry : (List<?>) online) if (entry instanceof Map) seen(cast(entry));
                ready.complete(true);
                return;
            }
            case "presence":
                if (Boolean.TRUE.equals(frame.get("online"))) seen(frame);
                else if (presence.gone(Json.str(frame, "fp"))) events.presence(false);
                return;
            case "closed": {
                if ("quota".equals(frame.get("code"))) events.limit(System.currentTimeMillis());
                Tunnel tunnel = tunnels.remove((int) Json.num(frame, "tid", -1));
                if (tunnel != null) tunnel.ended(Ended.server(Json.str(frame, "code")));
                return;
            }
            case "incoming": // for a company this phone accepts no tunnels: only a pinned PC could open one, and it never does
                if (person != null && peers.taken(frame, person, box, boxPub)) return;
                sendJson(Json.map("t", "close", "tid", Json.num(frame, "tid", -1)));
                return;
            case "pair": // nobody pairs with a phone through the server
                sendJson(Json.map("t", "pairReply", "ref", frame.get("ref"), "error", "failed"));
                return;
            case "beat": // the server's text beat, echoed: inbound data for its host (30.11.2026)
                sendJson(Json.map("t", "beat"));
                return;
            default: {
                long ref = Json.num(frame, "ref", -1);
                Asked asked = ref < 0 ? null : pending.get((int) ref);
                if (asked == null || (asked.wants != null && !asked.wants.equals(type) && !"error".equals(type))) return;
                if (person != null && "asked".equals(type)) person.talks(frame); // the first word of the other side may follow at once
                asked.complete(frame);
                return;
            }
            case "ask": case "say": case "end": case "full":
                if (person != null) person.talks(frame);
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) { return (Map<String, Object>) value; }

    private void seen(Map<String, Object> entry) { if (presence.seen(entry)) events.presence(true); }

    /** The registration: protocol 1 with the pins; P5 – the server speaks protocol 2 (`max` ≥ 2) and this phone has a
     *  certificate – protocol 2 with the certificate, the user it answers for and no removals as well (the pins stay). */
    Map<String, Object> hello(String n, boolean v2) {
        boolean company = v2 && this.company != null;
        Map<String, Object> hello = Json.map("t", "hello", "v", company || (v2 && person != null) ? 2 : 1, "pub", Crypto.b64url(publicKey),
                "sig", Crypto.b64url(key.sign(Crypto.utf8("wf-relay-v1|hello|" + n))),
                "box", boxPub, "boxSig", Crypto.b64url(key.sign(Crypto.utf8("wf-relay-v1|box|" + boxPub))),
                "peers", presence.pinned(), "findable", false);
        if (company) { hello.put("cert", this.company.cert); hello.put("users", java.util.Collections.singletonList(this.company.user)); hello.put("removed", new ArrayList<Object>()); }
        return hello;
    }

    static boolean boxSigned(byte[] pub, String box, String boxSig) {
        if (pub == null || box == null || boxSig == null || box.length() > 64 || boxSig.length() > 128) return false;
        try {
            return Crypto.fromB64url(box).length == 32 && Crypto.verify(pub, Crypto.utf8("wf-relay-v1|box|" + box), Crypto.fromB64url(boxSig));
        } catch (IllegalArgumentException error) { return false; }
    }

    @Override public void binary(byte[] data) {
        if (data.length < Tunnel.HEADER) return;
        int tid = ((data[0] & 0xff) << 24) | ((data[1] & 0xff) << 16) | ((data[2] & 0xff) << 8) | (data[3] & 0xff);
        Tunnel tunnel = tunnels.get(tid);
        if (tunnel != null) tunnel.receive(data);
    }

    @Override public void closed(String reason) {
        if (down) return;
        down = true;
        presence.clear();
        ready.completeExceptionally(new IOException(reason));
        for (Asked asked : new ArrayList<>(pending.values())) asked.completeExceptionally(new IOException(reason));
        for (Tunnel tunnel : new ArrayList<>(tunnels.values())) tunnel.ended(Ended.link(reason));
        tunnels.clear();
        events.down(reason);
    }

    /** For tests and the status line: this phone's fingerprint. */
    public String fingerprint() { return Crypto.fingerprint(publicKey); }
}
