// Owns: host checks of the words that sound like an order (CommandWords) and of what the live ear makes of a growing line (LiveWords):
// each language's own way to say it in the middle of a sentence, the everyday words that only look alike, and an order told once.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.phoneuse.CommandWords.Kind;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.TreeSet;

public final class CommandWordsTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    /** The kinds in a line, each once, by name. */
    private static String kinds(String language, String line) {
        TreeSet<String> kinds = new TreeSet<>();
        for (CommandWords.Hit hit : new CommandWords(Collections.singleton(language)).in(line)) kinds.add(hit.kind.name());
        return String.join(" ", kinds);
    }

    private static void says(String language, String line, String kinds) {
        String got = kinds(language, line);
        check(got.equals(kinds), language + " '" + line + "': " + got + " instead of " + kinds);
    }

    public static void main(String[] args) {
        everyLanguage();
        lookAlikes();
        sounds();
        lines();
        System.out.println("CommandWordsTest: " + assertions + " assertions passed");
    }

    private static void everyLanguage() {
        says("en", "we talked for hours, call Thomas because it is late", "CALL");
        says("en", "and then send it to Anna please", "SEND");
        says("en-GB", "Add this to the task so it gets done", "TASK");
        says("en", "I am late, join the meeting for me", "MEETING");
        says("en", "that's it", "DONE");
        says("de", "ich war gestern dort ruf doch bitte mal schnell die Anna an weil", "CALL");
        says("de-AT", "Kannst du Maria anrufen und fragen", "CALL");
        check(new CommandWords(Collections.singleton("de")).in("ruf bitte Anna an").size() == 1, "one call, though two phrases begin at its ruf");
        check(new CommandWords(Collections.singleton("de")).in("ruf bitte Anna an und ruf mal Ben an").size() == 2, "two calls");
        says("de", "schick das an Anna", "SEND");
        says("de", "mach daraus eine Aufgabe", "TASK");
        says("de", "tritt dem Meeting bei", "MEETING");
        says("de", "nein hör auf wir machen das morgen", "STOP");
        says("de", "Stopp!", "STOP");
        says("de", "schreib das auf", "NOTE");
        says("de", "erinnere mich daran", "REMIND");
        says("fr", "Appelle Thomas parce que", "CALL");
        says("fr", "envoie ça à Anna", "SEND");
        says("fr", "ajoute ça à la tâche", "TASK");
        says("fr", "rejoins la réunion", "MEETING");
        says("fr", "arrête", "STOP");
        says("es", "llama a Thomas", "CALL");
        says("es", "envía esto a Anna", "SEND");
        says("es", "únete a la reunión", "MEETING");
        says("es", "recuérdame eso", "REMIND");
        says("it", "chiama Thomas perché", "CALL");
        says("it", "manda questo ad Anna", "SEND");
        says("it", "aggiungi questo al compito", "TASK");
        says("it", "fermati", "STOP");
        says("pt", "liga para o Tomás", "CALL");
        says("pt", "envia isto à Ana", "SEND");
        says("nl", "bel Thomas even", "CALL");
        says("nl", "voeg dit toe aan de taak", "TASK");
        says("pl", "zadzwoń do Tomasza", "CALL");
        says("pl", "możesz zadzwonić do Marii", "CALL");
        says("pl", "wyślij to do Anny", "SEND");
        says("pl", "dodaj to do zadania", "TASK");
        says("pl", "dołącz do spotkania", "MEETING");
        says("tr", "Thomas'ı ara çünkü", "CALL");
        says("tr", "bunu Anna'ya gönder", "SEND");
        says("tr", "bunu göreve ekle", "TASK");
        says("tr", "TOPLANTIYA KATIL", "MEETING");
        says("ru", "позвони Томасу", "CALL");
        says("ru", "Отправь это Анне", "SEND");
        says("ru", "добавь это в задачу", "TASK");
        says("uk", "зателефонуй Тарасу", "CALL");
        says("cs", "zavolej Tomášovi", "CALL");
        says("ro", "sună-l pe Toma", "CALL");
        says("sv", "skicka det till Anna", "SEND");
        says("da", "deltag i mødet", "MEETING");
        says("hi", "थॉमस को कॉल करो", "CALL");
        says("ar", "اتصل بتوماس", "CALL");
        says("ar", "أَرْسِل هذا إلى آنا", "SEND");
        says("zh", "昨天很忙给妈妈打电话然后", "CALL");
        says("zh", "把这个发给安娜", "SEND");
        says("ja", "昨日は忙しかったトーマスに電話してください", "CALL");
        says("ko", "토마스에게 전화해줘", "CALL");
        check(CommandWords.languages().size() >= 15, "fifteen languages or more");
        for (String language : CommandWords.languages()) {
            check(!CommandWords.toListenFor(Collections.singleton(language)).isEmpty(), language + " has words to listen for");
            for (Kind kind : Kind.values()) check(new CommandWords(Collections.singleton(language)).in(sample(language, kind)).stream().anyMatch((hit) -> hit.kind == kind), language + " knows its own " + kind);
        }
        says("de", "call Thomas", "CALL"); // English beside any language
        says("xx", "call Thomas", "CALL"); // and alone where nobody wrote the language down
        check(kinds("en", "ruf Anna an").isEmpty(), "a language that is not asked for is not looked for");
    }

    /** A phrase of the table itself, its open ends and gaps filled. */
    private static String sample(String language, Kind kind) {
        for (String[] row : CommandWords.rows()) {
            if (row[0].equals(language) && row[1].equals(kind.name())) return row[2].split(",")[0].trim().replace("*", "").replace("… ", "x y ").replaceAll("^(-\\S+ )+", "");
        }
        return "";
    }

    private static void lookAlikes() {
        says("en", "I recall the callous sender of the misfits", "");
        says("en", "unstoppable", "");
        says("de", "das ist halt so und der Ruf der Firma ist gut", "");
        says("de", "er rief gestern und kam dann an", "");
        says("de", "das Geschick des Gesandten", "");
        says("fr", "il s'appelle Thomas", "");
        says("fr", "je m’appelle Anne", "");
        says("es", "se llama Thomas", "");
        says("it", "si chiama Thomas", "");
        says("tr", "bu arada çok güzel", "");
        check(kinds("de", "ruf eins zwei drei vier fünf sechs sieben an").isEmpty(), "too far apart for one phrase");
        check(new CommandWords(Collections.singleton("de")).in("").isEmpty(), "an empty line");
        check(new CommandWords(Collections.emptyList()).in(" ?! ").isEmpty(), "a line without a word");
    }

    private static void sounds() {
        check(CommandWords.sound("Stopp").equals(CommandWords.sound("stop")), "doubled letters sound like one");
        check(CommandWords.sound("GÖREV").equals(CommandWords.sound("görev")), "capitals");
        check(CommandWords.sound("KATIL").equals(CommandWords.sound("katıl")), "the Turkish i without a dot");
        check(CommandWords.sound("Wyślij").equals("wyslij"), "Polish accents");
        check(!CommandWords.sound("मीटिंग").equals(CommandWords.sound("मटग")), "a vowel sign of Hindi is a sound");
        List<CommandWords.Hit> two = new CommandWords(Collections.singleton("en")).in("call Anna and call Thomas");
        check(two.size() == 2 && two.get(0).end == 1 && two.get(1).end == 4, "two orders, each at its place: " + two);
        check(CommandWords.toListenFor(Arrays.asList("de-DE")).contains("anrufen"), "words for a recognizer's list");
    }

    private static void lines() {
        LiveWords words = new LiveWords(new CommandWords(Collections.singleton("de")));
        check(words.newAt() == -1, "nothing heard yet");
        check(words.line("ich war", 100) == null && words.newAt() == 100, "words are news");
        check(words.line("ich war", 300) == null && words.newAt() == 100, "the same words are none");
        check(words.line("Ich war,", 350) == null && words.newAt() == 100, "nor are they written anew");
        check(words.line("ich war gestern ruf Anna", 500) == null && words.newAt() == 500, "an order that is not over");
        check(words.line("ich war gestern ruf Anna an", 700) == Kind.CALL, "an order as soon as it is said");
        check(words.line("ich war gestern ruf Anna an weil", 900) == null, "told once");
        check(words.line("ich war gestern ruf Anna", 950) == null && words.line("ich war gestern ruf Anna an weil", 990) == null, "also when its line loses it for a moment");
        check(words.newAt() == 900, "a word that comes back is no new one: " + words.newAt());
        check(words.line("ich war gestern ruf Anna an weil ruf Maria an", 1_200) == Kind.CALL, "a second order of the kind");
        check(words.close("Ich war gestern. Ruf Anna an, weil ruf Maria an.", 1_300) == null, "closing the line tells nothing again");
        check(words.line("ruf Eva an", 1_500) == Kind.CALL, "the next line begins anew");
        check(words.soFar().equals("Ich war gestern. Ruf Anna an, weil ruf Maria an. ruf Eva an"), "all of it: " + words.soFar());
        check(words.close("", 1_600) == null && words.soFar().endsWith("ruf Eva an"), "an empty close keeps the line");
        check(words.close("und stopp", 1_700) == Kind.STOP, "an order that only the closed line holds");
    }
}
