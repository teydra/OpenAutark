// My ID beside the companies of a phone: with My ID on, the tests of the companies' links run once more in the same process and pass as before –
// once while My ID works and has its line, once while its connection fails all the time – and nothing of the person stands in what the
// companies' servers heard. LinksTest and OffersTest open no socket; for them, and for everything else, the sources say who may name whom.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.relay.CompanyHeard;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DirectPipe;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.LeaveTellerTest;
import com.teydralab.autark.android.relay.LinkDownTest;
import com.teydralab.autark.android.relay.LinksTest;
import com.teydralab.autark.android.relay.OffersTest;
import com.teydralab.autark.android.relay.Pipe;
import com.teydralab.autark.android.relay.ReconnectTest;
import com.teydralab.autark.android.relay.Upgrade;
import java.io.IOException;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

public class PersonBesideTest {
    private interface Test { void run() throws Exception; }

    /** Our meeting server as far as one phone needs it: it takes the phone in and says yes to every number. Or it fails, each time in another way. */
    private static final class Server implements AutoCloseable {
        final ServerSocket socket;
        final boolean works;
        final AtomicInteger came = new AtomicInteger();
        /** What the phones said to it: the proof that what no company may hear can be found at all. */
        final List<String> heard = Collections.synchronizedList(new ArrayList<>());

        Server(boolean works) throws IOException {
            this.works = works;
            socket = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
            Thread door = new Thread(() -> { for (;;) try { Socket next = socket.accept(); came(next, came.incrementAndGet()); } catch (IOException over) { return; } }, "test-my-id-server");
            door.setDaemon(true);
            door.start();
        }

        String url() { return "ws://127.0.0.1:" + socket.getLocalPort() + "/relay"; }

        private void came(Socket next, int nr) {
            Thread one = new Thread(() -> {
                try {
                    if (!works && nr % 3 == 0) { next.close(); return; }
                    Upgrade asked = Upgrade.read(next);
                    if (!works && nr % 3 == 1) { asked.refuse(); return; }
                    DirectPipe line = asked.accept();
                    line.listen(new Pipe.Listener() {
                        @Override public void message(byte[] data, boolean text) {
                            heard.add(new String(data, StandardCharsets.ISO_8859_1));
                            Map<String, Object> frame = Json.object(new String(data, StandardCharsets.UTF_8));
                            if (!works) line.close();
                            else if ("hello".equals(frame.get("t"))) line.sendText(Json.write(Json.map("t", "ready", "directOnly", true, "online", new ArrayList<>())));
                            else if (frame.containsKey("ref")) line.sendText(Json.write(Json.map("t", "number", "ref", frame.get("ref"), "yes", true)));
                        }
                        @Override public void closed() {}
                    });
                    line.sendText(Json.write(Json.map("t", "challenge", "v", 1, "n", "n1", "max", 2, "numbers", 1)));
                } catch (IOException over) { /* the phone left */ }
            }, "test-my-id-line");
            one.setDaemon(true);
            one.start();
        }

        @Override public void close() throws IOException { socket.close(); }
    }

    public static void main(String[] args) throws Exception {
        sources();
        works();
        fails();
        System.out.println("person beside the companies: " + People.assertions + " checks");
        System.exit(0); // the company tests leave threads of their own
    }

    private static Phone[] two() {
        Phone[] phones = { new Phone(), new Phone() };
        for (Phone phone : phones) { phone.clock = System.currentTimeMillis(); phone.speak(); }
        phones[0].speaker.begin(false);
        phones[0].lets(phones[1]);
        for (Phone phone : phones) phone.start();
        return phones;
    }

    /** The companies' own tests, as they are. Each throws when something of theirs is not as before. */
    private static List<String> companies() throws Exception {
        CompanyHeard.begin();
        for (Test test : Arrays.<Test>asList(() -> LinksTest.main(new String[0]), () -> LinkDownTest.main(new String[0]), () -> ReconnectTest.main(new String[0]),
            () -> OffersTest.main(new String[0]), () -> LeaveTellerTest.main(new String[0]))) test.run();
        List<String> heard = CompanyHeard.end();
        check(heard.size() > 50, "the companies' servers heard the phone: " + heard.size());
        check(new ArrayList<>(heard).stream().anyMatch(one -> one.contains("\"pub\"")), "keys among it");
        return heard;
    }

