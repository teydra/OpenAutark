// Owns: one `moon` step on this iPhone: look, or touch only what the PC saw and still stands there, then wait until the screen stands
// still and send it back. Same words in and out as on Android (MoonStep.java), so Moonwalk drives an iPhone as it is.
// Different here: iOS has no "set this field's text", so a field is written with the keyboard and read back.
// Never: touches when the screen is another one than the PC decided on, or puts a password anywhere but into a password field.
import Foundation

final class MoonOnHand {
    /// Between two looks at a screen that may still move, and right after a touch that has shown nothing yet (milliseconds).
    static let every: Int64 = 250, confirm: Int64 = 120, soon: Int64 = 50, breath: Int64 = 20
    /// So long a touch may take to show something; after `enough` a running clock no longer counts as moving.
    static let reacts: Int64 = 1200, enough: Int64 = 1000, longest: Int64 = 3000, opens: Int64 = 8000
    /// So long after a step came nothing is waited for: its answer has to be on its way before the PC gives up (20 s).
    static let late: Int64 = 11_000

    private let args: JSONObject
    /// The reading the PC decided on, and the one right before the touch.
    private let last: MoonShot?
    private var now: MoonShot?
    private let hand: RunnerHand
    private let clock: () -> Int64
    private let began: Int64
    private var number: Int
    private var why = "", over: String?

    static func step(_ args: JSONObject, last: MoonShot?, hand: RunnerHand, came: Int64, clock: @escaping () -> Int64 = Clock.nowMs) throws -> (reply: JSONObject, shot: MoonShot?) {
        let step = MoonOnHand(args, last, hand, came, clock)
        do {
            switch Json.str(args, "act") {
            case nil: return try step.look()
            case "open": return try step.open()
            case let act?: return try step.touch(act)
            }
        } catch let failure as RunnerClient.Failure { throw RunnerHand.refusal(failure) }
    }

    private init(_ args: JSONObject, _ last: MoonShot?, _ hand: RunnerHand, _ came: Int64, _ clock: @escaping () -> Int64) {
        self.args = args; self.last = last; self.hand = hand; self.clock = clock
        began = came
        number = last?.id ?? Int.random(in: 1...1_000_000) // a number the PC still has from before a restart must not fit by chance
    }

    // MARK: looking

    /// nil: no screen to read yet (an app is just starting).
    private func read() throws -> MoonShot? {
        number += 1
        do {
            let seen = try hand.look()
            return MoonShot(id: number, screen: seen.screen, app: seen.app, rows: seen.rows)
        } catch let failure as RunnerClient.Failure {
            switch failure.code {
            case "locked": return MoonShot(id: number, screen: try hand.now().screen, app: "", rows: [], locked: true)
            case RunnerCode.treeFailed.rawValue: return nil
            default: throw failure
            }
        }
    }

    private var none: UseState.Refusal { UseState.Refusal(code: "unavailable", message: "The iPhone shows no screen that can be read right now.") }

    private func look() throws -> (reply: JSONObject, shot: MoonShot?) {
        let still = args["still"] as? Bool == true
        var shot = still ? try settled(nil, loads: false) : try read()
        if shot == nil && !still && last != nil { shot = try settled(nil, loads: false) }
        guard let shot = shot else { throw none }
        return (["changed": last.map { !shot.same($0) } ?? true, "screen": shot.json], shot)
    }

    private func open() throws -> (reply: JSONObject, shot: MoonShot?) {
        let before = try read()
        _ = try hand.open(["app": Json.str(args, "app") ?? ""])
        guard let shot = try settled(before, loads: false) else { throw none }
        return (["done": true, "changed": true, "screen": shot.json], shot)
    }

