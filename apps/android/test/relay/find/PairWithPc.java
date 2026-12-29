// The phone in with-pc-pair.mjs (29.12.2026): the app's own Pairing, small relays in this process that the PC dials too, and a
// listener for /pair. One command a line on stdin, one answer a line on stdout. Several phones live here, each with relays of its own.
// Owns: what a person would do on the phone, and a list of what the app heard. Never: a check; that is the driver's.
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.person.Entry;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.ProofV2;
import com.teydralab.autark.android.relay.Upgrade;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

public final class PairWithPc {
    private static final class Real implements Due.Time {
        @Override public long elapsed() { return System.nanoTime() / 1_000_000; }
        @Override public long wall() { return System.currentTimeMillis(); }
        @Override public long real(long ms) { return ms; }
    }

    private static final Map<String, Phone> PHONES = new ConcurrentHashMap<>();

    public static void main(String[] args) throws Exception {
        PrintStream out = new PrintStream(System.out, true, "UTF-8");
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = in.readLine()) != null;) {
            Map<String, Object> ask = Strict.object(Strict.read(line));
            daemon(() -> { // digits are answered when they were looked at; the other phones go on meanwhile
                Map<String, Object> answer = Strict.map();
                try { answer.putAll(does(ask)); }
                catch (Exception | AssertionError broken) { answer.put("broken", String.valueOf(broken)); }
                answer.put("n", ask.get("n"));
                synchronized (out) { out.println(Strict.write(answer)); }
            });
        }
        System.exit(0); // the driver is gone
    }

    private static Map<String, Object> does(Map<String, Object> ask) throws Exception {
        String what = (String) ask.get("do"), name = (String) ask.get("phone");
        if (what.equals("open")) PHONES.put(name, new Phone());
        Phone phone = PHONES.get(name);
        switch (what) {
            case "open": return Strict.map("relays", phone.relays(), "at", phone.at());
            case "listen": phone.listen(ask); return Strict.map();
            case "ask": return Strict.map("q", phone.ask(ask));
            case "enter": return Strict.map("entered", phone.enter((String) ask.get("q"), (String) ask.get("digits")));
            case "decline": phone.listening.decline((String) ask.get("q")); return Strict.map();
            case "stop": phone.asking.stop(); return Strict.map();
            case "hush": phone.hush((Long) ask.get("ms")); return Strict.map();
            case "state": return phone.state();
            case "close": PHONES.remove(name).close(); return Strict.map();
            default: throw new AssertionError(what);
        }
    }

    private static final class Phone {
        final SmallRelays relays = new SmallRelays(8, new Real());
        final Due due = new Due(new Real());
        final Lines lines;
        final Pairing pairing;
        final ServerSocket server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        final AtomicInteger came = new AtomicInteger(), gone = new AtomicInteger();
        final List<Object> asked = new CopyOnWriteArrayList<>(), over = new CopyOnWriteArrayList<>(), met = new CopyOnWriteArrayList<>();
        final List<Object> kept = new CopyOnWriteArrayList<>(), backs = new CopyOnWriteArrayList<>(), wrongs = new CopyOnWriteArrayList<>();
        volatile String end;
        Pairing.Listening listening;
        Pairing.Asking asking;

        Phone() throws IOException {
            Clock clock = new Clock(due, relays.hosts(), host -> System.currentTimeMillis());
            lines = new Lines(due, clock, relays.hosts(), relays::url);
            pairing = new Pairing(due, clock, lines);
            daemon(this::serve);
        }

        String at() { return "127.0.0.1:" + server.getLocalPort(); }
        Map<String, Object> relays() {
            Map<String, Object> out = Strict.map();
            for (String host : relays.hosts()) out.put(host, relays.url(host));
            return out;
        }

        private void serve() {
            while (true) {
                try {
                    Socket socket = server.accept();
                    daemon(() -> {
                        try {
                            Upgrade request = Upgrade.read(socket);
                            if (Pairing.PATH.equals(request.target) && pairing.upgrade(request, socket.getInetAddress().getHostAddress(), gone::incrementAndGet)) came.incrementAndGet();
                            else socket.close();
                        } catch (IOException left) { /* it has gone */ }
                    });
                } catch (IOException closed) { return; }
            }
        }

        /** The relays take everything and pass nothing on: whatever is said meanwhile is lost. */
        void hush(long ms) {
            for (SmallRelays.Relay relay : relays.all.values()) relay.silent = true;
            daemon(() -> {
                try { Thread.sleep(ms); } catch (InterruptedException over) { return; }
                for (SmallRelays.Relay relay : relays.all.values()) relay.silent = false;
            });
        }

        void listen(Map<String, Object> how) {
            Map<String, Object> root = Strict.object(how.get("root"));
            Rules.Self me = self((String) how.get("seed"));
            Collection<String> takes = new ArrayList<>();
            for (Object one : Strict.list(how.get("takes"))) takes.add((String) one);
            listening = pairing.listen(root(root), me, takes, 3, 0, new Desk.App() {
                @Override public String id() { return (String) how.get("id"); }
                @Override public List<?> chain() { return Strict.list(how.get("chain")); }
                @Override public void admit(Rules.Asked one, Map<String, Object> mine, Rules.Met on, Taker.Answer answer) {
                    met(on);
                    if (how.get("hush") != null) hush((Long) how.get("hush"));
                    Map<String, Object> done = Strict.map();
                    done.putAll(Strict.object(how.get("answer")));
                    if (one.want.equals(ProofV2.DEVICE)) {
                        String key = (String) mine.get("key");
                        List<Object> list = new ArrayList<>(Strict.list(how.get("list")));
                        list.add(ProofV2.add(on.id, on.key, key, on.join, me.sign(Entry.addText(on.id, on.key, key, on.join)), (String) mine.get("joinSig")));
                        done.put("list", list);
                    }
                    daemon(() -> answer.done(done)); // as the app does it, from another thread
                }
                @Override public void back(Map<String, Object> note) { backs.add(note); }
                @Override public void changed(List<Rules.Asked> now, boolean crowded) {
                    List<Object> all = new ArrayList<>();
                    for (Rules.Asked one : now) all.add(Strict.map("q", one.q, "want", one.want, "kind", one.kind, "home", one.home, "left", (long) one.left));
                    asked.clear();
                    asked.addAll(all);
                }
                @Override public void over(Rules.Asked one, String why) { over.add(why == null ? "in" : why); }
            });
        }

        private Pairing.Root root(Map<String, Object> root) {
            if (root.get("person") != null) return Pairing.Root.person((String) root.get("person"));
            if (root.get("company") != null) return Pairing.Root.company((String) root.get("company"));
            if (root.get("qr") != null) return Pairing.Root.qr(Qr.read((String) root.get("qr")).value);
            return Pairing.Root.code((String) root.get("code"));
        }

        String ask(Map<String, Object> how) {
            Collection<String> places = new ArrayList<>();
            for (Object one : Strict.list(how.get("places"))) places.add((String) one);
            Pairing.To to = how.get("number") != null ? Pairing.To.number((String) how.get("number"), (String) how.get("digits"))
                : how.get("qr") != null ? Pairing.To.qr(Qr.read((String) how.get("qr"))) : Pairing.To.code((String) how.get("code"));
            asking = pairing.ask((String) how.get("want"), to, places, self((String) how.get("seed")), Strict.object(how.get("about")), new Asker.App() {
                @Override public void wrong(int left) { wrongs.add((long) left); }
                @Override public void keep(Map<String, Object> done, Rules.Met taker, Asker.Kept answer) {
                    met(taker);
                    kept.add(done);
                    if (how.get("hush") != null) hush((Long) how.get("hush"));
                    Object back = how.get("back");
                    daemon(() -> answer.yes(back == null ? null : Strict.object(back)));
                }
                @Override public void end(String why) { end = why == null ? "in" : why; }
            });
            return asking.q;
        }

        private void met(Rules.Met on) { met.add(Strict.map("id", on.id, "key", on.key, "join", on.join, "session", Strict.hex(on.session), "q", Strict.hex(on.q))); }

        String enter(String q, String digits) throws Exception {
            CompletableFuture<String> entered = new CompletableFuture<>();
            listening.enter(q, digits, entered::complete);
            return entered.get(90, TimeUnit.SECONDS);
        }

        Map<String, Object> state() {
            long events = 0;
            for (SmallRelays.Relay relay : relays.all.values()) events += relay.events.size();
            return Strict.map("asked", new ArrayList<>(asked), "over", new ArrayList<>(over), "met", new ArrayList<>(met), "kept", new ArrayList<>(kept), "backs", new ArrayList<>(backs),
                "wrongs", new ArrayList<>(wrongs), "end", end, "came", (long) came.get(), "gone", (long) gone.get(), "events", events);
        }

        void close() throws IOException {
            if (listening != null) listening.close();
            due.post(lines::close);
            server.close();
            relays.close();
            daemon(() -> {
                try { Thread.sleep(500); } catch (InterruptedException over) { return; }
                due.stop();
            });
        }
    }

    private static Rules.Self self(String hexSeed) {
        byte[] seed = new byte[32];
        for (int i = 0; i < 32; i++) seed[i] = (byte) Integer.parseInt(hexSeed.substring(2 * i, 2 * i + 2), 16);
        String key = Strict.b64url(Crypto.ed25519Public(seed));
        return new Rules.Self() {
            @Override public String key() { return key; }
            @Override public String sign(String text) { return Strict.b64url(Crypto.sign(seed, Crypto.utf8(text))); }
        };
    }

    private static void daemon(Runnable work) {
        Thread thread = new Thread(work, "phone");
        thread.setDaemon(true);
        thread.start();
    }
}
