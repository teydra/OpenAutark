package com.teydralab.autark.android.shell;

// Finds the port on which the phone's own adbd listens; it is a new one each time wireless debugging or its pairing window opens.
// Owns: the search over mDNS, the way adb itself does it (0.1 to 0.3 s in the probe; trying every port took 8 s).
// Never: another device's port. Others in the network announce theirs too, so only an address of this phone counts, and
// the port must answer on the loopback, which is the only way AdbClient and AdbPairing go.

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;
import android.os.SystemClock;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.TimeUnit;

final class AdbPort {
    static final String CONNECT = "_adb-tls-connect._tcp", PAIR = "_adb-tls-pairing._tcp";

    private AdbPort() { }

    /** The port, or 0 when none showed in time. Blocks, so not on the main thread. */
    static int find(Context context, String type, long ms) {
        NsdManager nsd = context.getSystemService(NsdManager.class);
        if (nsd == null) return 0;
        long end = SystemClock.elapsedRealtime() + ms;
        Search search = new Search(nsd, type);
        try {
            for (long left; (left = end - SystemClock.elapsedRealtime()) > 0; ) {
                NsdServiceInfo one = search.found.poll(left, TimeUnit.MILLISECONDS);
                if (one == null) break;
                int port = resolve(nsd, one, Math.min(2_000, Math.max(1, end - SystemClock.elapsedRealtime())));
                if (port == 0) continue;
                if (answers(port)) return port;
                // An announcement can outlive its port by a moment. Switched on again right after, wireless debugging has the same name and another port, and no search tells of it anew: asked again, the name leads there.
                Thread.sleep(300);
                search.found.add(one);
            }
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        } finally {
            search.stop();
        }
        return 0;
    }

    /**
     * Keeps a search open until the answer is run, for as long as the person is on Android's page. Up to Android 13 the phone's
     * mDNS service ends ten seconds after the last search, and what adbd announced ends with it; adbd announces its port once,
     * when wireless debugging comes on. A person who switched it on within these ten seconds was paired, and then no port was
     * found (run 51270176509, Android 13).
     */
    static Runnable awake(Context context) {
        NsdManager nsd = Build.VERSION.SDK_INT > 33 ? null : context.getSystemService(NsdManager.class);
        return nsd == null ? () -> { } : new Search(nsd, CONNECT)::stop;
    }

    private static final class Search implements NsdManager.DiscoveryListener {
        final BlockingQueue<NsdServiceInfo> found = new LinkedBlockingQueue<>();
        private final NsdManager nsd;

        Search(NsdManager nsd, String type) { this.nsd = nsd; nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, this); }

        void stop() { try { nsd.stopServiceDiscovery(this); } catch (IllegalArgumentException never) { /* it did not start */ } }

        @Override public void onServiceFound(NsdServiceInfo one) { found.add(one); }
        @Override public void onServiceLost(NsdServiceInfo one) { }
        @Override public void onDiscoveryStarted(String of) { }
        @Override public void onDiscoveryStopped(String of) { }
        @Override public void onStartDiscoveryFailed(String of, int error) { }
        @Override public void onStopDiscoveryFailed(String of, int error) { }
    }

    /** One after the other: before Android 14 a second resolve at the same time fails. */
    private static int resolve(NsdManager nsd, NsdServiceInfo one, long ms) throws InterruptedException {
        SynchronousQueue<Integer> answer = new SynchronousQueue<>();
        nsd.resolveService(one, new NsdManager.ResolveListener() {
            @Override public void onResolveFailed(NsdServiceInfo of, int error) { say(0); }
            @Override public void onServiceResolved(NsdServiceInfo of) {
                boolean own = false;
                try { own = of.getHost() != null && NetworkInterface.getByInetAddress(of.getHost()) != null; } catch (IOException unknown) { /* not ours */ }
                say(own ? of.getPort() : 0);
            }
            private void say(int port) { new Thread(() -> { try { answer.offer(port, ms, TimeUnit.MILLISECONDS); } catch (InterruptedException late) { /* nobody waits */ } }).start(); }
        });
        Integer port = answer.poll(ms, TimeUnit.MILLISECONDS);
        return port == null ? 0 : port;
    }

    private static boolean answers(int port) {
        try (Socket socket = new Socket()) { socket.connect(new InetSocketAddress("127.0.0.1", port), 500); return true; } catch (IOException closed) { return false; }
    }
}
