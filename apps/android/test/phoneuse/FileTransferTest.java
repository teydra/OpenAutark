package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.*;

public final class FileTransferTest {
    private static final String ID = "0123456789abcdef0123456789abcdef";
    private static void test(boolean ok) { if (!ok) throw new AssertionError(); }
    private static void expects(String code, Call call) throws Exception {
        try { call.run(); throw new AssertionError("Expected " + code); }
        catch (FileTransfer.Refused error) { if (!code.equals(error.code)) throw error; }
    }
    private interface Call { Object run() throws Exception; }
    public static void main(String[] args) throws Exception {
        Path home = Files.createTempDirectory("autark-files-test");
        Path root = Files.createDirectory(home.resolve("share")), staging = home.resolve("stage");
        AtomicLong clock = new AtomicLong();
        AtomicBoolean allowed = new AtomicBoolean(false);
        List<Path> landed = new ArrayList<>();
        FileTransfer files = new FileTransfer(clock::get, landed::add);
        Object peer = new Object();
        try {
            expects("off", () -> files.call(peer, Json.map("action", "list", "path", "."), root, staging, allowed::get, () -> true));
            allowed.set(true);
            expects("bad_request", () -> FileTransfer.resolve(root, "DCIM/../x"));
            expects("forbidden", () -> FileTransfer.resolve(root, "Android/data/private"));
            byte[] data = new byte[FileTransfer.CHUNK + 19];
            new Random(2).nextBytes(data);
            Files.write(root.resolve("source"), data);
            Map<?, ?> open = (Map<?, ?>) files.call(peer, Json.map("action", "pull", "path", "source", "id", ID), root, staging, allowed::get, () -> true);
            test(((Number) open.get("size")).intValue() == data.length);
            Map<String, Object> step = Json.map("action", "chunk", "id", ID, "offset", 0);
            expects("not_found", () -> files.call(new Object(), step, root, staging, allowed::get, () -> true));
            Map<?, ?> first = (Map<?, ?>) files.call(peer, step, root, staging, allowed::get, () -> true);
            test(Arrays.equals(Arrays.copyOfRange(data, 0, FileTransfer.CHUNK), Base64.getDecoder().decode((String) first.get("data"))));
            allowed.set(false);
            expects("off", () -> files.call(peer, step, root, staging, allowed::get, () -> true));
            allowed.set(true);
            Map<?, ?> last = (Map<?, ?>) files.call(peer, Json.map("action", "chunk", "id", ID, "offset", FileTransfer.CHUNK), root, staging, allowed::get, () -> true);
            test(Arrays.equals(Arrays.copyOfRange(data, FileTransfer.CHUNK, data.length), Base64.getDecoder().decode((String) last.get("data"))));
            Map<?, ?> finish = (Map<?, ?>) files.call(peer, Json.map("action", "finish", "id", ID, "offset", data.length), root, staging, allowed::get, () -> true);
            String hash = (String) finish.get("sha256");
            test(hash.length() == 64);
            for (boolean valid : new boolean[]{false, true}) {
                files.call(peer, Json.map("action", "push", "path", "target", "id", ID, "size", data.length), root, staging, allowed::get, () -> true);
                for (int offset = 0; offset < data.length; offset += FileTransfer.CHUNK) {
                    byte[] piece = Arrays.copyOfRange(data, offset, Math.min(offset + FileTransfer.CHUNK, data.length));
                    files.call(peer, Json.map("action", "chunk", "id", ID, "offset", offset,
                        "data", Base64.getEncoder().encodeToString(piece)), root, staging, allowed::get, () -> true);
                }
                test(!Files.exists(root.resolve("target")));
                Call end = () -> files.call(peer, Json.map("action", "finish", "id", ID, "offset", data.length, "sha256", valid ? hash : "wrong"), root, staging, allowed::get, () -> true);
                if (valid) end.run(); else expects("conflict", end);
                test(Files.exists(root.resolve("target")) == valid);
            }
            test(Arrays.equals(data, Files.readAllBytes(root.resolve("target"))));
            // 6A1: only the finished push goes to the media scan – not the pull, not the push with a wrong hash.
            test(landed.equals(List.of(root.toRealPath().resolve("target")))); // resolve() hands out real paths (CI temp dirs are 8.3 short names)
            files.call(peer, Json.map("action", "push", "path", "expired", "id", ID, "size", 0), root, staging, allowed::get, () -> true);
            files.sweep();
            test(files.open()); // SharedFiles looks after it until it ends
            clock.set(FileTransfer.IDLE_MS);
            files.sweep();
            test(!files.open());
            expects("not_found", () -> files.call(peer, Json.map("action", "abort", "id", ID), root, staging, allowed::get, () -> true));
            try (var entries = Files.list(staging)) { test(entries.findAny().isEmpty()); }

            String resume = ID + ID, second = "1123456789abcdef0123456789abcdef";
            AtomicBoolean firstLink = new AtomicBoolean(true);
            files.call(peer, Json.map("action", "push", "path", "resumed", "id", ID, "size", data.length, "resume", resume), root, staging, allowed::get, firstLink::get);
            files.call(peer, Json.map("action", "chunk", "id", ID, "offset", 0,
                "data", Base64.getEncoder().encodeToString(Arrays.copyOfRange(data, 0, FileTransfer.CHUNK))),
                root, staging, allowed::get, firstLink::get);
            firstLink.set(false);
            Object reconnected = new Object();
            Map<?, ?> resumed = (Map<?, ?>) files.call(reconnected, Json.map("action", "push", "path", "resumed", "id", second,
                "size", data.length, "resume", resume), root, staging, allowed::get, () -> true);
            test(((Number) resumed.get("offset")).longValue() == FileTransfer.CHUNK);
            files.call(reconnected, Json.map("action", "chunk", "id", second, "offset", FileTransfer.CHUNK,
                "data", last.get("data")), root, staging, allowed::get, () -> true);
            files.call(reconnected, Json.map("action", "finish", "id", second, "offset", data.length, "sha256", hash),
                root, staging, allowed::get, () -> true);
            test(Arrays.equals(data, Files.readAllBytes(root.resolve("resumed"))));
            Files.delete(root.resolve("resumed"));

            files.call(peer, Json.map("action", "pull", "path", "source", "id", ID, "offset", FileTransfer.CHUNK),
                root, staging, allowed::get, () -> true);
            files.call(peer, Json.map("action", "chunk", "id", ID, "offset", FileTransfer.CHUNK), root, staging, allowed::get, () -> true);
            Map<?, ?> end2 = (Map<?, ?>) files.call(peer, Json.map("action", "finish", "id", ID, "offset", data.length),
                root, staging, allowed::get, () -> true);
            test(hash.equals(end2.get("sha256")));

            for (int i = 0; i < 105; i++) Files.createFile(root.resolve(String.format("pic-%03d", i)));
            Map<?, ?> list = (Map<?, ?>) files.call(peer, Json.map("action", "list", "path", "."), root, staging, allowed::get, () -> true);
            test(((List<?>) list.get("entries")).size() == 100 && "pic-099".equals(list.get("next")));
            Map<?, ?> page2 = (Map<?, ?>) files.call(peer, Json.map("action", "list", "path", ".", "after", list.get("next")), root, staging, allowed::get, () -> true);
            test(((List<?>) page2.get("entries")).size() == 7 && page2.get("next") == null);
            System.out.println("FileTransferTest passed");
        } finally {
            files.clear(true);
            try (var paths = Files.walk(home)) {
                for (Path path : paths.sorted(Comparator.reverseOrder()).toArray(Path[]::new)) Files.delete(path);
            }
        }
    }
}
