// Owns: one reading of the iPhone's screen for a `moon` step, and whether a thing of an earlier reading is still the same thing now –
// by the rules Android follows (MoonScreen.java), so the PC's side (moon-run.ts) needs nothing of its own for an iPhone.
// Never: talks to the runner or touches anything (Linux tests).
import Foundation

public struct MoonShot {
    /// The PC knows the keyboard among the covers by this name (moon-run.ts KEYBOARD).
    static let keyboard = "keyboard"
    /// So many words on each side tell a thing from its like, as on the PC (moon-screen.ts).
    private static let near = 4
    /// iOS lets nothing under one of these be touched.
    private static let dialogs: Set<String> = ["Alert", "Dialog"]
    private static let waits: Set<String> = ["ActivityIndicator", "ProgressIndicator"]

    struct Cover {
        let box: [Int]
        let name: String
        func holds(_ x: Int, _ y: Int) -> Bool { x >= box[0] && x < box[2] && y >= box[1] && y < box[3] }
    }

    let id: Int
    let app: String
    let title: String
    let screen: HandScreen
    /// A dialog stands over the page: then only it is read, as on Android.
    let dialog: Bool
    let locked: Bool
    let rows: [HandRow]
    let covers: [Cover]

    init(id: Int, screen: HandScreen, app: String, rows all: [HandRow], locked: Bool = false) {
        self.id = id
        self.screen = screen
        self.app = app
        self.locked = locked
        var covers = [Cover]()
        var rows = all
        while let at = rows.firstIndex(where: { $0.type == "Keyboard" }) {
            // the keys, and the globe and microphone under them
            if let b = rows[at].bounds { covers.append(Cover(box: b[3] * 10 > screen.height * 7 ? [0, b[1], screen.width, screen.height] : b, name: MoonShot.keyboard)) }
            rows = MoonShot.pick(rows, Array(0..<at) + Array(MoonShot.end(rows, at)..<rows.count))
        }
        let asks = rows.lastIndex { MoonShot.dialogs.contains($0.type) && $0.bounds != nil }
        if let at = asks { rows = MoonShot.pick(rows, Array(at..<MoonShot.end(rows, at))) }
        dialog = asks != nil
        self.rows = rows
        self.covers = covers
        title = rows.first { $0.type == "NavigationBar" || $0.heading || $0.type == "Alert" }?.name ?? ""
    }

    var json: JSONObject {
        var out: JSONObject = ["id": id, "pkg": app, "title": title, "window": dialog ? 1 : 0, "width": screen.width, "height": screen.height,
                               "nodes": rows.map { $0.json(moon: true) }, "covers": covers.map { ["bounds": $0.box, "name": $0.name] as JSONObject }]
        if locked { out["locked"] = true }
        return out
    }

    /// Only these rows; what stood in a dropped one moves up.
    private static func pick(_ rows: [HandRow], _ keep: [Int]) -> [HandRow] {
        var at = [Int: Int]()
        var out = [HandRow]()
        for i in keep {
            var row = rows[i]
            row.parent = at[row.parent] ?? -1
            row.depth = row.parent < 0 ? 0 : out[row.parent].depth + 1
            at[i] = out.count
            out.append(row)
        }
        return out
    }

    // MARK: the whole screen

    func place(_ other: MoonShot) -> Bool { app == other.app && dialog == other.dialog && locked == other.locked && screen == other.screen }

    /// Nothing at all is different.
    func same(_ other: MoonShot) -> Bool { place(other) && rows == other.rows }

    /// All but one or two things that keep changing by themselves: a clock that runs, a picture that turns.
    func nearly(_ other: MoonShot) -> Bool {
        guard place(other), rows.count == other.rows.count else { return false }
        var changes = 0
        for (a, b) in zip(rows, other.rows) where a != b {
            changes += 1
            if changes > 1 + rows.count / 50 || a.bounds != b.bounds { return false }
        }
        return true
    }

    /// It loads something that it did not load before.
    func busier(_ before: MoonShot) -> Bool { turning > before.turning }
    private var turning: Int { rows.filter { MoonShot.waits.contains($0.type) }.count }

    /// Still the page of that reading: most of its words stand there. One app often shows one page after another.
    func page(_ now: MoonShot) -> Bool {
        guard place(now) else { return false }
        let was = Set(rows.flatMap(MoonShot.words)), new = Set(now.rows.flatMap(MoonShot.words))
        return was.isEmpty || was.intersection(new).count * 10 >= was.count * 6
    }

