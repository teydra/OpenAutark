package com.teydralab.autark.android.shell;

// Which service a stream asked for by its name (AOSP adb, docs/dev/services.md), and what each of them started.
// Owns: the names it knows and the plain answer to those it refuses; forwarded sockets; the list of running commands and
// open sockets, so that the server's end is also theirs.
// Never: changes how this phone's own adbd listens (root:, remount:, tcpip:, usb: get a line of text and nothing else).

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

final class AdbServerServices {
    /** What answers one stream. It is open already; when run() returns the stream is closed. */
    interface Service {
        void run(AdbServerStream stream) throws IOException, InterruptedException;
    }

    private static final int CONNECT = 10_000;

    private final AdbServerSystem system;
    private final Set<AdbServerSystem.Command> commands = ConcurrentHashMap.newKeySet();
    private final Set<AdbServerSystem.Peer> peers = ConcurrentHashMap.newKeySet();
    private volatile boolean over;

    AdbServerServices(AdbServerSystem system) { this.system = system; }

    /** Throws when there is no such service or it cannot begin: adb then says "error: closed". */
    Service open(String name) throws IOException {
        int colon = name.indexOf(':');
        String kind = colon < 0 ? name : name.substring(0, colon);
        String rest = colon < 0 ? "" : name.substring(colon + 1);
        if (kind.equals("shell") || kind.startsWith("shell,")) return shell(kind.split(","), rest);
        switch (kind) {
            case "exec": return new AdbServerShell(this, start(rest, false, null), false, false);
            case "sync": return stream -> new AdbServerSync(system, stream.in, stream.out).run();
            case "tcp": return forward(tcp(rest));
            case "localabstract":
            case "localfilesystem":
            case "localreserved": return forward(system.connect(name));
            case "reboot": return reboot(rest);
            case "root": return says("adbd cannot run as root in production builds\n");
            case "unroot": return says("adbd not running as root\n");
            case "remount": return says("remount needs root, which this connection does not have\n");
            case "tcpip":
            case "usb": return says("this connection is not adbd's own, so it cannot switch adbd to " + kind + "\n");
            case "reverse": return says(fail("reverse is not available on this connection"));
            default: throw new IOException("no service " + kind);
        }
    }

    // ------------------------------------------------------------------ commands

    private Service shell(String[] options, String line) throws IOException {
        boolean protocol = false;
        boolean terminal = line.isEmpty();
        String term = null;
        for (int i = 1; i < options.length; i++) {
            if (options[i].equals("v2")) protocol = true;
            else if (options[i].equals("raw")) terminal = false;
            else if (options[i].equals("pty")) terminal = true;
            else if (options[i].startsWith("TERM=")) term = options[i].substring("TERM=".length());
        }
        // -i prompts although its input is a pipe; +m keeps what it runs in its own process group, where Ctrl-C reaches it.
        String run = line.isEmpty() && terminal ? "exec sh +m -i" : line;
        return new AdbServerShell(this, start(run, protocol && !terminal, term), protocol, terminal);
    }

    private AdbServerSystem.Command start(String line, boolean ownStderr, String term) throws IOException {
        AdbServerSystem.Command command = system.start(line, ownStderr, term);
        commands.add(command);
        if (over) command.kill();
        return command;
    }

    /** The command has ended by itself. */
    void ended(AdbServerSystem.Command command) { commands.remove(command); }

    private Service reboot(String name) throws IOException {
        if (!name.matches("[a-z0-9,-]*")) throw new IOException("no such reboot");
        return new AdbServerShell(this, start("/system/bin/reboot " + name, false, null), false, false);
    }

    /** The server ends: whatever is still running hears that its user has gone. */
    void hangUp() {
        over = true;
        for (AdbServerSystem.Peer peer : peers) AdbServer.close(peer);
        for (AdbServerSystem.Command command : commands) command.hangUp();
    }

    void kill() {
        for (AdbServerSystem.Command command : commands) command.kill();
    }

    // ------------------------------------------------------------------ sockets (adb forward)

    private static AdbServerSystem.Peer tcp(String port) throws IOException {
        int number;
        try {
            number = Integer.parseInt(port);
            if (number < 1 || number > 65535) throw new NumberFormatException();
        } catch (NumberFormatException wrong) {
            throw new IOException("no such port");
        }
        Socket socket;
        try {
            socket = connect(new byte[] {127, 0, 0, 1}, number);
        } catch (IOException onlyNew) {
            socket = connect(new byte[] {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1}, number);
        }
        socket.setTcpNoDelay(true);
        Socket connected = socket;
        return new AdbServerSystem.Peer() {
            @Override public InputStream in() throws IOException { return connected.getInputStream(); }
            @Override public OutputStream out() throws IOException { return connected.getOutputStream(); }
            @Override public void close() throws IOException { connected.close(); }
        };
    }

    private static Socket connect(byte[] address, int port) throws IOException {
        Socket socket = new Socket();
        try {
            socket.connect(new InetSocketAddress(InetAddress.getByAddress(address), port), CONNECT);
            return socket;
        } catch (IOException refused) {
            socket.close();
            throw refused;
        }
    }

    private Service forward(AdbServerSystem.Peer peer) {
        peers.add(peer);
        if (over) AdbServer.close(peer);
        return stream -> {
            // adb knows no half-closed stream: the end of either side ends both.
            Thread there = AdbServer.daemon("adb forward " + stream.id, () -> {
                try {
                    copy(stream.in, peer.out());
                } catch (IOException over) {
                    // The socket is closed.
                } finally {
                    AdbServer.close(peer);
                }
            });
            try {
                copy(peer.in(), stream.out);
            } finally {
                stream.finish();
                AdbServer.close(peer);
                peers.remove(peer);
                there.join();
            }
        };
    }

    static void copy(InputStream from, OutputStream to) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        for (int read; (read = from.read(buffer)) >= 0; ) to.write(buffer, 0, read);
    }

    // ------------------------------------------------------------------ words

    private static Service says(String words) {
        return stream -> stream.out.write(words.getBytes(StandardCharsets.UTF_8));
    }

    /** The host's own way to be told no: FAIL, four hex digits of length, the words. */
    private static String fail(String words) {
        return "FAIL" + String.format("%04x", words.length()) + words;
    }
}
