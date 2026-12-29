package com.teydralab.autark.android.phonepc;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.os.Build;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** What LinuxHome and NetList have to ask Android: the processor, the APK's assets, the networks. The rest of them runs on any Linux, so tests run it there. */
final class AndroidPhone implements LinuxHome.Phone {
    private final Context context;
    private AndroidPhone(Context context) { this.context = context; }

    /** The phone's Linux in the app's own folder, outside backups. */
    static LinuxHome linux(Context any, int id) throws IOException {
        Context context = any.getApplicationContext();
        return new LinuxHome(new File(context.getNoBackupFilesDir(), Hosts.folder(id)), new File(context.getApplicationInfo().nativeLibraryDir), new AndroidPhone(context));
    }

    @Override public String[] abis() { return Build.SUPPORTED_ABIS; }
    @Override public InputStream asset(String name) throws IOException { return context.getAssets().open("phonepc/" + name); }
    @Override public String[] assets(String folder) throws IOException { String[] names = context.getAssets().list("phonepc/" + folder); return names == null ? new String[0] : names; }
    @Override public boolean online() { ConnectivityManager net = net(); return net == null || net.getActiveNetwork() != null; }
    @Override public List<String> nameServers() {
        List<String> servers = new ArrayList<>();
        ConnectivityManager net = net();
        Network active = net == null ? null : net.getActiveNetwork();
        LinkProperties link = active == null ? null : net.getLinkProperties(active);
        if (link != null) for (InetAddress server : link.getDnsServers()) if (!server.isLinkLocalAddress()) servers.add(server.getHostAddress());
        return servers;
    }
    private ConnectivityManager net() { return context.getSystemService(ConnectivityManager.class); }

    /** The networks as they are now, or null when they could not be read. May take seconds. */
    static EndedNets.Reading nets(Context context) {
        Map<String, List<String>> up = NetList.up();
        try { return up == null ? null : new EndedNets.Reading(up, known(context.getSystemService(ConnectivityManager.class))); } // Android is asked second: a network that ends meanwhile is no longer named
        catch (RuntimeException refused) { return null; }
    }

    @SuppressWarnings("deprecation") // what replaces getAllNetworks() only tells a listener, one network at a time
    private static Map<String, NetList.Known> known(ConnectivityManager net) {
        Map<String, NetList.Known> known = new HashMap<>();
        for (Network one : net.getAllNetworks()) {
            LinkProperties link = net.getLinkProperties(one);
            if (link != null && link.getInterfaceName() != null) known.put(link.getInterfaceName(), new NetList.Known(kind(net.getNetworkCapabilities(one)), gateway(link)));
        }
        return known;
    }

    /** A VPN names what carries it as well, so it is asked for first. */
    private static String kind(NetworkCapabilities can) {
        if (can == null) return "other";
        if (can.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return "vpn";
        if (can.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return "wifi";
        if (can.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) return "ethernet";
        return can.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ? "cellular" : "other";
    }

    /** The router of this network, IPv4 before IPv6; null where none is named, as on most mobile networks. */
    private static String gateway(LinkProperties link) {
        InetAddress found = null;
        for (RouteInfo route : link.getRoutes()) {
            InetAddress by = route.isDefaultRoute() ? route.getGateway() : null;
            if (by == null || by.isAnyLocalAddress()) continue;
            if (by instanceof Inet4Address) return NetList.text(by);
            if (found == null) found = by;
        }
        return NetList.text(found);
    }
}