    private func touch(_ act: String) throws -> (reply: JSONObject, shot: MoonShot?) {
        var done = try self.act(act)
        let after = try settled(done ? now : nil, loads: true)
        let changed = after.map { after in now.map { !after.same($0) } ?? true }
        // iOS does not always say where a list stands: one that did not move is at its end
        if done && act == "scroll" && changed == false { done = no("end") }
        var reply: JSONObject = ["done": done]
        if !done { reply["why"] = why }
        if let over = over { reply["over"] = over }
        if let after = after { reply["changed"] = changed; reply["screen"] = after.json }
        return (reply, after)
    }

    private func sleep(_ ms: Int64) { hand.pause(Int(max(0, ms))) }

    /// The screen once it stands still: two looks alike. `before`: the one the touch was made on – while nothing is different from it, or
    /// something loads that did not load there (`loads`), it waits longer.
    private func settled(_ before: MoonShot?, loads: Bool) throws -> MoonShot? {
        let start = clock()
        if before != nil && start - began > MoonOnHand.late { return nil }
        var from = start
        var was = try read()
        while true {
            let busy = loads && before != nil && was?.busier(before!) == true
            let waits = before != nil && was?.same(before!) == true
            let pause = was == nil || busy || clock() - start >= MoonOnHand.enough ? MoonOnHand.every : waits ? MoonOnHand.soon : MoonOnHand.confirm
            sleep(max(MoonOnHand.breath, pause - (clock() - from)))
            from = clock()
            let new = try read()
            let waited = clock() - start
            if waited >= (new == nil ? MoonOnHand.opens : MoonOnHand.longest) || clock() - began > MoonOnHand.late { return new }
            if let new = new, let old = was, new.same(old) || waited >= MoonOnHand.enough && new.nearly(old) {
                let expected = before.map { waited < MoonOnHand.reacts && new.same($0) || loads && new.busier($0) } ?? false
                if !expected { return new }
            }
            was = new
        }
    }

    // MARK: one touch

    private func no(_ word: String) -> Bool { why = word; return false }
    private func whole(_ key: String) -> Int { RunnerRequest.finite(args[key]).map { Int($0.rounded()) } ?? -1 }

    private func act(_ act: String) throws -> Bool {
        now = try read()
        guard let now = now else { return no("changed") }
        if now.locked { return no("locked") }
        guard let last = last, last.id == whole("seen"), last.page(now) else { return no("changed") }
        switch act {
        case "tap", "hold":
            let x = whole("x"), y = whole("y")
            guard place("row", x, y, last, now), try still(now) else { return false }
            try hand.touch(now.screen, Double(x), Double(y), holdMs: act == "hold" ? 800 : 0)
        case "drag":
            let x = whole("x"), y = whole("y"), toX = whole("toX"), toY = whole("toY")
            guard place("row", x, y, last, now), place("toRow", toX, toY, last, now), try still(now) else { return false }
            let from = (x: Double(x), y: Double(y)), to = (x: Double(toX), y: Double(toY))
            // held until the thing lifts, moved, and held again until its new place opens
            var way: [(x: Double, y: Double, t: Int)] = [(x: from.x, y: from.y, t: 0)]
            for step in 0...12 {
                let part = Double(step) / 12
                way.append((x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part, t: 700 + step * 50))
            }
            way.append((x: to.x, y: to.y, t: 1700))
            try hand.draw(now.screen, way)
        case "text": return try text(last, now)
        case "enter":
            let at = field(last, now)
            guard at >= 0 else { return false }
            guard now.rows[at].focused else { return no("changed") }
            if now.rows[at].lines { return no("enter") } // there Return only breaks the line
            guard try still(now) else { return false }
            try hand.write("\n")
        case "scroll": return try scroll(last, now)
        case "back":
            guard try still(now) else { return false }
            if let keyboard = now.covers.first { try hide(keyboard, now) }
            else { try hand.back(RunnerHand.Seen(screen: now.screen, app: now.app, rows: now.rows)) }
        default: return no("changed") // a newer PC's touch: nothing is done
        }
        return true
    }

