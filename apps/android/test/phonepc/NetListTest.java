package com.teydralab.autark.android.phonepc;

import java.net.InetAddress;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The phone's networks as the runtime in its Linux hears them: what Android knows of an interface wins, a hotspot is known by its name
 * alone, the interface of a network that ended is left out until Android has one there again, and no name or address breaks the line.
 * Run by apps/android/test.ps1 and .github/workflows/phone-pc.yml; the reader is apps/desktop test/unit/devices/phone-nets.test.ts,
 * and PhonePcService's half – which change is told – runs on the emulator (tools/phonepc).
 */
public final class NetListTest {
    private static int checks;

    public static void main(String[] args) throws Exception {
        Map<String, List<String>> up = new LinkedHashMap<>();
        Map<String, NetList.Known> known = new LinkedHashMap<>();
        same("[]", NetList.json(up, known, null), "no network");

        up.put("wlan0", Arrays.asList("192.0.2.23/24", "2001:db8:0:0:0:0:0:7/64"));
        up.put("rmnet_data0", Collections.singletonList("10.0.2.15/30"));
        up.put("tun0", Collections.singletonList("198.51.100.4/32"));
        known.put("wlan0", new NetList.Known("wifi", "192.0.2.1"));
        known.put("rmnet_data0", new NetList.Known("cellular", null));
        known.put("tun0", new NetList.Known("vpn", null));
        String wifi = "{\"name\":\"wlan0\",\"kind\":\"wifi\",\"addresses\":[\"192.0.2.23/24\",\"2001:db8:0:0:0:0:0:7/64\"],\"gateway\":\"192.0.2.1\"}";
        String rest = "{\"name\":\"rmnet_data0\",\"kind\":\"cellular\",\"addresses\":[\"10.0.2.15/30\"]},{\"name\":\"tun0\",\"kind\":\"vpn\",\"addresses\":[\"198.51.100.4/32\"]}";
        same("[" + wifi + "," + rest + "]", NetList.json(up, known, null), "each network with its kind, its addresses and its router");

        same("[" + wifi + "," + rest + "]", NetList.json(up, known, "wlan0"), "Android has a network there: the one before may be gone, this one is not");
        known.remove("wlan0");
        same("[" + rest + "]", NetList.json(up, known, "wlan0"), "Wi-Fi ended and its address still stands there: not told, and not taken for a hotspot");

        up.clear(); known.clear();
        for (String name : new String[] { "wlan1", "swlan0", "ap0", "softap0", "ap_br_wlan1", "ap_br_swlan0", "ap_br_softap0", "rmnet_data1", "wlan", "ap_br_", "p2p-wlan0-0", "dummy0" }) up.put(name, Collections.singletonList("10.0.0.1/24"));
        String kinds = NetList.json(up, known, null).replaceAll("\\{\"name\":\"([^\"]+)\",\"kind\":\"([a-z]+)\",\"addresses\":\\[\"10.0.0.1/24\"\\]\\}", "$1 $2");
        same("[wlan1 hotspot,swlan0 hotspot,ap0 hotspot,softap0 hotspot,ap_br_wlan1 hotspot,ap_br_swlan0 hotspot,ap_br_softap0 hotspot,rmnet_data1 other,wlan other,ap_br_ other,p2p-wlan0-0 other,dummy0 other]", kinds, "a hotspot by its name; a private address alone makes none");

        up.clear();
        up.put("a\",\"kind\":\"wifi", Collections.singletonList("10.0.0.1/24"));
        up.put("eth0", Collections.singletonList("10.0.0.2/24"));
        same("[{\"name\":\"eth0\",\"kind\":\"other\",\"addresses\":[\"10.0.0.2/24\"]}]", NetList.json(up, known, null), "a name that would break the line is left out, the next one stands without a comma before it");

        same("192.0.2.9", NetList.text(InetAddress.getByName("192.0.2.9")), "IPv4 as it is");
        same(null, NetList.text(null), "no router");
        InetAddress local = java.net.Inet6Address.getByAddress(null, new byte[] { (byte) 0xfe, (byte) 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1 }, 7);
        check(local.getHostAddress().contains("%"), "Java hangs the interface on it: " + local.getHostAddress());
        same("fe80:0:0:0:0:0:0:1", NetList.text(local), "and this takes it off");

        Map<String, List<String>> read = NetList.each(Collections.enumeration(Arrays.asList("rmnet_data0", "wlan0", "swlan0")), (name, found) -> {
            if (name.equals("wlan0")) throw new java.net.SocketException("No such device");
            found.put(name, Collections.singletonList("10.0.0.1/24"));
        });
        same("[rmnet_data0, swlan0]", read.keySet().toString(), "an interface that leaves while it is read is skipped, the others are told");

        Map<String, List<String>> here = NetList.up(); // of the computer this runs on
        check(here != null, "the interfaces here can be read");
        for (Map.Entry<String, List<String>> one : here.entrySet()) for (String address : one.getValue()) {
            check(address.matches("[0-9a-f.:]+/\\d{1,3}"), one.getKey() + " has an address with its prefix");
            check(!address.startsWith("127.") && !address.startsWith("0:0:0:0:0:0:0:1/"), "loopback is no network");
        }
        System.out.println("NetListTest: " + checks + " checks passed");
    }

    private static void check(boolean right, String what) { checks++; if (!right) throw new AssertionError(what); }
    private static void same(Object expected, Object actual, String what) { checks++; if (!java.util.Objects.equals(expected, actual)) throw new AssertionError(what + ": expected " + expected + ", got " + actual); }
}
