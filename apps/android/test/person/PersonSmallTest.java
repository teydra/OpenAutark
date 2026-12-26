package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DeviceKey;
import com.teydralab.autark.android.relay.DirectPipe;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PeerChannel;
import com.teydralab.autark.android.relay.Pipe;
import com.teydralab.autark.android.relay.Upgrade;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.PersonLineTest.entries;
import static com.teydralab.autark.android.person.PersonLineTest.pub;
import static com.teydralab.autark.android.person.PersonLineTest.seed;
import static com.teydralab.autark.android.person.PersonLineTest.text;
import static com.teydralab.autark.android.person.PersonNearTest.ENDS;
import static com.teydralab.autark.android.person.PersonNearTest.on;
import static com.teydralab.autark.android.person.PersonNearTest.rest;
import static com.teydralab.autark.android.person.PersonNearTest.until;

/** Small until proved: a line between a person's own devices takes no long message before the other end has proved its key, and every one it is
 *  allowed from then on; a company's connection asks nobody. Real sockets, on addresses of this machine alone. */
public final class PersonSmallTest {
    private static final int LONG = 8 * 1024 * 1024;

    public static void main(String[] args) throws Exception {
        PersonLineTest.read();
        List<Map<String, Object>> own = new ArrayList<>();
        Map<String, PersonLineTest.Case> tests = new LinkedHashMap<>();
        tests.put("4096 bytes come through before the proof, and one more ends the line, on both ends of it", one -> bound());
        tests.put("the pieces of a message count together", one -> pieces());
        tests.put("the line ends as soon as the length is known, not when the message is there", one -> announced());
        tests.put("thirty-two lines that each announce eight megabytes take no memory for them, and end", one -> many());
        tests.put("whoever is dialled and begins with a long message has no line", one -> dialled());
        tests.put("a list right behind the proof arrives, two hundred times in a row", one -> behind(200, 40, false));
        tests.put("the longest list arrives while the proof before it still waits to be looked at", one -> behind(20, Taking.MAX_ENTRIES, true));
        tests.put("the longest message a line may carry arrives right behind the proof", one -> behind(2, (LONG - 40_000) / 1_003, true));
        tests.put("a company's connection takes a long first message and asks nobody", one -> company());
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("small", own, one -> {
            try { tests.get(text(one, "name")).run(one); }
            finally { for (Runnable end : ENDS) end.run(); ENDS.clear(); }
        });
        PersonLineTest.ended("person small");
    }

    /** A door for one connection after the other. */
    private static final class Far {
        final ServerSocket door = new ServerSocket();
        Far() throws IOException {
            door.bind(new InetSocketAddress("127.0.0.2", 0), 8);
            ENDS.add(() -> { try { door.close(); } catch (IOException gone) { /* closed */ } });
        }
        int port() { return door.getLocalPort(); }
        String url() { return "ws://127.0.0.2:" + port() + "/"; }
        /** What the next connection is on this end. */
        CompletableFuture<DirectPipe> next() {
            CompletableFuture<DirectPipe> out = new CompletableFuture<>();
            Thread thread = new Thread(() -> {
                try { out.complete(Upgrade.read(door.accept()).accept()); } catch (IOException | RuntimeException gone) { out.completeExceptionally(gone); }
            });
            thread.setDaemon(true);
            thread.start();
            return out;
        }
    }

    /** Hears a pipe; `knows`: what it answers when it is asked about a long message. */
    private static final class Ear implements Pipe.Listener {
        final List<Integer> came = new CopyOnWriteArrayList<>();
        final AtomicInteger asked = new AtomicInteger();
        volatile boolean knows;
        volatile boolean ended;
        @Override public void message(byte[] data, boolean text) { came.add(data.length); }
        @Override public boolean takes(long bytes) { asked.incrementAndGet(); return knows; }
        @Override public void closed() { ended = true; }
    }

    /** One frame of whoever dialled: its head announces `length`, `sent` bytes of it follow. */
    private static byte[] frame(int first, long length, int sent) {
        byte[] out = new byte[14 + sent];
        out[0] = (byte) first;
        out[1] = (byte) (0x80 | 127);
        for (int i = 0; i < 8; i++) out[2 + i] = (byte) (length >>> (56 - 8 * i));
        return out; // a mask of zeros, and zeros under it
    }

