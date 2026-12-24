package com.teydralab.autark.android.phonepc;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The command line that runs a program in the phone's Linux: proot from the APK, the unpacked Linux as "/", the phone's /dev, /proc
 * and /sys. Android lets an app run only programs that came with its APK (targetSdk 29 and up, SELinux execute_no_trans); proot
 * is one, and its loader maps every other program into a process of its own, which Android allows.
 * Owns: proot's arguments and both environments (proot's own and the one inside). Never: starts anything, or passes the app's
 * environment on to what runs inside.
 */
final class LinuxCommand {
    /** Where the folder for people's work (LinuxHome.home) stands inside: the home of the one user there, so what an agent keeps in "~"
     *  – sign-ins, git's settings, clones – stays when the Linux itself is rebuilt. ssh takes this path from /etc/passwd, not from $HOME. */
    static final String HOME = "/root";
    static final String PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

    /** libproot.so … env -i … command. `nativeLibraries` is ApplicationInfo.nativeLibraryDir. */
    static List<String> argv(File nativeLibraries, File root, File home, File links, File temp, List<String> command) {
        List<String> line = new ArrayList<>();
        Collections.addAll(line, new File(nativeLibraries, "libproot.so").getPath(),
            "--kill-on-exit",   // an agent's background processes end with it, so none is left for Android to count
            "--link2symlink",   // apps may not make hard links; git and npm do (environment() says where they go)
            "-0",               // the package tool asks for root; the process stays the app's own user
            "-r", root.getPath(),
            "-b", "/dev", "-b", "/dev/urandom:/dev/random", "-b", "/proc", "-b", "/sys",
            "-b", "/proc/self/fd:/dev/fd", "-b", "/proc/self/fd/0:/dev/stdin", "-b", "/proc/self/fd/1:/dev/stdout", "-b", "/proc/self/fd/2:/dev/stderr",
            "-b", temp.getPath() + ":/dev/shm", "-b", home.getPath() + ":" + HOME, "-b", links.getPath(),
            "-w", HOME, "/usr/bin/env", "-i",
            "HOME=" + HOME, "USER=root", "LANG=C.UTF-8", "TERM=xterm-256color", "TMPDIR=/tmp", "PATH=" + PATH);
        line.addAll(command);
        return line;
    }

    /**
     * What proot itself needs: its loader from the APK, a folder of the app for its own small files, and `links`. A file with two names
     * is for proot one file kept aside and two links that name its place on the phone. Kept beside the first name, as proot does by
     * itself, that place was lost as soon as a folder moved or the Linux was rebuilt, and with it the objects of a cloned repository
     * (22.12.2026). So all of them lie in one folder that never moves and that is shown inside under its own path (argv).
     * `kernel` is the phone's own, as uname names it ("4.9.186-…").
     */
    static Map<String, String> environment(File nativeLibraries, File links, File temp, String kernel) {
        Map<String, String> env = new LinkedHashMap<>();
        env.put("PROOT_LOADER", new File(nativeLibraries, "libproot-loader.so").getPath());
        env.put("PROOT_TMP_DIR", temp.getPath());
        env.put("PROOT_L2S_DIR", links.getPath());
        if (filterComesFirst(kernel)) env.put("PROOT_NO_SECCOMP", "1");
        env.put("PATH", "/system/bin");
        return env;
    }

    /**
     * proot has the kernel stop a program only at the system calls it must change (seccomp). Before Linux 4.8 the kernel asks that filter
     * before it reports the call, since then after it. proot 5.1.107.105 follows both orders, but in the old one it ended itself with
     * everything in it as soon as Node asked for the network's interfaces (Android 8.0, kernel 3.18: "IS_IN_SYSENTER(tracee)", 23.12.2026).
     * There it goes without the filter and stops at every call: slower, and the same on every kernel. A name nobody can read changes nothing.
     */
    static boolean filterComesFirst(String kernel) {
        Matcher version = Pattern.compile("^(\\d{1,4})\\.(\\d{1,4})").matcher(kernel == null ? "" : kernel);
        if (!version.find()) return false;
        int major = Integer.parseInt(version.group(1));
        return major < 4 || major == 4 && Integer.parseInt(version.group(2)) < 8;
    }

    private LinuxCommand() { }
}