    /// The last moment before a touch: still the same app in front, open and turned as it was.
    private func still(_ now: MoonShot) throws -> Bool {
        let is_ = try hand.now()
        if is_.locked { return no("locked") }
        return (is_.app == now.app && is_.screen == now.screen && (!is_.alert || now.dialog)) || no("changed")
    }

    /// Under the finger is still the thing of the reading, and nothing lies over it.
    private func place(_ key: String, _ x: Int, _ y: Int, _ last: MoonShot, _ now: MoonShot) -> Bool {
        if let cover = now.cover(x, y) { over = cover.name; return no("over") }
        let row = whole(key), at = now.touched(x, y)
        guard last.rows.indices.contains(row) else { return no("changed") }
        guard at >= 0, last.thing(row, in: now, at: at) else { return no(last.slid(row, in: now) ? "gone" : "changed") }
        return now.rows[at].enabled || no("off")
    }

    /// The keyboard goes: its own key for that, else the finger that pulls it down.
    private func hide(_ keyboard: MoonShot.Cover, _ now: MoonShot) throws {
        let names: Set<String> = ["hide keyboard", "dismiss keyboard", "tastatur ausblenden", "done", "fertig"]
        if let b = now.rows.last(where: { $0.type == "Button" && names.contains($0.name.lowercased()) })?.bounds {
            return try hand.touch(now.screen, Double(b[0] + b[2]) / 2, Double(b[1] + b[3]) / 2)
        }
        let x = Double(now.screen.width) / 2, top = Double(keyboard.box[1])
        try hand.glide(now.screen, from: (x, max(1, top - 60)), to: (x, Double(now.screen.height) - 2), ms: 300)
    }

    private func scroll(_ last: MoonShot, _ now: MoonShot) throws -> Bool {
        let up = args["up"] as? Bool == true, row = whole("row")
        let at = last.rows.indices.contains(row) ? last.list(row, in: now) : -1
        guard at >= 0, let b = now.rows[at].bounds else { return no("gone") }
        guard up ? now.rows[at].up : now.rows[at].down else { return no("end") }
        guard try still(now) else { return false }
        let x = (b[0] + b[2]) / 2
        var bottom = b[3]
        for cover in now.covers where cover.box[1] > b[1] && cover.holds(x, bottom - 1) { bottom = cover.box[1] } // the keyboard over its end
        let high = b[1] + (bottom - b[1]) / 4, low = bottom - (bottom - b[1]) / 4
        if let cover = now.cover(x, high) ?? now.cover(x, low) { over = cover.name; return no("over") }
        try hand.glide(now.screen, from: (Double(x), Double(up ? high : low)), to: (Double(x), Double(up ? low : high)), ms: 450)
        return true
    }

    // MARK: writing

    /// A password from a saved login: it goes into a password field, as a whole, and nowhere else.
    private var secret: Bool { args["secret"] as? Bool == true && Json.str(args, "act") == "text" && Json.str(args, "mode") == "set" }

    /// The field of the reading where it stands now; -1 with the reason.
    private func field(_ last: MoonShot, _ now: MoonShot) -> Int {
        let row = whole("row"), at = last.rows.indices.contains(row) ? last.field(row, in: now) : -1
        guard at >= 0, now.rows[at].edit else { _ = no("changed"); return -1 }
        guard now.rows[at].secret == secret else { _ = no("text"); return -1 }
        guard now.rows[at].enabled else { _ = no("off"); return -1 }
        return at
    }