    /** Whether it ends within this time. */
    private static boolean ends(Socket socket, int ms) throws IOException {
        long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(ms);
        byte[] room = new byte[4_096];
        try {
            while (true) {
                long left = TimeUnit.NANOSECONDS.toMillis(end - System.nanoTime());
                if (left <= 0) return false;
                socket.setSoTimeout((int) left);
                if (socket.getInputStream().read(room) < 0) return true;
            }
        } catch (SocketTimeoutException still) { return false;
        } catch (SocketException reset) { return true; }
    }

    private static void bound() throws Exception {
        Far far = new Far();
        for (int end = 0; end < 2; end++) for (boolean text : new boolean[] { true, false }) {
            CompletableFuture<DirectPipe> comes = far.next();
            DirectPipe dials = DirectPipe.dial(far.url(), 3_000, 3_000);
            DirectPipe hears = end == 0 ? dials : comes.get(3, TimeUnit.SECONDS), says = end == 0 ? comes.get(3, TimeUnit.SECONDS) : dials;
            Ear ear = new Ear();
            hears.listen(ear);
            says.listen(new Ear());
            if (text) says.sendText(new String(new char[Pipe.UNPROVED]).replace('\0', 'x')); else says.sendBinary(new byte[Pipe.UNPROVED]);
            until(() -> ear.came.size() == 1, "4096 bytes");
            equal(0, ear.asked.get(), "questions about them");
            if (text) says.sendText(new String(new char[Pipe.UNPROVED + 1]).replace('\0', 'x')); else says.sendBinary(new byte[Pipe.UNPROVED + 1]);
            until(() -> ear.ended, "one more ends it");
            equal("[4096]", ear.came.toString(), "what came");
            equal(1, ear.asked.get(), "asked once");
        }
        CompletableFuture<DirectPipe> comes = far.next();
        DirectPipe says = DirectPipe.dial(far.url(), 3_000, 3_000);
        Ear ear = new Ear();
        ear.knows = true;
        comes.get(3, TimeUnit.SECONDS).listen(ear);
        says.listen(new Ear());
        says.sendBinary(new byte[LONG]);
        until(() -> ear.came.size() == 1, "after the proof a long one comes through");
        says.close();
    }

    private static void pieces() throws Exception {
        for (int second : new int[] { 1_096, 1_097 }) {
            Far far = new Far();
            CompletableFuture<DirectPipe> comes = far.next();
            Socket says = PersonNearTest.line("127.0.0.10", far.port());
            Ear ear = new Ear();
            comes.get(3, TimeUnit.SECONDS).listen(ear);
            says.getOutputStream().write(frame(0x02, 3_000, 3_000));
            says.getOutputStream().write(frame(0x80, second, second == 1_096 ? second : 0));
            if (second == 1_096) { until(() -> ear.came.size() == 1, "4096 bytes in two pieces"); check(!ear.ended, "and the line stands"); }
            else { until(() -> ear.ended, "a byte more ends it"); equal(0, ear.came.size(), "what came"); }
        }
    }

    private static PersonNearTest.Home office() {
        PersonNearTest.Home office = new PersonNearTest.Home("A", entries(Arrays.asList(0.0, 1.0)), new PersonNearTest.Here("127.0.0.2", PersonNearTest.free()));
        until(() -> port(office) > 0, "it listens");
        return office;
    }
    private static int port(PersonNearTest.Home home) { return on(home.loop, home.near::port); }

    private static void announced() throws Exception {
        PersonNearTest.Home office = office();
        Socket more = PersonNearTest.line("127.0.0.10", port(office));
        Socket fits = PersonNearTest.line("127.0.0.11", port(office));
        fits.getOutputStream().write(frame(0x81, Pipe.UNPROVED, 0));
        more.getOutputStream().write(frame(0x81, Pipe.UNPROVED + 1, 0));
        check(ends(more, 4_000), "4097 announced: it ends, long before a handshake has to be over");
        check(!ends(fits, 500), "4096 announced: it waits for them");
    }

