// The phone's sockets on its own network for My ID (24.12.2026): a door on a free port for lines, the port of all for questions, a port
// of its own for asking.
// Owns: who gets as far as a handshake – only an address of the own network, no web page, at most MAX_OPEN lines at once that have not
// proved a known key, at most EACH_OPEN of them from one address and at most MAX_NEW of them that ask to join –, how long a request may
// take, how many messages wait; a socket that asks for /pair goes to the one door for pairing. Nothing here is done on My ID's thread but the counting.
// Never: what a message means (Near), who is let in (Links), how a pairing goes (relay/find/Pairing), a company's listener (Entrance).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.DirectPipe;
import com.teydralab.autark.android.relay.Finding;
import com.teydralab.autark.android.relay.Pipe;
import com.teydralab.autark.android.relay.Upgrade;
import com.teydralab.autark.android.relay.find.Pairing;
import java.io.Closeable;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

final class LanNet implements Net {
    /** Lines at once that have not proved a known key. */
    static final int MAX_OPEN = 32;
    /** As many of them one address may have; what it is still asking for counts too, so that it leaves room for the others from its first byte on. */
    static final int EACH_OPEN = 8;
    /** New devices that ask to join at once. They prove no known key, so each has its place until its line is closed. */
    static final int MAX_NEW = 8;
    /** Connections at once, whatever they are: those, the devices of a list, and requests that are still being read. */
    static final int MOST = MAX_OPEN * 2 + 64;
    static final int HEAD_MS = 5_000;
    static final int DIAL_MS = 5_000;
    /** Messages that may wait for My ID's thread; more are not kept. */
    static final int WAITING = Near.MAX_ASKED;

    /** Where it listens and whom a question reaches. */
    interface Where {
        /** Null: every address of this phone. */
        InetAddress own();
        int port();
        Collection<InetAddress> everybody() throws IOException;
        /** This phone's own addresses in these networks. */
        default List<String> addresses() throws IOException { return Collections.emptyList(); }
        /** Whether a line may come from there. */
        default boolean takes(String address, int port) { return Net.here(address, port); }

        Where PHONE = new Where() {
            @Override public InetAddress own() { return null; }
            @Override public int port() { return NearWords.PORT; }
            /** Every network's own address for all, because the one for "everybody" leaves over one network only. */
            @Override public Collection<InetAddress> everybody() throws IOException {
                Set<InetAddress> all = new LinkedHashSet<>();
                all.add(InetAddress.getByAddress(new byte[] { -1, -1, -1, -1 }));
                for (NetworkInterface one : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (!one.isUp() || one.isLoopback()) continue;
                    for (InterfaceAddress address : one.getInterfaceAddresses()) if (address.getBroadcast() != null) all.add(address.getBroadcast());
                }
                return all;
            }
            @Override public List<String> addresses() throws IOException {
                List<String> all = new ArrayList<>();
                for (NetworkInterface one : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (!one.isUp() || one.isLoopback()) continue;
                    for (InetAddress address : Collections.list(one.getInetAddresses())) if (address instanceof Inet4Address) all.add(address.getHostAddress());
                }
                return all;
            }
        };
    }

    private final Timers timers;
    private final Executor io;
    private final Where where;
    /** What the system needs so that a message to everybody reaches this app (Android: the multicast lock); held while it listens. */
    private final Runnable hold;
    private final Runnable release;
    private final AtomicInteger connections = new AtomicInteger();
    private final Map<String, Integer> byAddress = new HashMap<>();
    private final AtomicInteger waiting = new AtomicInteger();
    /** Everything that has to be closed at the end; what is a line belongs to Links. */
    private final Set<Closeable> open = Collections.synchronizedSet(new HashSet<>());
    private volatile DatagramSocket answers;
    private volatile DatagramSocket asks;
    private volatile boolean stopped;
    private volatile boolean held;
    private volatile List<String> own = Collections.emptyList();
    private int unproved;
    /** So many of them ask to join. */
    private int asking;

    LanNet(Timers timers, Executor io, Where where, Runnable hold, Runnable release) {
        this.timers = timers;
        this.io = io;
        this.where = where;
        this.hold = hold;
        this.release = release;
    }

    @Override public void start(Hears hears) { io.execute(() -> begin(hears)); }

    private void begin(Hears hears) {
        try {
            ServerSocket door = new ServerSocket();
            if (!keeps(door)) return;
            door.bind(new InetSocketAddress(where.own(), 0), MAX_OPEN);
            hold.run();
            held = true;
            answers = listens(where.port(), hears);
            asks = listens(0, hears);
            thread(() -> takes(door, hears));
            if (stopped) { stop(); return; }
            looks();
            timers.set(() -> { if (!stopped) hears.listens(door.getLocalPort()); }, 0);
        } catch (IOException | RuntimeException none) { stop(); } // no own network then: the meeting server stays
    }