    private static void works() throws Exception {
        Phone[] phones = two();
        int port = free();
        try (Server server = new Server(true)) {
            Device phone = new Device(phones[0], server.url(), "127.0.0.2", port, "127.0.0.2", "127.0.0.3"), other = new Device(phones[1], server.url(), "127.0.0.3", port, "127.0.0.2", "127.0.0.3");
            until(() -> phone.lines() == 1 && other.lines() == 1, "My ID has its line");
            until(() -> server.heard.size() >= 6, "and its number at the meeting server");
            List<String> heard = companies();
            equal(1, phone.lines(), "My ID has its line still");
            phone.end();
            other.end();
            nothingOf(phones, heard, server.heard);
        }
    }

    private static void fails() throws Exception {
        Phone[] phones = two();
        int port = free();
        AtomicBoolean on = new AtomicBoolean(true);
        try (Server server = new Server(false); DatagramSocket taken = new DatagramSocket(new InetSocketAddress("127.0.0.2", port))) { // its place in the own network is taken
            Device phone = new Device(phones[0], server.url(), "127.0.0.2", port, "127.0.0.2", "127.0.0.3");
            Thread again = new Thread(() -> { while (on.get()) { phone.running.with(MyIdService::wake); try { Thread.sleep(100); } catch (InterruptedException end) { return; } } }, "test-my-id-wakes");
            again.setDaemon(true);
            again.start(); // the phone wakes all the time, so it tries far more often than it would
            check(taken.isBound(), "and hears nobody near");
            until(() -> server.came.get() > 6, "its connection fails");
            int before = server.came.get();
            List<String> heard = companies();
            check(server.came.get() > before + 6, "and failed on all the while: " + (server.came.get() - before));
            on.set(false);
            again.join();
            equal(0, phone.lines(), "it is in its My ID and has no line");
            phone.end();
            nothingOf(phones, heard, server.heard);
        }
    }

    /** Neither a key, its fingerprint, the My ID nor any secret of these phones, in any way it could be written. */
    private static void nothingOf(Phone[] phones, List<String> companies, List<String> server) {
        Set<String> theirs = new LinkedHashSet<>();
        for (Phone phone : phones) {
            String longForm = PersonProof.longOf(phone.root());
            theirs.addAll(Arrays.asList(Whom.fingerprintOf(phone.me()), longForm, PersonProof.numberOf(longForm), "\"my-id\""));
            List<byte[]> bytes = new ArrayList<>(Arrays.asList(Crypto.fromB64url(phone.me()), Crypto.fromB64url(phone.root())));
            for (byte[] some : phone.chances) if (some.length >= 16) { bytes.add(some); if (some.length == 32) bytes.add(Crypto.ed25519Public(some)); }
            for (byte[] one : bytes) theirs.addAll(Arrays.asList(Crypto.b64url(one), Base64.getEncoder().encodeToString(one), Crypto.hex(one), new String(one, StandardCharsets.ISO_8859_1)));
        }
        check(server.stream().anyMatch(one -> theirs.stream().anyMatch(one::contains)), "My ID's own server heard the key, so it can be found");
        for (String one : companies) for (String word : theirs) check(!one.contains(word), "a company heard something of the person");
    }

    // ------------------------------------------------------------------ who may name whom

    /** The classes that say whose each saved company is. */
    private static final String USERS = "(LocalUser|LocalUsers|HeldLink|HeldLinks|UsersNow|UsersError)";

    /** What says that a file outside this package knows My ID: a class of it, its line at the relay, or its word. */
    private static final Pattern MY_ID = Pattern.compile("\\bandroid\\.person\\b(?:\\.(\\w+|\\*))?|\\bRelayLink\\.(Person)\\b|(\"my-id\")");

