// Owns: the numbers of the comparison: every engine's lines (ms, kind, text) read as the app would read them, with its own CommandWords
// and LiveWords, against truth.json. A command is caught when any order is told from its first sound until 4 s after its last.
package com.teydralab.autark.android.phoneuse;

import java.nio.file.*;
import java.util.*;
import java.util.regex.*;

public final class Score {
    static final String[] NEAR = { "normal", "quiet", "tv10", "tv5" };

    record Mark(String kind, long from, long to) {}
    record Told(CommandWords.Kind kind, long at) {}

    static long newWords;

    static List<Told> told(Path file, String lang) throws Exception {
        CommandWords commands = new CommandWords(List.of(lang));
        LiveWords live = new LiveWords(commands);
        List<Told> out = new ArrayList<>();
        Map<CommandWords.Kind, Integer> before = new EnumMap<>(CommandWords.Kind.class);
        long last = -1; newWords = 0;
        for (String row : Files.readAllLines(file)) {
            String[] p = row.split("\t", 3);
            if (p.length < 2) continue;
            long at = Long.parseLong(p[0]);
            String text = p.length > 2 ? p[2] : "";
            if (p[1].equals("window")) { // the last six seconds anew each second: an order counts when there are more of its kind than a second ago
                Map<CommandWords.Kind, Integer> here = new EnumMap<>(CommandWords.Kind.class);
                for (CommandWords.Hit hit : commands.in(text)) here.merge(hit.kind, 1, Integer::sum);
                for (var one : here.entrySet()) if (one.getValue() > before.getOrDefault(one.getKey(), 0)) out.add(new Told(one.getKey(), at));
                before = here;
                continue;
            }
            CommandWords.Kind kind = p[1].equals("part") ? live.line(text, at) : p[1].equals("segment") || p[1].equals("final") ? live.close(text, at) : null;
            if (kind != null) out.add(new Told(kind, at));
            if (live.newAt() != last) { last = live.newAt(); newWords++; }
        }
        return out;
    }

    public static void main(String[] args) throws Exception {
        String truth = Files.readString(Path.of(args[0]));
        Map<String, List<Mark>> marks = new TreeMap<>();
        Map<String, Double> talk = new HashMap<>();
        Matcher langs = Pattern.compile("\"([a-z]{2})\": \\{\\s*\"marks\": \\[(.*?)\\],\\s*\"near_s\": ([\\d.]+),\\s*\"talk_s\": ([\\d.]+)", Pattern.DOTALL).matcher(truth);
        while (langs.find()) {
            List<Mark> all = new ArrayList<>();
            Matcher one = Pattern.compile("\"kind\": \"(\\w+)\".*?\"from\": (\\d+),\\s*\"to\": (\\d+)", Pattern.DOTALL).matcher(langs.group(2));
            while (one.find()) all.add(new Mark(one.group(1).toUpperCase(Locale.ROOT), Long.parseLong(one.group(2)), Long.parseLong(one.group(3))));
            marks.put(langs.group(1), all);
            talk.put(langs.group(1), Double.parseDouble(langs.group(4)));
        }
        System.out.println("way\tlang\tnormal\tquiet\ttv10\ttv5\tof\tright kind\tdelay ms median\tworst\textra near\tfalse/min talk\tfalse/min tv\tnew words/min talk\tnew words/min tv");
        for (int a = 1; a < args.length; a++) {
            Set<String> ways = new TreeSet<>();
            Path dir = Path.of(args[a]);
            try (var files = Files.list(dir)) { files.map(f -> f.getFileName().toString()).filter(f -> f.matches("\\w+-[a-z]{2}-\\w+\\.tsv")).forEach(f -> ways.add(f.split("-")[0])); }
            for (String way : ways) for (var entry : marks.entrySet()) {
                String lang = entry.getKey();
                StringBuilder row = new StringBuilder(way + "\t" + lang);
                List<Long> delays = new ArrayList<>();
                List<String> missed = new ArrayList<>();
                int right = 0, caughtAll = 0, extra = 0; boolean any = false;
                for (String sound : NEAR) {
                    Path file = dir.resolve(way + "-" + lang + "-" + sound + ".tsv");
                    if (!Files.exists(file)) { row.append("\t-"); continue; }
                    any = true;
                    List<Told> told = told(file, lang);
                    Set<Told> used = new HashSet<>(); int caught = 0;
                    for (Mark mark : entry.getValue()) {
                        Told first = null; boolean kind = false;
                        for (Told t : told) if (t.at >= mark.from && t.at <= mark.to + 4_000) { used.add(t); if (first == null) first = t; kind |= t.kind.name().equals(mark.kind); }
                        if (first == null) { missed.add(sound + ":" + mark.kind + "@" + mark.from); continue; }
                        caught++; caughtAll++; delays.add(first.at - mark.to); if (kind) right++;
                    }
                    extra += told.size() - used.size();
                    row.append("\t").append(caught);
                }
                if (!any) continue;
                Collections.sort(delays);
                row.append("\t").append(entry.getValue().size()).append("\t").append(right).append("/").append(caughtAll).append("\t")
                        .append(delays.isEmpty() ? "-" : delays.get(delays.size() / 2)).append("\t").append(delays.isEmpty() ? "-" : delays.get(delays.size() - 1)).append("\t").append(extra);
                StringBuilder words = new StringBuilder(), wrong = new StringBuilder();
                for (String sound : new String[] { "talk", "tvonly" }) {
                    Path file = dir.resolve(way + "-" + lang + "-" + sound + ".tsv");
                    if (!Files.exists(file)) { row.append("\t-"); words.append("\t-"); continue; }
                    double minutes = (sound.equals("talk") ? talk.get(lang) : 60) / 60;
                    List<Told> told = told(file, lang);
                    row.append(String.format(Locale.ROOT, "\t%.1f", told.size() / minutes));
                    words.append(String.format(Locale.ROOT, "\t%.0f", newWords / minutes));
                    wrong.append(" ").append(sound).append(told);
                }
                System.out.println(row.append(words));
                System.err.println(way + " " + lang + " missed " + missed + " false" + wrong);
            }
        }
    }
}
