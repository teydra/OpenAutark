// Owns: hearing that the phone's default network changed (B-084) – one ConnectivityManager callback per process; a new
// network, the loss of the current one or another network taking over calls check() on the PhoneConnection of every company, so
// each link proves itself within seconds instead of after the 65 s watchdog. My ID hears it beside the company (also), and before both the lines to the public relays (Finding). Needs ACCESS_NETWORK_STATE in the manifest.
// Never: polls, keeps a connection itself, or reads anything about the network beyond which one is the default.
// The only relay/* file with Android imports (the others compile on a host JVM for the tests).
package com.teydralab.autark.android.relay;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArraySet;

public final class NetworkWake extends ConnectivityManager.NetworkCallback {
    private static NetworkWake registered;
    private static final Set<PhoneConnection> TARGETS = new CopyOnWriteArraySet<>();
    private static volatile Runnable also;
    private Network last;
    private boolean seen;

    private NetworkWake() {}

    /** `connection` hears of a change from now on, beside those that do already; the callback registers the first time. */
    public static synchronized void register(Context context, PhoneConnection connection) {
        TARGETS.add(connection);
        listen(context);
    }

    /** A stopped connection hears nothing any more. */
    public static void drop(PhoneConnection connection) { TARGETS.remove(connection); }

    /** Whoever else hears of it, with a company on this phone or without one: My ID (person/Start). Null: nobody. */
    public static synchronized void also(Context context, Runnable wake) {
        also = wake;
        if (wake != null) listen(context);
    }

    private static void listen(Context context) {
        if (registered != null) return;
        ConnectivityManager manager = context.getApplicationContext().getSystemService(ConnectivityManager.class);
        if (manager == null) return;
        NetworkWake callback = new NetworkWake();
        try { manager.registerDefaultNetworkCallback(callback); registered = callback; }
        catch (RuntimeException error) { /* no permission or too many callbacks: resume and the watchdog still check */ }
    }

    @Override public void onAvailable(Network network) { changed(network); }

    @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities capabilities) { changed(network); }

    @Override public synchronized void onLost(Network network) {
        if (!network.equals(last)) return;
        last = null;
        wake();
    }

    /** The first callback after registering names the network the link already uses; every other network is news. */
    private synchronized void changed(Network network) {
        if (network.equals(last)) return;
        boolean first = !seen;
        seen = true;
        last = network;
        if (!first) wake();
    }

    private static void wake() {
        Finding.moved();
        for (PhoneConnection connection : TARGETS) connection.check();
        Runnable other = also;
        if (other != null) other.run();
    }
}
