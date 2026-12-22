package com.teydralab.autark.android.phonepc;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.zip.GZIPOutputStream;

/**
 * The parts of the phone's Linux that need no phone: the archive reader, the pinned images and proot's command line. Run by
 * .github/workflows/phone-pc.yml. "image <abi>" prints that image's address and hash, "command <libraries> <root> <home> <temp> <line>" the exact
 * command line, for the run of the arm64 build on a plain Linux.
 */
public final class PhonePcTest {
    private static int checks;

    public static void main(String[] args) throws Exception {
        if (args.length == 2 && args[0].equals("image")) { LinuxImage image = LinuxImage.forAbis(args[1]); System.out.println(image.url() + " " + image.sha256 + " " + String.join(",", LinuxImage.PACKAGES)); return; }
        if (args.length == 6 && args[0].equals("command")) {
            for (String part : LinuxCommand.argv(new File(args[1]), new File(args[2]), new File(args[3]), new File(args[4]), Arrays.asList("/bin/sh", "-c", args[5]))) System.out.print(part + "\0");
            return;
        }
        archive();
        guards();
        images();
        commandLine();
        System.out.println("PhonePcTest: " + checks + " checks passed");
    }

    private static void archive() throws Exception {
        String deep = String.join("/", java.util.Collections.nCopies(30, "folder")) + "/file.txt"; // 217 characters: only a pax record holds it
        ByteArrayOutputStream tar = new ByteArrayOutputStream();
        entry(tar, "./", '5', "", new byte[0], 0755);
        entry(tar, "./bin/", '5', "", new byte[0], 0755);
        entry(tar, "./bin/busybox", '0', "", bytes("program"), 0755);
        entry(tar, "./bin/sh", '2', "/bin/busybox", new byte[0], 0777);
        entry(tar, "bin/again", '1', "./bin/busybox", new byte[0], 0755);
        entry(tar, "record", 'x', "", bytes(record("path", deep)), 0644);
        entry(tar, "short", '0', "", new byte[1500], 0640);
        entry(tar, "dev/null", '3', "", new byte[0], 0666);
        entry(tar, "last", '0', "", bytes("end"), 0600);
        Map<String, String> found = read(tar);
        equal("dir 755", found.get("bin"));
        equal("file 755 7 program", found.get("bin/busybox"));
        equal("link /bin/busybox", found.get("bin/sh"));
        equal("same bin/busybox", found.get("bin/again"));
        check(found.get(deep).startsWith("file 640 1500"), "a pax path replaces the short one");
        check(!found.containsKey("short") && !found.containsKey("dev/null"), "no short name, no device");
        equal("file 600 3 end", found.get("last"));
        equal(6 + "", found.size() + "");
    }

    private static void guards() throws Exception {
        for (String bad : new String[] { "../out", "a/../../out", "a/.." }) {
            ByteArrayOutputStream tar = new ByteArrayOutputStream();
            entry(tar, bad, '0', "", bytes("x"), 0644);
            refused(tar, bad);
        }
        ByteArrayOutputStream outside = new ByteArrayOutputStream();
        entry(outside, "copy", '1', "../../etc/passwd", new byte[0], 0644);
        refused(outside, "a hard link out of the folder");
        equal("etc/passwd", TarGz.safe("//etc/./passwd"));

        ByteArrayOutputStream cut = new ByteArrayOutputStream();
        entry(cut, "file", '0', "", new byte[2000], 0644);
        byte[] half = Arrays.copyOf(cut.toByteArray(), 1024);
        ByteArrayOutputStream shorter = new ByteArrayOutputStream();
        shorter.write(half, 0, half.length);
        refused(shorter, "an archive that ends too early");

        byte[] wrong = cut.toByteArray();
        wrong[0] ^= 1;
        ByteArrayOutputStream changed = new ByteArrayOutputStream();
        changed.write(wrong, 0, wrong.length);
        refused(changed, "a header with a wrong checksum");
    }

    private static void images() {
        equal("aarch64", LinuxImage.forAbis("arm64-v8a", "armeabi-v7a").arch);
        equal("x86_64", LinuxImage.forAbis("x86_64", "arm64-v8a").arch);
        check(LinuxImage.forAbis("armeabi-v7a", "armeabi") == null, "a 32-bit phone has none");
        LinuxImage image = LinuxImage.forAbis("arm64-v8a");
        check(image.url().startsWith("https://dl-cdn.alpinelinux.org/alpine/v3.") && image.url().endsWith("-aarch64.tar.gz"), "the address names version and processor");
        check(image.sha256.matches("[0-9a-f]{64}"), "a pinned hash");
        check(!image.stamp("a").equals(image.stamp("b")), "another runtime is another stamp");
    }

