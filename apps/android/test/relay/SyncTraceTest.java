package com.teydralab.autark.android.relay;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Host-test the native gate, correlation, port generation and strict renderer allowlist. */
public final class SyncTraceTest {
    private static void check(boolean yes) {
        if (!yes) throw new AssertionError("phone sync trace");
    }

    public static void main(String[] args) {
        String tag = "0a".repeat(16);
        Map<String, Object> frame = Map.of("phoneSyncTrace", tag, "params", "private-params");
        String page = "phone-sync-pwa " + tag + " pwa-handler-start pwa-ms=42";
        check(SyncTrace.tag(frame) == null && !SyncTrace.pageLine(page));

        List<String> rows = new ArrayList<>();
        SyncTrace.enable(rows::add);
        check(tag.equals(SyncTrace.tag(frame)));
        check(SyncTrace.tag(Map.of("phoneSyncTrace", tag + " private-suffix")) == null);
        check(SyncTrace.tag(Map.of()) == null);
        SyncTrace.pageLine(page);
        check(rows.isEmpty()); // no received tagged call, nothing logged
        SyncTrace.receive(tag, "direct");
        SyncTrace.portQueued(tag, SyncTrace.generation());
        SyncTrace.portChanged();
        check(!SyncTrace.pageLine(page + " private-suffix"));
        check(SyncTrace.pageLine(page));
        SyncTrace.portReply(tag, true);
        check(rows.size() == 5);
        check(rows.get(2).contains("port-generation-change") && rows.get(2).contains("gen=1 expected-gen=0"));
        check(rows.get(3).contains("pwa-handler-start") && rows.get(3).endsWith("pwa-ms=42"));
        check(rows.stream().allMatch(row -> row.startsWith("phone-sync-trace " + tag + " ") && !row.contains("private")));
    }
}
