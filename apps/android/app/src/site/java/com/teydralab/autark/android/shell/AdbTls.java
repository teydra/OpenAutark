package com.teydralab.autark.android.shell;

import android.annotation.SuppressLint;
import android.net.ssl.SSLSockets;
import android.os.Build;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Principal;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import javax.net.ssl.KeyManager;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509ExtendedKeyManager;
import javax.net.ssl.X509TrustManager;

/**
 * TLS 1.3 to the phone's own adbd with Android's own TLS: Autark shows its certificate, adbd's is new at each start and proves nothing.
 * Written from AOSP packages/modules/adb (Apache-2.0): tls/tls_connection.cpp (version, both sides show a certificate) and
 * pairing_connection/pairing_connection.cpp (the exporter's label with its closing zero byte, no context, 64 bytes).
 * Owns: the socket to 127.0.0.1, the handshake, the exported bytes. Never: any other host, or a word about who answered. While pairing the six
 * digits prove it; while connecting nothing does, so what is sent to adbd must hold no secret.
 * The exporter is public from Android 12 on (SSLSockets.exportKeyingMaterial, API 31). Android 11 has it only as a hidden method.
 */
final class AdbTls {
    private static final String LABEL = "adb-label\0";
    private static final int CONNECT_MS = 5_000;

    /** Whether this phone can pair at all. */
    static boolean here() { return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S; }

    static Socket reach(int port, int waitMs) throws IOException {
        if (!here()) throw new AdbFailure(AdbFailure.Kind.TOO_OLD, "Android " + Build.VERSION.RELEASE);
        Socket socket = new Socket();
        try {
            socket.connect(new InetSocketAddress(InetAddress.getByAddress(new byte[] {127, 0, 0, 1}), port), CONNECT_MS);
            socket.setTcpNoDelay(true);
            socket.setSoTimeout(waitMs);
            return socket;
        } catch (IOException | IllegalArgumentException nobody) {
            socket.close();
            throw new AdbFailure(AdbFailure.Kind.NOT_THERE, "nothing answers on port " + port, nobody);
        }
    }

    /** Puts TLS on the socket; closing the result closes both. A new context each time, because a resumed session would show no certificate. */
    static SSLSocket over(Socket plain, AdbKey key) throws IOException {
        try {
            SSLContext context = SSLContext.getInstance("TLSv1.3");
            context.init(new KeyManager[] {new Shown(key)}, new TrustManager[] {new Anyone()}, null);
            SSLSocket socket = (SSLSocket) context.getSocketFactory().createSocket(plain, "127.0.0.1", plain.getPort(), true);
            socket.setEnabledProtocols(new String[] {"TLSv1.3"});
            socket.setSoTimeout(plain.getSoTimeout());
            socket.startHandshake();
            return socket;
        } catch (GeneralSecurityException broken) {
            throw new AdbFailure(AdbFailure.Kind.PROTOCOL, "this phone's TLS cannot be set up", broken);
        }
    }

    /** 64 bytes only the two ends of this connection have. */
    static byte[] exported(SSLSocket socket) throws IOException {
        byte[] bytes = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? SSLSockets.exportKeyingMaterial(socket, LABEL, null, 64) : null;
        if (bytes == null) throw new AdbFailure(AdbFailure.Kind.PROTOCOL, "TLS gave no exported key");
        return bytes;
    }

    /** Words an IOException of the socket as a kind; an AdbFailure stays what it is. */
    static AdbFailure failure(IOException broken, String doing) {
        if (broken instanceof AdbFailure) return (AdbFailure) broken;
        AdbFailure.Kind kind = broken instanceof SocketTimeoutException ? AdbFailure.Kind.TIMEOUT : AdbFailure.Kind.PROTOCOL;
        return new AdbFailure(kind, doing + ": " + broken, broken);
    }

    /** Always shows Autark's certificate: adbd's list of keys it knows is only a hint, and an unknown key must end as its clear refusal. */
    private static final class Shown extends X509ExtendedKeyManager {
        private final AdbKey key;
        Shown(AdbKey key) { this.key = key; }
        @Override public String chooseClientAlias(String[] types, Principal[] issuers, Socket socket) { return AdbKey.NAME; }
        @Override public X509Certificate[] getCertificateChain(String alias) { return new X509Certificate[] {key.certificate}; }
        @Override public PrivateKey getPrivateKey(String alias) { return key.secret; }
        @Override public String[] getClientAliases(String type, Principal[] issuers) { return new String[] {AdbKey.NAME}; }
        @Override public String[] getServerAliases(String type, Principal[] issuers) { return null; }
        @Override public String chooseServerAlias(String type, Principal[] issuers, Socket socket) { return null; }
    }

    /** adbd's certificate is made anew at each start and known to nobody; see the class for what stands in its place. */
    @SuppressLint("CustomX509TrustManager")
    private static final class Anyone implements X509TrustManager {
        @SuppressLint("TrustAllX509TrustManager")
        @Override public void checkClientTrusted(X509Certificate[] chain, String type) { }
        @SuppressLint("TrustAllX509TrustManager")
        @Override public void checkServerTrusted(X509Certificate[] chain, String type) { }
        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }
}