    @Override public void search(Hears hears) {
        io.execute(() -> {
            DatagramSocket socket = listens(0, hears);
            asks = socket;
            if (socket != null) timers.set(() -> { if (!stopped) hears.listens(socket.getLocalPort()); }, 0);
        });
    }

    @Override public List<String> own() { return own; }
    @Override public void look() { io.execute(this::looks); }

    /** The system can take seconds for it, so what it said last is kept. */
    private void looks() {
        try { own = where.addresses(); } catch (IOException | RuntimeException none) { own = Collections.emptyList(); } // no network
    }

    /** False: it ended meanwhile, and this one is closed. */
    private boolean keeps(Closeable one) {
        open.add(one);
        if (stopped) shut(one);
        return !stopped;
    }

    private void shut(Closeable one) {
        open.remove(one);
        try { one.close(); } catch (IOException | RuntimeException gone) { /* closed */ }
    }

    private static void thread(Runnable work) {
        Thread thread = new Thread(work, "autark-my-id-near");
        thread.setDaemon(true);
        thread.start();
    }

    @Override public void stop() {
        stopped = true;
        Collection<Closeable> all;
        synchronized (open) { all = new ArrayList<>(open); }
        for (Closeable one : all) shut(one);
        if (!held) return;
        held = false;
        release.run();
    }

    // ------------------------------------------------------------------ messages

    /** Null: the port is taken or refused; what is left still works. */
    private DatagramSocket listens(int port, Hears hears) {
        DatagramSocket socket = null;
        try {
            socket = new DatagramSocket(null);
            socket.setReuseAddress(true);
            socket.bind(new InetSocketAddress(where.own(), port));
            socket.setBroadcast(true);
            if (!keeps(socket)) return null;
        } catch (IOException | RuntimeException taken) {
            if (socket != null) socket.close();
            return null;
        }
        DatagramSocket bound = socket;
        thread(() -> hears(bound, hears));
        return bound;
    }

    private void hears(DatagramSocket socket, Hears hears) {
        byte[] room = new byte[NearWords.MAX_MESSAGE + 1]; // one more than allowed, so that a longer one is seen as too long
        while (!stopped && !socket.isClosed()) {
            DatagramPacket packet = new DatagramPacket(room, room.length);
            try { socket.receive(packet); }
            catch (IOException gone) {
                if (stopped || socket.isClosed()) return;
                try { Thread.sleep(1_000); } catch (InterruptedException end) { return; } // a network that went away says so without end
                continue;
            }
            if (waiting.incrementAndGet() > WAITING) { waiting.decrementAndGet(); continue; }
            byte[] data = java.util.Arrays.copyOf(packet.getData(), packet.getLength());
            String address = packet.getAddress().getHostAddress();
            int port = packet.getPort();
            timers.set(() -> {
                waiting.decrementAndGet();
                if (!stopped) hears.message(data, address, port);
            }, 0);
        }
    }

    @Override public void ask(byte[] message) {
        io.execute(() -> {
            Collection<InetAddress> all;
            try { all = where.everybody(); } catch (IOException | RuntimeException none) { return; } // no network
            for (InetAddress one : all) send(asks, message, one, where.port());
        });
    }

    @Override public void answer(byte[] message, String address, int port) {
        io.execute(() -> {
            try { send(answers, message, InetAddress.getByName(address), port); } catch (IOException never) { /* it is an address, not a name */ }
        });
    }

    private void send(DatagramSocket socket, byte[] message, InetAddress address, int port) {
        try { if (socket != null && !stopped) socket.send(new DatagramPacket(message, message.length, address, port)); }
        catch (IOException | RuntimeException gone) { /* the network is gone, or the system refuses it: the meeting server stays */ }
    }

    // ------------------------------------------------------------------ lines

    private interface Dials { DirectPipe dial() throws IOException; }

    @Override public void dial(String address, int port, Consumer<Pipe> then, Runnable over) {
        dial(() -> DirectPipe.dial("ws://" + address + ":" + port + "/", DIAL_MS, DIAL_MS), then, over);
    }

    @Override public void dial(String address, int port, String path, int most, Consumer<Pipe> then) {
        dial(() -> DirectPipe.dial("ws://" + address + ":" + port + path, most, DIAL_MS, DIAL_MS), then, () -> {});
    }

    private void dial(Dials dials, Consumer<Pipe> then, Runnable over) {
        boolean[] heard = new boolean[1];
        Consumer<DirectPipe> once = pipe -> { // on My ID's thread
            if (heard[0]) { if (pipe != null) io.execute(pipe::close); return; }
            heard[0] = true;
            if (pipe == null) over.run();
            then.accept(pipe == null ? null : new Apart(pipe, timers, io, over));
        };
        Object late = timers.set(() -> once.accept(null), 2 * DIAL_MS); // an answer that comes in drops has no end of its own
        io.execute(() -> {
            DirectPipe pipe = null;
            try { pipe = dials.dial(); } catch (IOException | RuntimeException nobody) { /* null says it */ }
            DirectPipe came = pipe;
            Apart.offer(timers, came, () -> { timers.clear(late); once.accept(came); });
        });
    }

