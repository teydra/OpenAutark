package com.teydralab.autark.android.phonepc;

/**
 * The small Linux the phone's agents live in (docs/PHONE_RUNTIME.md): Alpine's minimal root file system, 4 MB, one per processor.
 * Owns: the pinned version, size and SHA-256 of each, the servers that have it, the packages the agents need on top, and the
 * fingerprint that says whether an unpacked one is still the right one. Alpine's own package tool checks every package's signature
 * with the keys in this pinned base, so the hash here carries the whole chain, whichever server a file came from.
 * Never: follows a "latest" address.
 */
final class LinuxImage {
    static final String VERSION = "3.25.1";
    /** Node runs Autark's runtime; the rest is what agents reach for in a shell on any PC. */
    static final String[] PACKAGES = { "nodejs", "git", "bash", "ca-certificates", "curl", "ripgrep" };
    /** Alpine's own, then three from its list of mirrors (dl-cdn.alpinelinux.org/alpine/MIRRORS.txt) that answer over https, which Android wants. */
    static final String[] SERVERS = { "https://dl-cdn.alpinelinux.org/alpine", "https://mirrors.edge.kernel.org/alpine", "https://mirror.leaseweb.com/alpine", "https://ftp.halifax.rwth-aachen.de/alpine" };
    /** Raised when LinuxHome fills an unpacked base differently, so phones build theirs again. */
    private static final int LAYOUT = 1;

    final String arch;
    final long bytes;
    final String sha256;

    private LinuxImage(String arch, long bytes, String sha256) { this.arch = arch; this.bytes = bytes; this.sha256 = sha256; }

    private static final LinuxImage ARM64 = new LinuxImage("aarch64", 4048131L, "ec3045bc27d4fdb0a6f4405f7f8a71058477832225c03f853f062e949d442964");
    private static final LinuxImage X64 = new LinuxImage("x86_64", 3722961L, "b1382140c8e6c1b83d2aa7a1e2f1ea96d049110e9e75f79ea64af63ec0fa5a53");

    /** The image for the phone's processor (Build.SUPPORTED_ABIS, best first); null on a 32-bit phone, which has no Node or agent CLI. */
    static LinuxImage forAbis(String... abis) {
        for (String abi : abis) {
            if ("arm64-v8a".equals(abi)) return ARM64;
            if ("x86_64".equals(abi)) return X64;
        }
        return null;
    }

    String url(String server) { return branch(server) + "/releases/" + arch + "/alpine-minirootfs-" + VERSION + "-" + arch + ".tar.gz"; }

    /** /etc/apk/repositories for that server. */
    static String repositories(String server) { return branch(server) + "/main\n" + branch(server) + "/community\n"; }

    private static String branch(String server) { return server + "/v" + VERSION.substring(0, VERSION.lastIndexOf('.')); }

    /** Written once everything is in place; another base or package list makes a new one. */
    String stamp() { return LAYOUT + " " + VERSION + " " + arch + " " + String.join(",", PACKAGES); }
}
