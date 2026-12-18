// Owns: driving the APK's own relay classes from a host JVM for the relay interop harness (PC ↔ phone through the meeting server).
// identity-sync P5: pairing takes a code (a Company ID or My ID) – the harness prints the 4-digit code and waits until a device of the company accepts.
// Never: substitutes for a real Android device test – no WebView, no Android networking stack.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.Membership;
import com.teydralab.autark.android.relay.PhoneConnection;
import com.teydralab.autark.android.relay.UiFiles;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Map;

public final class PhoneHarness {
    public static void main(String[] args) throws Exception {
        if (args.length >= 4 && args[0].equals("pair")) {
            try {
                PhoneConnection.Pairing pairing = new PhoneConnection.Pairing();
                // the account picked after a Company ID ("new": one made there), as PairScreens hands it on
                if (args.length >= 5) pairing.whoJoins = () -> pairing.choose(args[4], args.length >= 6 && args[5].equals("new"));
                PhoneConnection.Paired paired = PhoneConnection.pair(args[1], args[2], "Harness phone", pairing,
                        (code, pcName, joining) -> System.out.println(Json.write(Json.map("code", code, "pcName", pcName, "joining", joining))));
                Files.write(Paths.get(args[3]), Json.write(Json.map("relay", paired.relay, "seed", paired.seed, "deviceId", paired.deviceId,
                        "pcs", Json.parse(paired.pcsJson()), "company", paired.company == null ? null : paired.company.json(),
                        "companyKey", paired.company == null ? null : paired.company.privateKey)).getBytes(StandardCharsets.UTF_8));
                System.out.println(Json.write(Json.map("ok", true, "deviceId", paired.deviceId, "pc", paired.pcs.get(0).fingerprint, "pcName", paired.pcs.get(0).name)));
            } catch (java.io.IOException error) {
                System.out.println(Json.write(Json.map("ok", false, "error", error.getMessage())));
            }
            return;
        }
        if (args.length >= 4 && args[0].equals("run")) {
            Map<String, Object> saved = Json.object(new String(Files.readAllBytes(Paths.get(args[1])), StandardCharsets.UTF_8));
            PhoneConnection.Paired paired = new PhoneConnection.Paired(Json.str(saved, "relay"), Json.str(saved, "seed"), Json.str(saved, "deviceId"),
                    PhoneConnection.Paired.pcsOf(saved.get("pcs")), Membership.read(saved.get("company"), Json.str(saved, "companyKey")));
            PhoneConnection connection = new PhoneConnection(paired, (text, connected) ->
                    System.out.println(Json.write(Json.map("status", text, "connected", connected))));
            String origin = connection.start(Integer.parseInt(args[2]), args[3], new UiFiles(path -> null)); // no interface: data paths only
            System.out.println(Json.write(Json.map("origin", origin, "phone", connection.self())));
            BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
            String line;
            while ((line = in.readLine()) != null) {
                if (line.equals("nudge")) connection.nudge();
                if (line.equals("linked")) System.out.println(Json.write(Json.map("linked", connection.pageLink().linked()))); // P8: frames, no streams
                if (line.equals("stop")) break;
            }
            connection.stop();
            return;
        }
        System.err.println("usage: pair <relay> <code> <file> [account] [new] | run <file> <port> <gate>");
        System.exit(2);
    }
}
