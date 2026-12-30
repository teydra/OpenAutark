// Owns: every company on this phone has its link at the same time, and one of them is on screen (CompanyLinks); a notice stays with
// its company (NoticeTag); and that the app goes this way (MainActivity, CompanyLink, NetworkWake, AppNotices – read from the
// sources, since they need Android).
// Never: a real link (relay/AddedPcTest) or which company may have one (LinkRuleTest).
package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Collections;

public final class CompanyLinksTest {
    private static int checks;

    public static void main(String[] args) throws Exception {
        switching();
        going();
        oneKey();
        notices();
        wiring();
        System.out.println("PASS company links: " + checks + " checks");
    }

    private static void switching() {
        CompanyLinks<String> links = new CompanyLinks<>();
        check(links.shown() == null && links.all().isEmpty() && links.of("c1") == null && links.of(null) == null, "a phone without a company has none");
        links.put("c1", "one");
        links.put("c2", "two");
        check(links.shown() == null, "a link that opens takes nobody's screen");
        links.show("c1");
        check("one".equals(links.shown()), "the one on screen");
        links.show("c2");
        check("two".equals(links.shown()) && "one".equals(links.of("c1")) && links.all().equals(Arrays.asList("one", "two")), "a switch keeps the old company's link");
        links.show(null);
        check(links.shown() == null && links.all().size() == 2, "without a company's page both go on");
        links.show("c9");
        check(links.shown() == null, "a company without a link shows none, not the one before");
    }

    private static void going() {
        CompanyLinks<String> links = new CompanyLinks<>();
        links.put("c1", "one");
        links.put("c2", "two");
        links.show("c1");
        check("two".equals(links.take("c2")) && "one".equals(links.shown()) && links.all().equals(Collections.singletonList("one")), "a company that is forgotten behind the screen takes only its link");
        check(links.take("c2") == null && links.take(null) == null, "it goes once");
        check("one".equals(links.put("c1", "new")) && "new".equals(links.shown()), "paired again: the old link comes back to be stopped, and the new one is on screen");
        check("new".equals(links.take("c1")) && links.shown() == null && links.all().isEmpty(), "the one on screen leaves it");
    }

    private static void oneKey() {
        CompanyLinks<String> links = new CompanyLinks<>();
        links.put("c1", "a:one");
        links.put("c2", "b:two");
        links.put("c3", "a:three");
        links.show("c3");
        check("a:one".equals(links.first(link -> link.startsWith("a:"))), "of two with one key the same one registers, whichever is on screen");
        links.take("c1");
        check("a:three".equals(links.first(link -> link.startsWith("a:"))), "when it goes, the next one does");
        check(links.first(link -> link.startsWith("x:")) == null, "nobody has this key");
    }

    private static void notices() {
        String one = NoticeTag.of("c1", "chat:1.1.2"), two = NoticeTag.of("c2", "chat:1.1.2"), old = "chat:1.1.2";
        check(!one.equals(two), "the same chat number in two companies is two notices");
        check("c1".equals(NoticeTag.company(one)) && "chat:1.1.2".equals(NoticeTag.own(one)), "an answer goes to the company it came from");
        check(NoticeTag.company(old) == null && old.equals(NoticeTag.own(old)) && old.equals(NoticeTag.of(null, old)), "a notice from an app before that names none");
        check(NoticeTag.company(null) == null && NoticeTag.own(null) == null, "a notice without a tag");
        check(NoticeTag.goesWith(one, "c1") && !NoticeTag.goesWith(two, "c1") && NoticeTag.goesWith(old, "c1"), "opening or forgetting a company clears its own notices only");
    }

    private static void wiring() throws Exception {
        String main = source("MainActivity.java"), link = source("CompanyLink.java"), wake = source("relay/NetworkWake.java"), notices = source("AppNotices.java");
        String leaves = part(main, "private void teardown() {", "\n    }\n"), ends = part(main, "private static void close(", "\n    }\n"), all = part(main, "private static void linkAll(", "\n    }\n");
        check(leaves.contains("show(null);") && !leaves.contains(".stop(") && !leaves.contains("CallNotice.clear"), "a page that leaves the screen ends no link and no ring");
        check(ends.contains("CompanyLink.LINKS.of(company)") && ends.contains("if (gone == link) show(null);") && ends.contains("CallNotice.clear(app, company);") && ends.contains("gone.stop(app);"), "exactly one company's link ends");
        check(all.contains("for (String company : LinkRule.opens(") && all.contains("rows.pairedOf(company), rows.portOf(company)") && all.contains(".connection.front(false)"), "every company gets its own link and origin, at the quiet pace");
        check(all.contains("if (CompanyLink.LINKS.of(company) != null) continue;"), "one that runs stays as it is");
        check(part(main, "private void open(PhoneConnection.Paired paired) {", "\n    }\n").contains("others();"), "with a screen the others open beside it");
        String open = part(link, "static CompanyLink open(", "\n    }\n");
        check(open.contains("NetworkWake.register(") && part(link, "void stop(Context", "\n    }\n").contains("NetworkWake.drop(connection)"), "each link hears of a new network as long as it runs");
        check(part(wake, "private static void wake() {", "\n    }\n").contains("for (PhoneConnection connection : TARGETS) connection.check();"), "a new network reaches all of them");
        check(open.contains("through("), "one with the device key of another uses its link");
        check(notices.contains("NoticeTag.of(company, "), "a notice carries its company");
        check(notices.split("new Intent\\(app, MainActivity.class\\)", -1).length == 3 && notices.split("OwnIntent.mark\\(app, new Intent\\(app, MainActivity.class\\)", -1).length == 3, "both notices carry the app's mark: without it a tap opens the chat of the same number in the company on screen");
        check(part(main, "private boolean arrive(", "\n    }\n").contains("if (route != null && !own && AppNotices.company(intent) != null && !AppNotices.company(intent).equals(companies.currentId())) route = null;"), "a used one opens no place of another company");
        check(part(main, "private boolean arrive(", "\n    }\n").contains("if (route != null && own && !brought(AppNotices.company(intent), accepted != null)) return true;"), "a tap opens its company first, and never its place in another one");
        String use = source("phoneuse/UseLink.java");
        check(use.contains("OneScreen.HERE.begins(this, ") && use.contains("OneScreen.HERE.ends(this, ") && use.contains("OneScreen.HERE.gone(this)"), "a step asks for the one screen as its own company's");
    }

    private static String source(String name) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android", name)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static String part(String text, String from, String to) {
        int start = text.indexOf(from), end = start < 0 ? -1 : text.indexOf(to, start);
        check(end > start, "still there: " + from);
        return text.substring(start, end);
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError("check " + checks + " failed: " + what);
    }
}
