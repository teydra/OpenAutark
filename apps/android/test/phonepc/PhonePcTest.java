package com.teydralab.autark.android.phonepc;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.zip.GZIPOutputStream;

/**
 * The parts of the phone's Linux that need neither a phone nor a network: the archive reader, unpacking and removing files, the pinned
 * images and proot's command line. Run by .github/workflows/phone-pc.yml; LinuxHomeTest beside it installs the whole.
 */
public final class PhonePcTest {
    private static int checks;

    public static void main(String[] args) throws Exception {
        archive();
        guards();
        files();
        progress();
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

        for (String size : new String[] { "-5", "many", "", "99999999999999999999" }) {
            ByteArrayOutputStream tar = new ByteArrayOutputStream();
            entry(tar, "record", 'x', "", bytes(record("size", size)), 0644);
            entry(tar, "file", '0', "", new byte[10], 0644);
            refused(tar, "a size of <" + size + ">");
        }
    }

    /** What LinuxFiles does on a real disk. Windows has neither these permissions nor free links, so there it stays out, and says so. */
    private static void files() throws Exception {
        Path top = Files.createTempDirectory("phonepc-test");
        try {
            if (!top.getFileSystem().supportedFileAttributeViews().contains("posix")) { System.out.println("  left out here: permissions and links"); return; }
            Path outside = Files.createDirectory(top.resolve("outside"));
            Files.write(outside.resolve("kept"), bytes("kept"));

            ByteArrayOutputStream good = new ByteArrayOutputStream();
            entry(good, "bin", '5', "", new byte[0], 0555);
            entry(good, "bin/program", '0', "", bytes("program"), 0755);
            entry(good, "bin/again", '1', "bin/program", new byte[0], 0755);
            entry(good, "way-out", '2', outside.toString(), new byte[0], 0777);
            Path root = top.resolve("root");
            TarGz.read(packed(good), new LinuxFiles.Unpack(root));
            equal("rwxr-xr-x", PosixFilePermissions.toString(Files.getPosixFilePermissions(root.resolve("bin")))); // the app can still write there
            equal("rwxr-xr-x program", PosixFilePermissions.toString(Files.getPosixFilePermissions(root.resolve("bin/again"))) + " " + new String(Files.readAllBytes(root.resolve("bin/again")), StandardCharsets.UTF_8));
            for (char type : new char[] { '0', '1', '2', '5' }) {
                ByteArrayOutputStream bad = new ByteArrayOutputStream();
                entry(bad, "way-out/new", type, "bin/program", new byte[0], 0644);
                try { TarGz.read(packed(bad), new LinuxFiles.Unpack(root)); }
                catch (IOException right) { check(right.getMessage().startsWith("a link on the way"), right + ""); continue; }
                throw new AssertionError("went through a link: " + type);
            }

            // As programs inside leave it: folders their own user may not open, and links that lead out.
            Path closed = Files.createDirectories(root.resolve("closed/deeper"));
            Files.write(closed.resolve("file"), bytes("x"));
            LinuxFiles.mode(closed, 0);
            LinuxFiles.mode(closed.getParent(), 0);
            LinuxFiles.remove(root);
            check(!Files.exists(root), "all of it is gone");
            equal("[kept]", Arrays.toString(outside.toFile().list()));
            LinuxFiles.remove(root); // nothing there is nothing to do
        } finally { LinuxFiles.remove(top); }
    }

    private static void progress() throws Exception {
        Path told = Files.createTempFile("phonepc-test", "");
        try {
            for (String[] one : new String[][] { { "", "null" }, { "12/40 inst", "null" }, { "12/40 install\n", "[12, 40]" }, { "12/40 install\n39/40 ins", "[12, 40]" }, { "0/0 x\n".repeat(80) + "38/40 install\n", "[38, 40]" } }) {
                Files.write(told, bytes(one[0]));
                equal(one[1], Arrays.toString(LinuxHome.apkProgress(told.toFile())));
            }
        } finally { Files.delete(told); }
        check(LinuxHome.apkProgress(told.toFile()) == null, "no file yet");
    }

    private static void images() {
        equal("aarch64", LinuxImage.forAbis("arm64-v8a", "armeabi-v7a").arch);
        equal("x86_64", LinuxImage.forAbis("x86_64", "arm64-v8a").arch);
        check(LinuxImage.forAbis("armeabi-v7a", "armeabi") == null, "a 32-bit phone has none");
        LinuxImage image = LinuxImage.forAbis("arm64-v8a");
        for (String server : LinuxImage.SERVERS) check(server.startsWith("https://") && image.url(server).matches("https://.*/v3\\.\\d+/releases/aarch64/alpine-minirootfs-3\\.[0-9.]+-aarch64\\.tar\\.gz"), image.url(server));
        check(image.sha256.matches("[0-9a-f]{64}"), "a pinned hash");
        check(!image.stamp().equals(LinuxImage.forAbis("x86_64").stamp()), "another processor is another Linux");
    }

    private static void commandLine() {
        File libraries = new File("/data/app/x/lib/arm64");
        List<String> line = LinuxCommand.argv(libraries, new File("/data/root"), new File("/data/home"), new File("/data/links"), new File("/data/tmp"), Arrays.asList("/bin/sh", "-c", "echo $HOME; ls"));
        equal(new File(libraries, "libproot.so").getPath(), line.get(0));
        equal("echo $HOME; ls", line.get(line.size() - 1));
        equal(new File("/data/root").getPath(), line.get(line.indexOf("-r") + 1));
        check(line.contains(new File("/data/home").getPath() + ":/root") && line.contains("HOME=/root"), "people's work is the home inside, beside the Linux");
        int env = line.indexOf("/usr/bin/env");
        equal("-i", line.get(env + 1));
        check(line.indexOf("/bin/sh") > env, "the command comes after the clean environment");
        Map<String, String> outer = LinuxCommand.environment(libraries, new File("/data/links"), new File("/data/tmp"), "4.9.186-perf");
        equal(new File(libraries, "libproot-loader.so").getPath(), outer.get("PROOT_LOADER"));
        equal("[PROOT_LOADER, PROOT_TMP_DIR, PROOT_L2S_DIR, PATH]", outer.keySet().toString());
        check(line.contains(outer.get("PROOT_L2S_DIR")), "the folder of linked files is there inside, under the same path");
        for (String old : new String[] { "3.18.91+", "4.4.302-perf+", "4.7.0", "3.4.113" })
            equal("1", LinuxCommand.environment(libraries, new File("/data/links"), new File("/data/tmp"), old).get("PROOT_NO_SECCOMP"));
        for (String other : new String[] { "4.8.0", "4.14.357-openela", "4.19.191", "5.4.0", "6.1.75-android14", "10.2", "", "Linux", null })
            check(!LinuxCommand.environment(libraries, new File("/data/links"), new File("/data/tmp"), other).containsKey("PROOT_NO_SECCOMP"), "as before on " + other);
    }

    private static InputStream packed(ByteArrayOutputStream tar) throws IOException {
        ByteArrayOutputStream packed = new ByteArrayOutputStream();
        try (GZIPOutputStream gz = new GZIPOutputStream(packed)) { gz.write(tar.toByteArray()); gz.write(new byte[1024]); }
        return new ByteArrayInputStream(packed.toByteArray());
    }

    private static Map<String, String> read(ByteArrayOutputStream tar) throws IOException {
        Map<String, String> found = new TreeMap<>();
        TarGz.read(packed(tar), new TarGz.Sink() {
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
            TarGz.read(packed(tar), new TarGz.Sink() {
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
