// Owns: the report's redaction on this phone against the vectors the desktop's redactor runs too
// (apps/desktop/test/redact-vectors/redact-v1.json). Never: rules of its own.
package com.teydralab.autark.android.feedback;

import com.teydralab.autark.android.relay.Json;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;

public final class FeedbackRedactTest {
    public static void main(String[] args) throws Exception {
        String file = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "../desktop/test/redact-vectors/redact-v1.json")), StandardCharsets.UTF_8);
        List<?> cases = (List<?>) Json.object(file).get("cases");
        for (Object each : cases) {
            Map<?, ?> one = (Map<?, ?>) each;
            StringBuilder in = new StringBuilder();
            for (Object piece : (List<?>) one.get("in")) in.append(piece);
            String out = FeedbackRedact.text(in.toString());
            if (!out.equals(one.get("out"))) throw new AssertionError(one.get("why") + ": " + out);
            if (!FeedbackRedact.text(out).equals(out)) throw new AssertionError(one.get("why") + ": redacted again it changed");
        }
        if (cases.size() < 20) throw new AssertionError("only " + cases.size() + " vectors");
        System.out.println(cases.size() + " feedback redaction vectors passed.");
    }
}