    private static void commandLine() {
        File libraries = new File("/data/app/x/lib/arm64");
        List<String> line = LinuxCommand.argv(libraries, new File("/data/root"), new File("/data/home"), new File("/data/tmp"), Arrays.asList("/bin/sh", "-c", "echo $HOME; ls"));
        equal(new File(libraries, "libproot.so").getPath(), line.get(0));
        equal("echo $HOME; ls", line.get(line.size() - 1));
        equal(new File("/data/root").getPath(), line.get(line.indexOf("-r") + 1));
        check(line.contains(new File("/data/home").getPath() + ":/root") && line.contains("HOME=/root"), "people's work is the home inside, beside the Linux");
        int env = line.indexOf("/usr/bin/env");
        equal("-i", line.get(env + 1));
        check(line.indexOf("/bin/sh") > env, "the command comes after the clean environment");
        Map<String, String> outer = LinuxCommand.environment(libraries, new File("/data/tmp"));
        equal(new File(libraries, "libproot-loader.so").getPath(), outer.get("PROOT_LOADER"));
        equal("[PROOT_LOADER, PROOT_TMP_DIR, PATH]", outer.keySet().toString());
    }

    private static Map<String, String> read(ByteArrayOutputStream tar) throws IOException {
        ByteArrayOutputStream packed = new ByteArrayOutputStream();
        try (GZIPOutputStream gz = new GZIPOutputStream(packed)) { gz.write(tar.toByteArray()); gz.write(new byte[1024]); }
        Map<String, String> found = new TreeMap<>();
        TarGz.read(new ByteArrayInputStream(packed.toByteArray()), new TarGz.Sink() {
            @Override public void directory(String path, int mode) { found.put(path, "dir " + Integer.toOctalString(mode)); }
            @Override public void file(String path, int mode, long size, InputStream content) throws IOException {
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                byte[] buffer = new byte[100];
                for (int read; (read = content.read(buffer)) >= 0; ) body.write(buffer, 0, read);
                if (body.size() != size) throw new IOException("size");
                found.put(path, "file " + Integer.toOctalString(mode) + " " + size + " " + (size < 100 ? body.toString() : ""));
            }
            @Override public void symlink(String path, String target) { found.put(path, "link " + target); }
            @Override public void sameFile(String path, String earlier) { found.put(path, "same " + earlier); }
        });
        return found;
    }

    private static void refused(ByteArrayOutputStream tar, String what) {
        try {
            ByteArrayOutputStream packed = new ByteArrayOutputStream();
            try (GZIPOutputStream gz = new GZIPOutputStream(packed)) { gz.write(tar.toByteArray()); }
            TarGz.read(new ByteArrayInputStream(packed.toByteArray()), new TarGz.Sink() {
                @Override public void directory(String path, int mode) { }
                @Override public void file(String path, int mode, long size, InputStream content) { }
                @Override public void symlink(String path, String target) { }
                @Override public void sameFile(String path, String earlier) { }
            });
        } catch (IOException right) { checks++; return; }
        throw new AssertionError("not refused: " + what);
    }

    private static void entry(ByteArrayOutputStream tar, String name, char type, String link, byte[] body, int mode) {
        byte[] header = new byte[512];
        put(header, 0, name);
        put(header, 100, String.format("%07o", mode));
        put(header, 108, "0000000"); put(header, 116, "0000000");
        put(header, 124, String.format("%011o", body.length));
        put(header, 136, "00000000000");
        header[156] = (byte) type;
        put(header, 157, link);
        put(header, 257, "ustar"); put(header, 263, "00");
        Arrays.fill(header, 148, 156, (byte) ' ');
        int sum = 0;
        for (byte b : header) sum += b & 0xff;
        put(header, 148, String.format("%06o", sum));
        header[154] = 0;
        tar.write(header, 0, 512);
        tar.write(body, 0, body.length);
        int rest = (512 - body.length % 512) % 512;
        tar.write(new byte[rest], 0, rest);
    }

    private static String record(String key, String value) {
        String rest = " " + key + "=" + value + "\n";
        int length = rest.length();
        while (length != rest.length() + String.valueOf(length).length()) length++;
        return length + rest;
    }

    private static void put(byte[] into, int at, String text) { byte[] raw = bytes(text); System.arraycopy(raw, 0, into, at, raw.length); }
    private static byte[] bytes(String text) { return text.getBytes(StandardCharsets.UTF_8); }
    private static void equal(String want, String got) { check(want.equals(got), "wanted <" + want + ">, got <" + got + ">"); }
    private static void check(boolean right, String what) { if (!right) throw new AssertionError(what); checks++; }
}