    private void takes(ServerSocket door, Hears hears) {
        while (!stopped) {
            Socket socket;
            try { socket = door.accept(); }
            catch (IOException gone) {
                if (stopped || door.isClosed()) return;
                try { Thread.sleep(1_000); } catch (InterruptedException end) { return; } // too many files open: it goes on when there are fewer
                continue;
            }
            String address = socket.getInetAddress().getHostAddress();
            Guest guest = connections.incrementAndGet() > MOST || !where.takes(address, socket.getPort()) ? null : guest(socket, address);
            if (guest == null) {
                connections.decrementAndGet();
                shut(socket);
                continue;
            }
            if (keeps(socket)) io.execute(() -> reads(guest, hears));
        }
    }

    /** A connection counts for its address until it has proved a known key or is gone. */
    private final class Guest {
        final Socket socket;
        final String address;
        private boolean counts = true;
        Guest(Socket socket, String address) { this.socket = socket; this.address = address; }
        void known() {
            synchronized (byAddress) {
                if (!counts) return;
                counts = false;
                byAddress.merge(address, -1, (all, one) -> all + one == 0 ? null : all + one);
            }
        }
    }

    /** Null: this address has as many already as one may have. */
    private Guest guest(Socket socket, String address) {
        synchronized (byAddress) {
            if (byAddress.getOrDefault(address, 0) >= EACH_OPEN) return null;
            byAddress.merge(address, 1, Integer::sum);
            return new Guest(socket, address);
        }
    }

    /** Reads what somebody wants here; the whole of it has HEAD_MS, however slowly it comes. */
    private void reads(Guest guest, Hears hears) {
        Socket socket = guest.socket;
        Object late = timers.set(() -> io.execute(() -> shut(socket)), HEAD_MS);
        boolean line = false;
        try {
            Upgrade request = Upgrade.read(socket);
            if (request.fromPage) return;
            if (!request.asks()) { request.refuse(); return; }
            if (Pairing.PATH.equals(request.target)) {
                Pairing door = Finding.pairing();
                line = door != null && door.upgrade(request, guest.address, () -> { guest.known(); connections.decrementAndGet(); });
                if (line) { timers.clear(late); open.remove(socket); } // from here on the pairing closes it
                return;
            }
            line = timers.set(() -> comes(guest, request, late, hears), 0) != null;
        } catch (IOException | RuntimeException nothing) { /* closed below */
        } finally { if (!line) { timers.clear(late); ended(guest); } }
    }

    private void ended(Guest guest) {
        shut(guest.socket);
        guest.known();
        connections.decrementAndGet();
    }

    /** A new device needs the number, then a free place, and only one that has both counts for its address. */
    private boolean place(Guest guest, boolean isNew, String target, Hears hears) {
        if (stopped || isNew && !hears.asks(target)) return false;
        if (unproved < MAX_OPEN && (!isNew || asking < MAX_NEW && hears.takes(guest.address))) return true;
        if (isNew) hears.full(guest.address);
        return false;
    }

    /** On My ID's thread: a place for it, or no answer at all. */
    private void comes(Guest guest, Upgrade request, Object late, Hears hears) {
        boolean isNew = NearAskWords.isAsk(request.target);
        if (!place(guest, isNew, request.target, hears)) {
            timers.clear(late);
            io.execute(() -> ended(guest));
            return;
        }
        unproved++;
        if (isNew) asking++;
        boolean[] given = new boolean[1];
        Runnable gives = () -> {
            if (given[0]) return;
            given[0] = true;
            unproved--;
            if (isNew) asking--;
            guest.known();
        };
        io.execute(() -> {
            DirectPipe pipe = null;
            try { pipe = isNew ? request.accept(NearAsk.MAX_WORD) : request.accept(); } catch (IOException | RuntimeException gone) { /* it went away */ }
            DirectPipe came = pipe;
            if (timers.set(() -> {
                timers.clear(late);
                if (came == null) { gives.run(); io.execute(() -> ended(guest)); return; }
                open.remove(guest.socket); // from here on the line closes it
                Pipe line = new Apart(came, timers, io, () -> { gives.run(); connections.decrementAndGet(); });
                if (isNew) hears.asked(line, guest.address);
                else hears.incoming(line, guest.address, known -> { if (known) gives.run(); });
            }, 0) == null) {
                // The service ended while the upgrade ran. The guest still owns the socket.
                timers.clear(late);
                ended(guest);
            }
        });
    }
}
