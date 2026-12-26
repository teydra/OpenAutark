// Owns: one request that came to a listener of this phone on its own network (My ID, 24.12.2026): its head, whether it asks for a
// WebSocket, and the pipe it becomes.
// Never: decides who may come in (the listener before it, the handshake after it), answers anything but 101 and 404.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.io.InputStream;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

public final class Upgrade {
    /** What the request names behind the address ("/"). */
    public final String target;
    /** A web page always says its origin; no device of a person does. */
    public final boolean fromPage;
    private final Socket socket;
    private final InputStream input;
    private final String key;

    private Upgrade(Socket socket, InputStream input, String head) {
        this.socket = socket;
        this.input = input;
        String[] line = head.split("\r\n", 2)[0].split(" ");
        target = line.length == 3 && line[0].equals("GET") ? line[1] : null;
        fromPage = header(head, "origin") != null;
        String named = header(head, "sec-websocket-key");
        key = target != null && Entrance.upgrade(head) && named != null && named.length() <= 64 ? named : null;
    }

    /** Reads the head; throws when none comes. How long that may take is the caller's: closing the socket ends it. */
    public static Upgrade read(Socket socket) throws IOException {
        InputStream input = socket.getInputStream();
        return new Upgrade(socket, input, WebSocketClient.readHead(input));
    }

    public boolean asks() { return key != null; }

    /** 101: from here on it is a pipe. */
    public DirectPipe accept() throws IOException { return DirectPipe.accepted(socket, input, key); }

    /** 101 for a device that asks to join My ID: no message on it is longer than `most`. */
    public DirectPipe accept(int most) throws IOException { return DirectPipe.accepted(socket, input, key, most); }

    /** 404, for whatever asks for anything else here. */
    public void refuse() throws IOException {
        socket.getOutputStream().write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
        socket.close();
    }

    private static String header(String head, String name) {
        for (String line : head.split("\r\n")) {
            int colon = line.indexOf(':');
            if (colon > 0 && line.substring(0, colon).trim().equalsIgnoreCase(name)) return line.substring(colon + 1).trim();
        }
        return null;
    }
}
