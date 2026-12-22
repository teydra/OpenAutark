package com.teydralab.autark.android.phonepc;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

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
    static List<String> argv(File nativeLibraries, File root, File home, File temp, List<String> command) {
        List<String> line = new ArrayList<>();
        Collections.addAll(line, new File(nativeLibraries, "libproot.so").getPath(),
            "--kill-on-exit",   // an agent's background processes end with it, so none is left for Android to count
            "--link2symlink",   // apps may not make hard links; git and npm do
            "-0",               // the package tool asks for root; the process stays the app's own user
            "-r", root.getPath(),
            "-b", "/dev", "-b", "/dev/urandom:/dev/random", "-b", "/proc", "-b", "/sys",
            "-b", "/proc/self/fd:/dev/fd", "-b", "/proc/self/fd/0:/dev/stdin", "-b", "/proc/self/fd/1:/dev/stdout", "-b", "/proc/self/fd/2:/dev/stderr",
            "-b", temp.getPath() + ":/dev/shm", "-b", home.getPath() + ":" + HOME,
            "-w", HOME, "/usr/bin/env", "-i",
            "HOME=" + HOME, "USER=root", "LANG=C.UTF-8", "TERM=xterm-256color", "TMPDIR=/tmp", "PATH=" + PATH);
        line.addAll(command);
        return line;
    }

    /** What proot itself needs: its loader from the APK and a folder of the app for its own small files. */
    static Map<String, String> environment(File nativeLibraries, File temp) {
        Map<String, String> env = new LinkedHashMap<>();
        env.put("PROOT_LOADER", new File(nativeLibraries, "libproot-loader.so").getPath());
        env.put("PROOT_TMP_DIR", temp.getPath());
        env.put("PATH", "/system/bin");
        return env;
    }

    private LinuxCommand() { }
}