    private func text(_ last: MoonShot, _ now: MoonShot) throws -> Bool {
        let at = field(last, now)
        guard at >= 0 else { return false }
        // the PC picked a login by the browser's address: iOS does not tell one page from the next, so nobody could vouch for it here
        if args["bar"] != nil { return no("changed") }
        let new = Json.str(args, "text") ?? "", mode = Json.str(args, "mode") ?? "set", row = now.rows[at]
        if !row.lines && new.unicodeScalars.contains(where: { CharacterSet.newlines.contains($0) }) { return no("text") } // Enter, and nobody asked for that
        let was = row.text, cut = was.count >= RunnerTree.textMax // the runner tells only the start of a long text
        var want = mode == "add" ? was + new : new
        if mode == "change" {
            let old = Json.str(args, "old") ?? "", parts = old.isEmpty ? [] : was.components(separatedBy: old)
            guard parts.count == 2 else { return no("words") }
            if cut { return no("text") }
            want = parts.joined(separator: new)
        }
        guard try still(now), try cursor(at, now) else { return false }
        if row.secret {
            if row.filled { try hand.write(String(repeating: "\u{8}", count: 80)) }
            try hand.write(new)
            return true
        }
        if mode == "add" {
            try hand.write(new)
            if cut { return true }
        } else {
            let same = cut ? 0 : zip(was, want).prefix { $0 == $1 }.count
            try erase(was.count - same)
            if want.count > same { try hand.write(String(want.dropFirst(same))) }
        }
        // the cursor was not at the end, or iOS put in a word of its own: once more from an empty field
        for again in [true, false] {
            sleep(MoonOnHand.confirm)
            // it is typed: a look that fails now, or a page that went on by itself, must not say otherwise
            guard let seen = try? written(row) else { return true }
            if MoonOnHand.reads(seen.row.text, want) { return true }
            guard again, clock() - began < MoonOnHand.late / 2 else { break }
            _ = try cursor(seen.at, seen.shot)
            try erase(seen.row.text.count >= RunnerTree.textMax ? 2 * RunnerTree.textMax : seen.row.text.count)
            try hand.write(want)
        }
        return no("text")
    }

    private func erase(_ count: Int) throws { if count > 0 { try hand.write(String(repeating: "\u{8}", count: count)) } }

    /// The finger puts the cursor behind the last word: at the field's end, where no button (such as the one that empties it) lies on it.
    private func cursor(_ at: Int, _ shot: MoonShot) throws -> Bool {
        guard let b = shot.rows[at].bounds else { return no("changed") }
        let y = shot.rows[at].lines ? b[3] - min(20, (b[3] - b[1]) / 4) : (b[1] + b[3]) / 2
        let tries = [0.96, 0.88, 0.8, 0.7, 0.5].map { b[0] + Int(Double(b[2] - b[0]) * $0) }
        if let cover = shot.cover(tries[4], y) { over = cover.name; return no("over") }
        guard let x = tries.first(where: { shot.touched($0, y) == at }) else { return no("changed") }
        try hand.touch(shot.screen, Double(x), Double(y))
        for _ in 0..<6 {
            sleep(MoonOnHand.every)
            if try hand.now().keyboard { return true }
        }
        return no("text")
    }

    /// The field with the cursor, as it reads now: of the same kind as the one that was written to.
    private func written(_ field: HandRow) throws -> (shot: MoonShot, at: Int, row: HandRow)? {
        guard let shot = try read() else { return nil }
        let alike = shot.rows.indices.filter { shot.rows[$0].edit && shot.rows[$0].id == field.id && shot.rows[$0].type == field.type && shot.rows[$0].hint == field.hint }
        guard let at = alike.first(where: { shot.rows[$0].focused }) ?? (alike.count == 1 ? alike[0] : nil) else { return nil }
        return (shot, at, shot.rows[at])
    }

    /// The field says what was to be written. Some set it their own way ("4111 1111"), and iOS turns quotes and dashes.
    static func reads(_ text: String, _ want: String) -> Bool {
        let want = RunnerTree.cut(want, RunnerTree.textMax)
        if text == want { return true }
        func plain(_ s: String) -> String { String(s.filter { $0.isLetter || $0.isNumber }).lowercased() }
        let bare = plain(want)
        return !bare.isEmpty && bare == plain(text)
    }
}