    private static void many() throws Exception {
        PersonNearTest.Home office = office();
        List<Socket> all = new ArrayList<>();
        for (int i = 0; i < LanNet.MAX_OPEN; i++) all.add(PersonNearTest.line("127.0.0." + (10 + i / LanNet.EACH_OPEN), port(office)));
        check(!all.contains(null), "thirty-two lines");
        rest(300);
        on(office.loop, () -> true); // each of them is listened to
        CountDownLatch goes = new CountDownLatch(1);
        office.loop.set(() -> { try { goes.await(20, TimeUnit.SECONDS); } catch (InterruptedException end) { /* goes on */ } }, 0); // nobody gets an answer yet
        long before = used();
        for (Socket one : all) one.getOutputStream().write(frame(0x81, LONG, 100));
        rest(700);
        long more = used() - before;
        goes.countDown();
        check(more < LONG, "memory for what was only announced: " + more);
        long begin = System.nanoTime();
        for (Socket one : all) check(ends(one, 4_000), "it ends");
        check(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - begin) < 5_000, "all of them, long before a handshake has to be over");
    }

    private static long used() {
        for (int i = 0; i < 3; i++) { System.gc(); rest(50); }
        return Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory();
    }

    private static void dialled() throws Exception {
        Far far = new Far();
        CompletableFuture<DirectPipe> comes = far.next();
        DirectPipe pipe = DirectPipe.dial(far.url(), 3_000, 3_000);
        CountDownLatch failed = new CountDownLatch(1);
        Loop loop = loop();
        loop.set(() -> PeerChannel.dial(new Apart(pipe, loop, loop.io(), () -> {}), DeviceKey.of(seed("B")), "my-id", Crypto.fromB64url(pub("A")), new PeerChannel.Done() {
            @Override public void open(PeerChannel open) { throw new AssertionError("nobody proved anything"); }
            @Override public void failed() { failed.countDown(); }
        }), 0);
        DirectPipe says = comes.get(3, TimeUnit.SECONDS);
        says.listen(new Ear());
        says.sendText(Json.write(Json.map("t", "welcome", "more", new String(new char[5_000]).replace('\0', 'x'))));
        check(failed.await(3, TimeUnit.SECONDS), "it fails at once");
        until(pipe::isClosed, "and is closed");
    }

    private static Loop loop() {
        Loop loop = new Loop();
        ENDS.add(loop::stop);
        return loop;
    }

    /** So many times a line, and on each end a list of `rows` the moment the other one is known. `held`: the thread that looks at the proof is busy until the list is there too. */
    private static void behind(int times, int rows, boolean held) throws Exception {
        List<Object> list = new ArrayList<>(Collections.nCopies(rows, new String(new char[1_000]).replace('\0', 'x')));
        Far far = new Far();
        Loop here = loop(), there = loop();
        for (int i = 0; i < times; i++) {
            CompletableFuture<DirectPipe> comes = far.next();
            DirectPipe dials = DirectPipe.dial(far.url(), 3_000, 3_000);
            DirectPipe came = comes.get(3, TimeUnit.SECONDS);
            CountDownLatch both = new CountDownLatch(2);
            AtomicInteger failed = new AtomicInteger();
            Consumer<PeerChannel> talks = channel -> {
                channel.listen(new PeerChannel.Listener() {
                    @Override public void message(Map<String, Object> message) { if (((List<?>) message.get("list")).size() == rows) both.countDown(); }
                    @Override public void closed() {}
                });
                channel.send(Json.map("t", "list", "list", list));
            };
            PeerChannel.Done done = new PeerChannel.Done() {
                @Override public void open(PeerChannel open) { talks.accept(open); }
                @Override public void failed() { failed.incrementAndGet(); }
            };
            here.set(() -> PeerChannel.answer(new Apart(came, here, here.io(), () -> {}), DeviceKey.of(seed("A")), "my-id", key -> {
                if (held) here.set(() -> rest(150), 0);
                return Arrays.equals(key, Crypto.fromB64url(pub("B")));
            }, done), 0);
            there.set(() -> PeerChannel.dial(new Apart(dials, there, there.io(), () -> {}), DeviceKey.of(seed("B")), "my-id", Crypto.fromB64url(pub("A")), done), 0);
            check(both.await(15, TimeUnit.SECONDS), "the lists of line " + (i + 1) + "; it failed " + failed.get() + " times, closed: " + came.isClosed());
            dials.close();
        }
    }

    private static void company() throws Exception {
        Far far = new Far();
        CompletableFuture<DirectPipe> comes = far.next();
        DirectPipe hears = DirectPipe.open(far.url());
        Ear ear = new Ear();
        hears.listen(ear);
        DirectPipe says = comes.get(3, TimeUnit.SECONDS);
        says.listen(new Ear());
        says.sendBinary(new byte[LONG]);
        until(() -> ear.came.size() == 1, "a long first message");
        equal(0, ear.asked.get(), "questions");
        hears.close();
    }
}
