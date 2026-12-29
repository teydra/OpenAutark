// Pairing as this app has it (29.12.2026), the counterpart of the PC's runtime/devices/typed.ts: a typed number, a QR code or a join
// code, over the public relays and in the home network at once. My ID and the companies both come here; Finding holds the one there is.
//   Pairing pairing = Finding.pairing();                                                    // null: this build has no relays
//   Pairing.Listening shown = pairing.listen(Pairing.Root.person(number), me, takes, 3, 0, app);       // this phone lets others in
//   Pairing.Asking asking = pairing.ask(ProofV2.DEVICE, Pairing.To.number(number, digits), at, me, about, app);   // it wants in
//   asking.at("192.168.1.4:50123");                                                         // found in the home network
//   if (Pairing.PATH.equals(request.target)) pairing.upgrade(request, address, ended);      // a listener of this phone got /pair
// Every method may be called from any thread and returns at once; what the App interfaces hear comes on Due's thread.
// Owns: which root and secret belong to what was typed or scanned, and the /pair sockets: who may open one, how many.
// Never: a step of the ceremony (Asker, Desk), what is stored, who may press, a screen.
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.DirectPipe;
import com.teydralab.autark.android.relay.Pipe;
import com.teydralab.autark.android.relay.ProofV2;
import com.teydralab.autark.android.relay.Upgrade;
import java.io.IOException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Consumer;

public final class Pairing {
    public static final String PATH = "/pair";
    /** Sockets that came in, all together and from one address. Whoever has one has proved nothing yet. */
    private static final int MOST_IN = 32, MOST_FROM_ONE = 4;
    /** Addresses one request tries, and how often one that leads nowhere is tried again. */
    private static final int MOST_AT = 8, DIAL_FOR = 5_000;
    private static final long DIAL_EVERY = 10_000;
    private static final SecureRandom RANDOM = new SecureRandom();

    /** What a device listens under. */
    public static final class Root {
        private final String place;
        private final Roots.Meeting began;
        /** Null: a person types the digits. */
        private final byte[] secret;
        private final long lasts;

        private Root(String place, Roots.Meeting began, byte[] secret, long lasts) { this.place = place; this.began = began; this.secret = secret; this.lasts = lasts; }

        /** The nine digits of a person's My ID. */
        public static Root person(String number) { return number(number, false); }
        /** The nine digits of a company. */
        public static Root company(String number) { return number(number, true); }
        /** The 16 random bytes in a QR code this device shows (Qr.value). */
        public static Root qr(byte[] value) { return new Root("qr", Roots.qr(value), value.clone(), Rules.REQUEST_FOR); }
        /** The last 43 characters of a join code; it lasts for the code's 30 minutes. */
        public static Root code(String last43) { return new Root("code", Roots.code(last43), parts(last43)[1], Rules.CODE_FOR); }

        private static Root number(String number, boolean company) { return new Root(number, Roots.number(number, company), null, Rules.REQUEST_FOR); }
    }

    /** What was typed or scanned. */
    public static final class To {
        /** For a number the root also depends on what is wanted: a company listens under another one than a person. */
        private final String number;
        private final Root root;
        private final byte[] secret;
        private final ProofV2.Sought sought;

        private To(String number, Root root, byte[] secret, ProofV2.Sought sought) { this.number = number; this.root = root; this.secret = secret; this.sought = sought; }

        /** The other side's nine digits, and the four this phone shows for them to type (newDigits). */
        public static To number(String number, String digits) { return new To(number, null, ProofV2.secret(digits), ProofV2.Sought.number(number)); }
        public static To qr(Qr code) { return new To(null, Root.qr(code.value), code.value.clone(), ProofV2.Sought.fingerprint(code.fingerprint)); }
        /** The last 43 characters of a join code. Throws when they are none. */
        public static To code(String last43) { return new To(null, Root.code(last43), parts(last43)[1], ProofV2.Sought.bind(parts(last43)[0])); }

        private Root root(String want) { return root != null ? root : Root.number(number, want.equals(ProofV2.COMPANY)); }
    }

    private static byte[][] parts(String last43) {
        byte[][] parts = ProofV2.codeParts(last43);
        if (parts == null) throw new IllegalArgumentException("This is no whole join code.");
        return parts;
    }

    private final Due due;
    private final Paths.Ground internet;
    private final Home home;
    /** Address -> its sockets that came in; all of them together. */
    private final Map<String, Integer> from = new HashMap<>();
    private int in;

    public Pairing(Due due, Clock clock, Lines lines) {
        this.due = due;
        internet = new OnRelays(due, clock, lines);
        home = new Home(due);
    }

    /** Digits nobody can foresee, for one request. */
    public static String newDigits() { return String.format(Locale.ROOT, "%04d", RANDOM.nextInt(10_000)); }

    // ------------------------------------------------------------------ letting others in

    /** This device can be asked under that root until close(). `takes`: ProofV2.DEVICE, PERSON, COMPANY, whatever may be asked for
        here; `places`: so many requests at once for each way; `lasts`: of one request, 0 for the usual time. */
    public Listening listen(Root root, Rules.Self me, Collection<String> takes, int places, long lasts, Desk.App app) {
        return new Listening(root, me, new ArrayList<>(takes), places, lasts > 0 ? lasts : root.lasts, app);
    }