    /**
     * Who outside this package names what of My ID; whoever needs more of it is written down here first. KeepAlive and MainActivity start
     * and end it, behind the switch in Parts. The rest is what a person sees of it: the page, the camera, the notice, and the words on the
     * pairing screens. RelayPeers announces pins and RtcMeet introduces peers on the My ID line. CompanyLink
     * lends it the line to the PC on screen, which may have the person's My ID already. LeaveHeard and
     * Proofs check a company's signatures by the same strict rule (Keys, Signatures); that rule holds nothing of the person.
     * Pairing without our server is one ceremony for a company, a person and an own device (ProofV2, find/Asker): for a device it checks the
     * signed device list and signs the joining, by the words this package keeps for both ways. MyIdPad reads a copied link or number (OwnInput). SharedClipboard asks Start for the line to the person's own devices.
     */
    private static final Set<String> KNOWN = new TreeSet<>(Arrays.asList(
        "CompanyLink.java [MyIdService, Start]", "FoundPcs.java [Keys, Signatures]", "Messages.java [Keys]", "Rows.java [DeviceList, Entry, Keys, Signatures]", "HomePage.java [FirstUser, Profile, Start]", "HomeRule.java [Parts]", "KeepAlive.java [Parts, Start]", "LoadedCompanies.java [MyIdService, Profile, Start]", "MainActivity.java [Parts, Start]", "MyIdPad.java [OwnInput]", "MyIdScreen.java [OwnInput, PersonPage, Start, Timers]",
        "MyIdCamera.java [PersonPage]", "MyIdNotice.java [\"my-id\", MyIdService]", "PairScreens.java [Parts]", "PairWords.java [PersonProof]", "RelayPeers.java [Person]", "RtcMeet.java [Person]",
        "Asker.java [Entry]", "ProofV2.java [DeviceList, Entry, Keys, PersonProof, Signatures]",
        "LeaveHeard.java [Keys, Signatures]", "Proofs.java [Keys, Signatures]", "SharedClipboard.java [Start]"));

    /** Off by one switch: only the files in KNOWN know My ID, no company's code does, and it knows no company. */
    private static void sources() throws IOException {
        Path app = Paths.get(System.getProperty("autark.android"), "app/src");
        Set<String> name = new TreeSet<>(), companies = new TreeSet<>(), users = new TreeSet<>();
        int[] own = {0};
        for (Path file : java(app)) {
            String code = code(file), at = file.getFileName().toString();
            if (!at.matches(USERS + "\\.java") && code.matches("(?s).*\\b" + USERS + "\\b.*")) users.add(at);
            if (file.getParent().endsWith("person")) {
                own[0]++;
                if (code.matches("(?s).*\\b(PhoneConnection|Companies|CompanyLink|HeldCompanies|Links\\.Company|Offers|LeaveTeller|ForgetJournal)\\b.*")) companies.add(at);
            } else {
                Set<String> named = new TreeSet<>();
                for (Matcher one = MY_ID.matcher(code); one.find();) named.add(one.group(1) != null ? one.group(1) : one.group(2) != null ? one.group(2) : one.group(3) != null ? one.group(3) : "the package");
                if (!named.isEmpty()) name.add(at + " " + named);
            }
        }
        check(own[0] > 20, "the sources of My ID are found: " + own[0]);
        equal(Collections.emptySet(), companies, "My ID names no company's class");
        equal(KNOWN, name, "who outside names My ID, and what of it");
        equal(Collections.singleton("FirstUser.java"), users, "only the first user is made; nobody asks yet whose a saved company is");
    }

    private static List<Path> java(Path root) throws IOException {
        try (Stream<Path> all = Files.walk(root)) { return all.filter(one -> one.toString().endsWith(".java")).collect(Collectors.toList()); }
    }

    /** Without its comments. */
    private static String code(Path file) throws IOException {
        String text = new String(Files.readAllBytes(file), StandardCharsets.UTF_8);
        return text.replaceAll("(?s)/\\*.*?\\*/", "").replaceAll("(?m)(^|\\s)//.*$", "");
    }

    // ------------------------------------------------------------------ helpers

    private static int free() throws IOException { try (DatagramSocket socket = new DatagramSocket(new InetSocketAddress("127.0.0.1", 0))) { return socket.getLocalPort(); } }

    private static void until(BooleanSupplier what, String why) throws InterruptedException {
        long end = System.nanoTime() + 30_000_000_000L;
        while (!what.getAsBoolean()) { if (System.nanoTime() > end) throw new AssertionError("not in time: " + why); Thread.sleep(50); }
        check(true, why);
    }
}
