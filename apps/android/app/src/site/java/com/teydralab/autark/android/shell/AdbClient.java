package com.teydralab.autark.android.shell;

import android.os.SystemClock;
import java.io.Closeable;
import java.io.EOFException;
import java.io.IOException;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSocket;

/**
 * A connection to the phone's own adbd, for commands as Android's shell user.
 * Written from AOSP packages/modules/adb (Apache-2.0): docs/dev/protocol.md (CNXN, STLS, TLS, CNXN) and daemon/auth.cpp (an unknown key is
 * refused only after the client's side of the handshake is done, so it shows at the first read).
 * Owns: the way in, the time limits, the closing. Never: finding the port, pairing (AdbPairing), or a secret in a command – adbd's side of
 * the connection proves nothing about itself.
 */
final class AdbClient implements Closeable {
    private static final int WAIT_MS = 10_000;
    /** Android 14's adbd can drop a new connection together with the one that closed just before it (AdbPort looks whether the port answers). */
    private static final int AGAIN_MS = 300;

    private final SSLSocket socket;
    private final AdbWire wire;
    /** What adbd says it is: "device::ro.product.name=…;features=…". */
    final String banner;

    private AdbClient(SSLSocket socket, AdbWire wire, String banner) { this.socket = socket; this.wire = wire; this.banner = banner; }

    /**
     * Blocks, so not on the main thread. port is the one of Wireless debugging itself, new each time it is switched on.
     * Fails with NOT_PAIRED, NOT_THERE, TIMEOUT, TOO_OLD or PROTOCOL.
     */
    static AdbClient connect(int port, AdbKey key) throws AdbFailure {
        Socket plain = null;
        try {
            plain = AdbTls.reach(port, WAIT_MS);
            if (!asksForTls(plain)) {
                plain.close();
                SystemClock.sleep(AGAIN_MS);
                plain = AdbTls.reach(port, WAIT_MS);
                if (!asksForTls(plain)) throw new AdbFailure(AdbFailure.Kind.PROTOCOL, "adbd hung up twice before its first word");
            }
            AdbWire.Packet hello;
            SSLSocket tls;
            AdbWire wire;
            try {
                tls = AdbTls.over(plain, key);
                wire = new AdbWire(tls.getInputStream(), tls.getOutputStream());
                hello = wire.read();
            } catch (SSLException | EOFException refused) {
                throw new AdbFailure(AdbFailure.Kind.NOT_PAIRED, "adbd refused the key: " + refused, refused);
            }
            if (hello.command != AdbWire.CNXN) throw new AdbFailure(AdbFailure.Kind.PROTOCOL, "adbd answered " + hello.name() + " after TLS");
            return new AdbClient(tls, wire, new String(hello.data, StandardCharsets.UTF_8));
        } catch (IOException broken) {
            try { if (plain != null) plain.close(); } catch (IOException ignored) { /* it is broken already */ }
            throw AdbTls.failure(broken, "connecting");
        }
    }

    private static boolean asksForTls(Socket plain) throws IOException { return new AdbWire(plain.getInputStream(), plain.getOutputStream()).asksForTls(); }

    /**
     * Runs a command and waits for its end, at most ms. After a failure the connection is closed: connect again.
     * What should outlive the command needs its own session and no hold on the output: setsid something </dev/null >/dev/null 2>&1 &
     */
    synchronized AdbWire.Answer run(String command, long ms) throws AdbFailure {
        long end = SystemClock.elapsedRealtime() + ms;
        try {
            return wire.run(command, () -> {
                long left = end - SystemClock.elapsedRealtime();
                if (left <= 0) throw new SocketTimeoutException("no end after " + ms + " ms");
                socket.setSoTimeout((int) Math.min(left, Integer.MAX_VALUE));
            });
        } catch (IOException broken) {
            close();
            throw AdbTls.failure(broken, "running a command");
        }
    }

    /** Also from another thread, to end a run that waits. */
    @Override public void close() {
        try { socket.close(); } catch (IOException ignored) { /* closed either way */ }
    }
}
