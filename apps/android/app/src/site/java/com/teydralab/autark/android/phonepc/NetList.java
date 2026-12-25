package com.teydralab.autark.android.phonepc;

import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * This phone's own networks and addresses, as one JSON list for the runtime in the phone's Linux: Android hides them from that Linux
 * (apps/desktop src/runtime/devices/phone-nets.ts reads the list, and says what each word in it means there).
 * Owns: which interface counts, its kind and the text. Never: asks Android's ConnectivityManager itself – AndroidPhone brings what that
 * one knows, so this runs on any computer –, or writes an address into a log. Reading the interfaces took up to 3.8 s on a busy machine
 * (DirectPipe.ownNets, 23 December 2026), so whoever calls this does it on a thread of its own.
 */
final class NetList {
    /** What ConnectivityManager says of the network on one interface. `gateway` may be null. */
    static final class Known {
        final String kind, gateway;
        Known(String kind, String gateway) { this.kind = kind; this.gateway = gateway; }
    }

    /**
     * No network of Android's own stands on the interface a phone gives its Wi-Fi on with; its name says so (on two bands at once it is a
     * bridge, "ap_br_" and the first interface). A mobile network is not taken for one: that one may have a 10.x address too.
     */
    private static final Pattern HOTSPOT = Pattern.compile("(?:ap_br_)?(?:wlan|swlan|ap|softap)\\d+");
    /** What the runtime takes, too; with it nothing in the list needs a JSON escape. */
    private static final Pattern NAME = Pattern.compile("[\\w.:-]{1,32}"), ADDRESS = Pattern.compile("[0-9A-Fa-f.:]+");

    private NetList() { }

    /** Every interface that is up, with its addresses and their prefix ("192.168.1.23/24"), by name; loopback is none. Null: they could not be read. */
    static Map<String, List<String>> up() {
        try { return each(NetworkInterface.getNetworkInterfaces(), NetList::add); }
        catch (SocketException | RuntimeException e) { return null; } // a phone that does not say
    }

    /** Puts one interface into the list, if it belongs there. */
    interface Reader<T> { void add(T one, Map<String, List<String>> found) throws SocketException; }

    /** All of them, read one by one. One that leaves while it is read (a change of network is just when that happens) is no network any more: the others still count. */
    static <T> Map<String, List<String>> each(Enumeration<T> all, Reader<T> reader) {
        Map<String, List<String>> found = new LinkedHashMap<>();
        while (all != null && all.hasMoreElements()) {
            try { reader.add(all.nextElement(), found); } catch (SocketException left) { /* the next one */ }
        }
        return found;
    }

    private static void add(NetworkInterface one, Map<String, List<String>> found) throws SocketException {
        if (!one.isUp() || one.isLoopback()) return;
        List<String> addresses = new ArrayList<>();
        for (InterfaceAddress at : one.getInterfaceAddresses()) {
            String address = text(at.getAddress());
            if (address != null && at.getNetworkPrefixLength() >= 0) addresses.add(address + "/" + at.getNetworkPrefixLength());
        }
        if (!addresses.isEmpty()) found.put(one.getName(), addresses);
    }

    /**
     * The list as text. `known`: Android's networks by interface. `gone`: the interface of a network that just ended, or null – its address
     * may stand there a moment longer and is of no use, unless Android has a network on it again.
     */
    static String json(Map<String, List<String>> up, Map<String, Known> known, String gone) {
        StringBuilder text = new StringBuilder("[");
        for (Map.Entry<String, List<String>> one : up.entrySet()) {
            String name = one.getKey();
            Known by = known.get(name);
            if (!NAME.matcher(name).matches() || by == null && name.equals(gone)) continue;
            text.append(text.length() > 1 ? "," : "").append("{\"name\":\"").append(name).append("\",\"kind\":\"")
                .append(by != null ? by.kind : HOTSPOT.matcher(name).matches() ? "hotspot" : "other").append("\",\"addresses\":[");
            String comma = "";
            for (String address : one.getValue()) { text.append(comma).append('"').append(address).append('"'); comma = ","; }
            text.append(']');
            if (by != null && by.gateway != null) text.append(",\"gateway\":\"").append(by.gateway).append('"');
            text.append('}');
        }
        return text.append(']').toString();
    }

    /** An address without the interface Java hangs on a link-local one ("fe80::1%wlan0"). */
    static String text(InetAddress address) {
        String all = address == null ? null : address.getHostAddress();
        if (all == null) return null;
        int scope = all.indexOf('%');
        String bare = scope < 0 ? all : all.substring(0, scope);
        return ADDRESS.matcher(bare).matches() ? bare : null;
    }
}