    /// What lies over the app at this point.
    func cover(_ x: Int, _ y: Int) -> Cover? { covers.first { $0.holds(x, y) } }

    /// The row a touch at this point reaches: the last one there that takes a touch; -1: none.
    func touched(_ x: Int, _ y: Int) -> Int { rows.lastIndex { $0.clickable && $0.holds(Double(x), Double(y)) } ?? -1 }

    // MARK: one thing in two readings

    /// Where the field of this reading stands now, or -1: the same field with the same words in it. The keyboard may have moved it. One
    /// alone of its kind still has the words before it that led to it; of several only the one with the same words around it counts,
    /// and where two have the same, the one that stayed in its place.
    func field(_ row: Int, in now: MoonShot) -> Int {
        let mark = MoonShot.fieldMark(rows[row])
        let was = rows.indices.filter { MoonShot.fieldMark(rows[$0]) == mark }, new = now.rows.indices.filter { MoonShot.fieldMark(now.rows[$0]) == mark }
        if was.count == 1 && new.count == 1 {
            let lead = Set(beside(row)[3].flatMap { MoonShot.said(rows[$0]) }.map(MoonShot.steady))
            let before = Set(now.rows[..<new[0]].flatMap(MoonShot.said).map(MoonShot.steady))
            return lead.isSubset(of: before) ? new[0] : -1
        }
        let mine = around(row)
        let hits = new.filter { now.around($0) == mine }
        if hits.count == 1 && was.filter({ around($0) == mine }).count == 1 { return hits[0] }
        return hits.last { now.rows[$0].bounds == rows[row].bounds } ?? -1
    }

    /// Where the list of this reading stands now, or -1.
    func list(_ row: Int, in now: MoonShot) -> Int {
        func like(_ other: HandRow) -> Bool { other.type == rows[row].type && other.id == rows[row].id && other.bounds == rows[row].bounds }
        if row < now.rows.count && like(now.rows[row]) { return row }
        return now.rows.firstIndex(where: like) ?? -1
    }

    /// The thing of this reading at `row` is the one at `at` now: the same words and state in it, at the same place, with the same words
    /// around it. A list that moved on by one line has the same button at the same place, for somebody else.
    func thing(_ row: Int, in now: MoonShot, at: Int) -> Bool {
        let mine = rows[row..<MoonShot.end(rows, row)], other = now.rows[at..<MoonShot.end(now.rows, at)]
        guard mine.count == other.count, zip(mine, other).allSatisfy({ MoonShot.state($0) == MoonShot.state($1) && $0.bounds == $1.bounds }) else { return false }
        let was = around(row), new = now.around(at)
        // a clock that runs beside it is no other place, as long as it is the only one of its kind
        return was == new || MoonShot.steady(was) == MoonShot.steady(new) && alike(row, nil) == 1 && now.alike(at, nil) == 1
    }

    /// The page only slid: the same things in the same order. Where one came, went or changed places the thing may have been chosen by
    /// its place, such as the newest mail: that has to be decided anew.
    func slid(_ row: Int, in now: MoonShot) -> Bool {
        rows.count == now.rows.count && alike(row, MoonShot.steady(around(row))) == 1 && zip(rows, now.rows).allSatisfy { MoonShot.state($0) == MoonShot.state($1) }
    }

    /// So many things like this one have these words around them, or stand here at all (nil).
    private func alike(_ row: Int, _ words: String?) -> Int {
        let mine = like(row)
        return rows.indices.filter { like($0) == mine && (words == nil || MoonShot.steady(around($0)) == words) }.count
    }

    private func like(_ row: Int) -> String {
        let r = rows[row]
        return ([r.type, r.id, "\(r.edit)\(r.clickable)"] + inside(row)).joined(separator: "\u{1}")
    }

    /// The words that tell a row from its like, each side for itself: those of the nearest place that says more than the row itself and,
    /// where that names nothing, also what stands beside it.
    private func around(_ row: Int) -> String {
        let place = placeOf(row)
        var sides = [place < 0 ? [] : Array(place..<MoonShot.end(rows, place))]
        if place < 0 || !names(row, place) { sides += beside(place < 0 ? row : place) }
        return sides.map { $0.flatMap { MoonShot.said(rows[$0]) }.joined(separator: "\u{2}") }.joined(separator: "\u{3}")
    }

