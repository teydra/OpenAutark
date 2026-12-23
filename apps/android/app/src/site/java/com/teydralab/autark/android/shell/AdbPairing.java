package com.teydralab.autark.android.shell;

import java.io.IOException;
import java.net.Socket;
import javax.net.ssl.SSLSocket;

/**
 * Pairs Autark with the phone it runs on, with the six digits of Wireless debugging > Pair device with pairing code.
 * Owns: the one connection for it. Never: finding the port, or keeping or logging the code.
 */
final class AdbPairing {
    private static final int WAIT_MS = 15_000;

    /**
     * Blocks, so not on the main thread. port is the one shown under the code, a different one from the port for connecting.
     * Returns the phone's adb id, which its mDNS service names begin with. Fails with WRONG_CODE, NOT_THERE, TIMEOUT, TOO_OLD or PROTOCOL.
     */
    static String pair(int port, String code, AdbKey key) throws AdbFailure {
        if (!code.matches("[0-9]{6}")) throw new AdbFailure(AdbFailure.Kind.WRONG_CODE, "not six digits");
        try (Socket plain = AdbTls.reach(port, WAIT_MS); SSLSocket tls = AdbTls.over(plain, key)) {
            return AdbPairingTalk.run(tls.getInputStream(), tls.getOutputStream(), code, AdbTls.exported(tls), key.publicKey());
        } catch (IOException broken) {
            throw AdbTls.failure(broken, "pairing");
        }
    }
}
