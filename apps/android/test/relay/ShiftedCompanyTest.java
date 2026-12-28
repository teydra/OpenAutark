// New Company IDs over a loopback introduction server, with desktop's signed fixture.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.ConnectionAddress;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.TimeUnit;

public final class ShiftedCompanyTest {
    private static final String ID = "529280952";
    private static final String CHALLENGE = "{\"t\":\"challenge\",\"n\":\"n\",\"max\":2,\"companyNumbers\":1}";
    private static final RelayLink.Events EVENTS = new RelayLink.Events() {
        public void presence(boolean online) {}
        public void down(String reason) {}
    };

    public static void main(String[] args) throws Exception {
        Map<String,Object> fixture = Json.object(Files.readString(Paths.get(System.getProperty("autark.android"), "../desktop/test/link-vectors/company-v1.json")));
        String pub = Json.str(map(fixture.get("keys")), "company");
        String phone = Json.str(map(fixture.get("keys")), "phone");
        byte[] seed = new byte[32];
        Arrays.fill(seed, (byte) 0x11);
        Map<String,Object> key = Json.map("pub", pub);
        Map<String,Object> grant = Json.map("company", Json.map("key", key), "cert", map(fixture.get("cert")).get("value"),
                "row", map(fixture.get("row")).get("value"), "me", Json.map("user", 2, "device", 3));
        Membership old = Membership.of(grant, phone);
        check(!old.shifted && old.companyId.equals(Crypto.companyId(pub)));
        key.put("shifted", "true");
        check(Membership.of(grant, phone) == null);
        key.put("shifted", true);
        Membership fresh = Membership.of(grant, phone);
        check(fresh.shifted && ID.equals(fresh.companyId));
        Membership saved = Membership.read(Json.object(Json.write(fresh.json())), null);
        check(saved.shifted && ID.equals(saved.companyId));
        check(!Crypto.codeOk(ID) && Crypto.shiftedCompanyId(ID) && Crypto.shiftedCompanyId("994429225"));
        check(ConnectionAddress.code("529 280 952").equals(ID));
        String target = pub + "#" + ID;
        check(ConnectionAddress.code("https://openautark.com/pair/#" + target).equals(target));
        check(Proofs.means(Proofs.cert(saved.cert, phone), ID, "company", 0));
        check(!Proofs.means(Proofs.cert(saved.cert, phone), ID, "personal", 2));
        for (Membership member : new Membership[] {fresh, saved, old}) {
            try (FakeWs ws = new FakeWs(FakeWs.Mode.RELAY_ANSWERS)) {
                ws.challenge = CHALLENGE;
                RelayLink link = new RelayLink(seed, Collections.emptyMap(), member, EVENTS);
                link.connect(ws.url());
                Map<String,Object> hello = next(ws);
                check(Boolean.FALSE.equals(hello.get("findable")) && hello.containsKey("cert"));
                if (member.shifted) {
                    Map<String,Object> have = next(ws);
                    check("company".equals(have.get("t")) && "have".equals(have.get("op")));
                    check(Json.map("company", pub, "number", ID).equals(have.get("claim")));
                    ws.push(Json.write(Json.map("t", "number", "ref", have.get("ref"), "yes", false)));
                }
                check(ws.texts.poll(100, TimeUnit.MILLISECONDS) == null && link.isUp());
                link.close();
            }
        }
        try (FakeWs ws = new FakeWs(FakeWs.Mode.RELAY_ANSWERS)) {
            ws.challenge = CHALLENGE;
            RelayLink link = new RelayLink(Crypto.newSeed(), Collections.emptyMap(), EVENTS);
            link.connect(ws.url());
            next(ws);
            String box = Crypto.b64url(Crypto.x25519Pair()[1]);
            Map<String,Object> entry = Json.map("pub", phone, "box", box, "boxSig",
                    Crypto.b64url(Crypto.sign(seed, Crypto.utf8("wf-relay-v1|box|" + box))), "cert", saved.cert);
            ws.foundEntries = Json.write(Collections.singletonList(entry));
            java.util.List<RelayLink.Found> matches = link.find(PairTarget.of(target));
            check(matches.size() == 1);
            String wanted = matches.get(0).fingerprint;
            Map<String,Object> find = next(ws);
            check(find.size() == 4 && find.containsKey("ref") && "company".equals(find.get("kind")) && ID.equals(find.get("id")));
            check(link.find(PairTarget.of(target), wanted).size() == 1);
            check(wanted.equals(next(ws).get("fp")));
            check(link.find(PairTarget.of(phone + "#" + ID)).isEmpty());
            check(link.find(PairTarget.of("994429225")).isEmpty());
            entry.put("boxSig", "broken");
            ws.foundEntries = Json.write(Collections.singletonList(entry));
            check(link.find(PairTarget.of(ID)).isEmpty());
            link.close();
        }
        for (boolean direct : new boolean[]{true, false}) {
            try (FakeWs ws = new FakeWs(FakeWs.Mode.RELAY_ANSWERS)) {
                if (!direct) ws.challenge = CHALLENGE;
                ws.directOnly = direct;
                RelayLink link = new RelayLink(seed, Collections.emptyMap(), EVENTS);
                try { link.connect(ws.url()); check(direct); }
                catch (RelayLink.UpdateRequired expected) {
                    check(!direct && !link.isUp() && expected.getMessage().contains("server needs an update"));
                }
                check(Boolean.TRUE.equals(next(ws).get("directOnly")));
                if (!direct) { check(ws.texts.isEmpty()); continue; }
                try { link.find(PairTarget.of(ID)); throw new AssertionError("downgrade"); }
                catch (IOException expected) { check(ws.texts.isEmpty()); }
                link.close();
            }
        }
        System.out.println("ShiftedCompanyTest passed");
    }

    private static Map<String,Object> next(FakeWs ws) throws Exception { return Json.object(ws.texts.poll(3, TimeUnit.SECONDS)); }
    @SuppressWarnings("unchecked")
    private static Map<String,Object> map(Object value) { return (Map<String,Object>) value; }
    private static void check(boolean yes) { if (!yes) throw new AssertionError(); }
}