    private func placeOf(_ row: Int) -> Int {
        let own = Set(inside(row))
        var at = rows[row].parent
        while at >= 0 {
            if rows[at].scrollable || MoonShot.area(rows[at]) * 2 > screen.width * screen.height { return -1 }
            if !own.isSuperset(of: inside(at)) { return at }
            at = rows[at].parent
        }
        return -1
    }

    /// The place says which one it is: with a word that is no amount and stands on no other button, and nothing like the row stands in a
    /// place with the same words.
    private func names(_ row: Int, _ place: Int) -> Bool {
        let own = row..<MoonShot.end(rows, row)
        let word = (place..<MoonShot.end(rows, place)).contains { i in
            !own.contains(i) && (i == place || !rows[i].clickable) && MoonShot.said(rows[i]).contains { words in
                words.replacingOccurrences(of: MoonShot.amount, with: " ", options: .regularExpression).contains { $0.isLetter }
            }
        }
        guard word else { return false }
        let mine = like(row), words = inside(place)
        return !rows.indices.contains { i in
            guard i != row, like(i) == mine else { return false }
            let other = placeOf(i)
            return other >= 0 && inside(other) == words
        }
    }

    /// The words beside a row: in its line, and the closest above, below, before and after it. A caption can stand on any side.
    private func beside(_ row: Int) -> [[Int]] {
        let own = row..<MoonShot.end(rows, row), mine = Set(inside(row)), box = rows[row].bounds
        var holds = Set<Int>()
        var up = rows[row].parent
        while up >= 0 { holds.insert(up); up = rows[up].parent }
        var line = [Int](), above = [Int](), below = [Int](), before = [Int](), after = [Int]()
        for i in rows.indices where !own.contains(i) && !holds.contains(i) {
            let words = MoonShot.said(rows[i])
            if words.isEmpty || mine.isSuperset(of: words) { continue }
            if i < row { before.append(i) } else { after.append(i) }
            guard let a = rows[i].bounds, let b = box else { continue }
            let ma = a[1] + a[3], mb = b[1] + b[3]
            if ma > 2 * b[1] && ma < 2 * b[3] && mb > 2 * a[1] && mb < 2 * a[3] { line.append(i) }
            else if a[0] < b[2] && a[2] > b[0] { if ma < mb { above.append(i) } else { below.append(i) } }
        }
        func closest(_ side: [Int]) -> [Int] {
            guard let b = box else { return [] }
            func far(_ i: Int) -> Int { rows[i].bounds.map { abs($0[1] + $0[3] - b[1] - b[3]) } ?? Int.max }
            return Array(side.map { (far($0), $0) }.sorted { $0 < $1 }.prefix(MoonShot.near).map { $0.1 })
        }
        return [line, closest(above), closest(below), Array(before.suffix(MoonShot.near)), Array(after.prefix(MoonShot.near))]
    }

    // MARK: words

    /// A price, a count, a time: two lines can have the same.
    private static let amount = "\\p{Sc}?\\s*\\d[\\d.,:]*\\s*(?:\\p{L}{1,3}(?!\\p{L})|%|\\p{Sc})?"
    /// What runs by itself: the last part of a time, and a percentage.
    private static func steady(_ words: String) -> String {
        words.replacingOccurrences(of: "(?<=\\d:)\\d\\d(?![\\d:])|\\d+(?=\\s?%)", with: "#", options: .regularExpression)
    }

    private static func words(_ row: HandRow) -> [String] { [row.text, row.desc].filter { !$0.isEmpty } }
    /// Also the hints: "Coffee" can stand only in the field beside its button.
    private static func said(_ row: HandRow) -> [String] { words(row) + (row.hint.isEmpty ? [] : [row.hint]) }
    private func inside(_ row: Int) -> [String] { rows[row..<MoonShot.end(rows, row)].flatMap(MoonShot.said) }

    private static func state(_ row: HandRow) -> [String] {
        [row.type, row.id, row.text, row.desc, row.hint, "\(row.filled)", row.checked.map { "\($0)" } ?? "", "\(row.enabled)"]
    }
    private static func fieldMark(_ row: HandRow) -> [String] { state(row) + ["\(row.edit)", "\(row.secret)"] }

    /// The first row after everything in this one.
    private static func end(_ rows: [HandRow], _ row: Int) -> Int { rows[(row + 1)...].firstIndex { $0.depth <= rows[row].depth } ?? rows.count }
    private static func area(_ row: HandRow) -> Int { row.bounds.map { ($0[2] - $0[0]) * ($0[3] - $0[1]) } ?? 0 }
}