    public final class Listening {
        private Desk desk;
        private Paths paths;

        private Listening(Root root, Rules.Self me, Collection<String> takes, int places, long lasts, Desk.App app) {
            due.post(() -> {
                paths = new Paths(due, internet, home, root.began, root.secret == null, "ask", (ask, isHome) -> desk.hear(ask, isHome));
                desk = new Desk(due, paths, root.place, root.began, me, takes, places, root.secret, lasts, app);
            });
        }

        /** The person typed the digits for the request `q`. `entered`: right, wrong (it can be tried again), over (that was the last
            try), crowded (others were refused, nothing was tried) or gone. Throws for anything but four digits. */
        public void enter(String q, String digits, Consumer<String> entered) {
            byte[] secret = ProofV2.secret(digits);
            due.post(() -> desk.enter(q, secret, entered));
        }

        /** The person says no. */
        public void decline(String q) { due.post(() -> desk.decline(q)); }

        /** Hears nobody new. What was just let in still gets its last word again, if it was lost. */
        public void close() { due.post(() -> { desk.stop(); paths.end(() -> {}); }); }
    }

    // ------------------------------------------------------------------ asking to be let in

    /** This device asks to be let in. The home network is tried at `places` (`ip:port`) and at what at() names, for as long as it asks.
        `about`: what the other side gets after its proof was right, beside this one's own (name, dev, id, chain). */
    public Asking ask(String want, To to, Collection<String> places, Rules.Self me, Map<String, Object> about, Asker.App app) {
        return new Asking(want, to, new ArrayList<>(places), me, about, app);
    }

    public final class Asking {
        /** Which request this is, as the other side's Asked has it. */
        public final String q, rk;
        private final Asker asker;
        /** place -> whether a socket stands there or is being opened. */
        private final Map<String, Boolean> dialed = new LinkedHashMap<>();
        private final List<Home.Wire> open = new ArrayList<>();
        private Paths paths;
        private Due.Timer again;
        private boolean over;

        private Asking(String want, To to, List<String> places, Rules.Self me, Map<String, Object> about, Asker.App app) {
            Root root = to.root(want);
            Rules.Carrier carrier = new Rules.Carrier() {
                @Override public void send(Map<String, Object> body) { paths.send(body); }
                @Override public Rules.Line talk(Roots.Meeting at, Rules.Ear ear) { return paths.talk(at, ear); }
            };
            asker = new Asker(due, carrier, want, root.place, root.began, to.secret, to.sought, me, about, app, () -> paths.end(this::over));
            q = asker.q;
            rk = asker.rk;
            due.post(() -> {
                paths = new Paths(due, internet, home, root.began, root.secret == null, "take", (take, isHome) -> asker.heard(take));
                asker.start();
                for (String place : places) dial(place);
                again = due.after(DIAL_EVERY, this::again);
            });
        }

        /** The one sought was found in the home network, at `ip:port`. */
        public void at(String place) { due.post(() -> dial(place)); }

        /** The person gave up. */
        public void stop() { due.post(asker::stop); }

        private void again() {
            for (String place : new ArrayList<>(dialed.keySet())) open(place);
            again = due.after(DIAL_EVERY, this::again);
        }

        private void dial(String place) {
            if (over || dialed.containsKey(place) || dialed.size() >= MOST_AT || !Places.own(place)) return;
            dialed.put(place, false);
            open(place);
        }

        private void open(String place) {
            if (dialed.get(place)) return;
            dialed.put(place, due.io(() -> {
                Pipe pipe = null;
                try { pipe = DirectPipe.dial("ws://" + place + PATH, Home.MAX_FRAME, DIAL_FOR, DIAL_FOR); } catch (IOException | RuntimeException nobody) { /* tried again */ }
                Pipe came = pipe;
                due.post(() -> opened(place, came));
            }));
        }

        private void opened(String place, Pipe pipe) {
            if (pipe == null) { dialed.put(place, false); return; }
            Home.Wire wire = home.join(pipe, () -> due.post(() -> dialed.put(place, false)));
            if (over) wire.end();
            else open.add(wire);
        }

        private void over() {
            over = true;
            due.off(again);
            for (Home.Wire wire : open) wire.end();
        }
    }

    // ------------------------------------------------------------------ sockets that come in

    /** Takes a socket that asks for /pair. True: it is this one's now, and `ended` runs when it is gone, on any thread. False: the
        caller closes it. Answers the request, so not for the main thread. */
    public boolean upgrade(Upgrade request, String address, Runnable ended) {
        // A web page always says its origin; nobody from outside the own network belongs here.
        if (!request.asks() || request.fromPage || !Places.own(address + ":" + 1024)) return false;
        synchronized (from) {
            int before = from.getOrDefault(address, 0);
            if (in >= MOST_IN || before >= MOST_FROM_ONE) return false;
            in++;
            from.put(address, before + 1);
        }
        Pipe pipe;
        try { pipe = request.accept(Home.MAX_FRAME); } catch (IOException | RuntimeException gone) { left(address); return false; }
        due.post(() -> home.join(pipe, () -> { left(address); ended.run(); }));
        return true;
    }

    private void left(String address) {
        synchronized (from) {
            in--;
            from.merge(address, -1, (all, one) -> all + one == 0 ? null : all + one);
        }
    }
}
