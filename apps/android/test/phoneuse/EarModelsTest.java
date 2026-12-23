package com.teydralab.autark.android.phoneuse;

import com.sun.net.httpserver.HttpServer;
import com.teydralab.autark.android.UpdateFetch;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** The live ear's models on their way onto the phone, against a server of this test: only the pinned file, whole or not at all. */
public final class EarModelsTest {
    private static int checks;
    private static Path base;

    public static void main(String[] args) throws Exception {
        catalogue();
        base = Files.createTempDirectory("ear-models");
        try {
            comesWhole();
            takesNothingElse();
            putsAwayWhatBrokeOff();
        } finally { delete(base.toFile()); }
        System.out.println("EarModelsTest: " + checks + " checks passed");
    }

    private static void catalogue() {
        Set<String> seen = new HashSet<>();
        for (EarModels.Pack pack : EarModels.ALL) {
            check(seen.add(pack.language) && seen.add(pack.name));
            check(pack.sha256.matches("[0-9a-f]{64}") && pack.bytes > 1_000_000 && pack.bytes < 100_000_000 && pack.unpacked > pack.bytes && pack.unpacked < 250_000_000);
            check(CommandWords.languages().contains(pack.language)); // a model whose words nobody looks for hears nothing
        }
        for (String language : Arrays.asList("de", "en", "es", "fr", "it", "pl", "tr", "ru", "pt", "nl", "cs", "hi")) check(EarModels.of(language) != null);
        check(EarModels.of("de-AT") == EarModels.of("de") && EarModels.of("en_US") == EarModels.of("EN"));
        check(EarModels.of(null) == null && EarModels.of("") == null && EarModels.of("xx") == null && EarModels.of("deu") == null);
        check(EarModels.FROM.startsWith("https://"));
    }

    private static void comesWhole() throws Exception {
        byte[] zip = zip("small-xx/", "am/final.mdl", "conf/model.conf", "README");
        EarModels.Pack pack = pack("small-xx", zip, 3 * 1000);
        try (Server server = new Server(zip)) {
            EarModels models = new EarModels(base.toFile(), server.address);
            check(models.ready(pack) == null && models.fits(pack));
            models.fetch(pack, (read, waiting) -> { });
            File place = models.ready(pack);
            check(place != null && new File(place, "am/final.mdl").length() == 1000 && new File(place, "README").isFile());
            check(server.asked.equals("/small-xx.zip") && !new File(base.toFile(), ".new").exists());
            Files.delete(new File(place, "conf/model.conf").toPath()); // a model with a hole is none, and comes again
            check(models.ready(pack) == null);
            models.fetch(pack, (read, waiting) -> { });
            check(models.ready(pack) != null);
        }
    }

    private static void takesNothingElse() throws Exception {
        byte[] zip = zip("small-yy/", "a", "b");
        refused(new EarModels.Pack("yy", "small-yy", zip.length, hash(new byte[1]), 2000), zip); // another file of the same size
        refused(pack("small-yy", zip, 1500), zip); // more in it than there was
        refused(pack("small-yy", zip, 2500), zip); // less
        byte[] climbs = zip("small-yy/", "a", "../../outside");
        refused(pack("small-yy", climbs, 2000), climbs);
        byte[] other = zip("elsewhere/", "a", "b");
        refused(pack("small-yy", other, 2000), other);
        check(!base.resolve("outside").toFile().exists() && !base.getParent().resolve("outside").toFile().exists());
    }

    private static void putsAwayWhatBrokeOff() throws Exception {
        Path left = Files.createDirectories(base.resolve(".new/files"));
        Files.write(left.resolve("half"), new byte[10]);
        byte[] zip = zip("small-zz/", "a");
        EarModels.Pack pack = pack("small-zz", zip, 1000);
        try (Server server = new Server(zip)) {
            EarModels models = new EarModels(base.toFile(), server.address);
            models.fetch(pack, (read, waiting) -> { });
            check(models.ready(pack) != null && !new File(models.ready(pack), "half").exists());
        }
        // The network went away and only mobile data is left: LiveEars interrupts, and the try ends at once instead of waiting on.
        EarModels.Pack gone = pack("small-gone", zip, 1000);
        EarModels models = new EarModels(base.toFile(), "http://127.0.0.1:1/");
        long began = System.nanoTime();
        try {
            models.fetch(gone, (read, waiting) -> { if (waiting) Thread.currentThread().interrupt(); });
            check(false);
        } catch (IOException ended) { check(!(ended instanceof UpdateFetch.Refused)); }
        check(System.nanoTime() - began < 4_000_000_000L && models.ready(gone) == null && !new File(base.toFile(), ".new").exists());
        Thread.interrupted();
    }

    private static void refused(EarModels.Pack pack, byte[] zip) throws Exception {
        try (Server server = new Server(zip)) {
            EarModels models = new EarModels(base.toFile(), server.address);
            try { models.fetch(pack, (read, waiting) -> { }); check(false); }
            catch (UpdateFetch.Refused right) { check(models.ready(pack) == null && !new File(base.toFile(), pack.name).exists() && !new File(base.toFile(), ".new").exists()); }
        }
    }

    /** Each file holds 1,000 bytes. */
    private static byte[] zip(String top, String... names) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry(top));
            for (String name : names) { zip.putNextEntry(new ZipEntry(top + name)); zip.write(new byte[1000]); }
        }
        return out.toByteArray();
    }

    private static EarModels.Pack pack(String name, byte[] zip, long unpacked) throws Exception { return new EarModels.Pack("xx", name, zip.length, hash(zip), unpacked); }

    private static String hash(byte[] bytes) throws Exception {
        StringBuilder hex = new StringBuilder();
        for (byte one : MessageDigest.getInstance("SHA-256").digest(bytes)) hex.append(String.format("%02x", one));
        return hex.toString();
    }

    private static final class Server implements AutoCloseable {
        final HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        final String address;
        volatile String asked;
        Server(byte[] file) throws IOException {
            server.createContext("/", exchange -> {
                asked = exchange.getRequestURI().getPath();
                exchange.sendResponseHeaders(200, file.length);
                exchange.getResponseBody().write(file);
                exchange.close();
            });
            server.start();
            address = "http://127.0.0.1:" + server.getAddress().getPort() + "/";
        }
        @Override public void close() { server.stop(0); }
    }

    private static void delete(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File one : List.of(inside)) delete(one);
        file.delete();
    }

    private static void check(boolean right) {
        checks++;
        if (!right) throw new AssertionError("check " + checks);
    }
}
