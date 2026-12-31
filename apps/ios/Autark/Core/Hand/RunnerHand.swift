// Owns: the steps of phone use that act on this iPhone (state, screenshot, ui_tree, tap, swipe, gesture, type, key, open), answered in
// Android's words (UseService.java, Gestures.java) through the runner's few commands (apps/ios/Runner/COMMANDS.md). Every coordinate on
// this side is a pixel of the screen as it is turned now; the runner takes points.
// Never: runs on the main thread (every step waits for the runner), or acts on a screen another one than the caller expects.
import Foundation

public final class RunnerHand {
    typealias Refusal = UseState.Refusal

    /// The steps answered here; `moon` is MoonOnHand's.
    public static let steps: Set<String> = ["alive", "state", "screenshot", "ui_tree", "tap", "swipe", "gesture", "type", "key", "open", "moon"]
    /// The longest edge of a picture: sharp enough to read, small enough for the way to the PC.
    static let pictureEdge = 1600

    let client: RunnerClient
    let pause: (Int) -> Void

    public init(client: RunnerClient, pause: @escaping (Int) -> Void = { usleep(UInt32($0) * 1000) }) {
        self.client = client
        self.pause = pause
    }

    /// One step and its result.
    public func run(_ op: String, _ args: JSONObject) throws -> JSONObject {
        do {
            switch op {
            case "alive": _ = try client.call("ping", waitMs: 3000); return [:]
            case "state": return try state()
            case "screenshot": return try picture()
            case "ui_tree": let seen = try look(); return ["nodes": seen.rows.map { $0.json(moon: false) }, "screen": seen.screen.json]
            case "tap": return try tap(args)
            case "swipe": return try swipe(args)
            case "gesture": return try gesture(args)
            case "type": return try type(args)
            case "key": return try key(Json.str(args, "key") ?? "")
            case "open": return try open(args)
            default: throw Refusal(code: "bad_request", message: "Unknown step \(op).")
            }
        } catch let failure as RunnerClient.Failure { throw RunnerHand.refusal(failure) }
    }

    static func refusal(_ failure: RunnerClient.Failure) -> Refusal {
        switch failure.code {
        case "locked": return Refusal(code: "conflict", message: "The iPhone is locked, and only the person can unlock it.")
        case "no_focus": return Refusal(code: "conflict", message: "No text field has the focus.")
        case "app_not_found": return Refusal(code: "not_found", message: "This app is not on this iPhone.")
        case "ended": return Refusal(code: "ended", message: UseState.ended)
        case "bad_request", "out_of_bounds": return Refusal(code: "bad_request", message: failure.message)
        default: return Refusal(code: "unavailable", message: failure.message)
        }
    }

    // MARK: looking

    struct Now {
        let screen: HandScreen
        let app: String
        let locked: Bool
        let keyboard: Bool
        let alert: Bool
    }

    func now() throws -> Now {
        let s = try client.call("state", waitMs: RunnerWire.limitMs(.state)).json
        return Now(screen: HandScreen(s["screen"] as? JSONObject ?? [:]), app: Json.str(s["front"] as? JSONObject ?? [:], "bundle") ?? "",
                   locked: s["locked"] as? Bool == true, keyboard: s["keyboard"] as? Bool == true, alert: s["alert"] as? Bool == true)
    }

    private func state() throws -> JSONObject {
        let s = try now()
        var out: JSONObject = ["interactive": true, "locked": s.locked, "biometric": false]
        if !s.app.isEmpty { out["pkg"] = s.app }
        if s.app == "com.apple.springboard" && !s.locked { out["home"] = true }
        return out
    }

    struct Seen {
        let screen: HandScreen
        let app: String
        let rows: [HandRow]
    }

    func look() throws -> Seen {
        let tree = try client.call("tree", ["maxNodes": 1500, "maxDepth": 60], waitMs: 20_000).json
        let screen = HandScreen(tree["screen"] as? JSONObject ?? [:])
        return Seen(screen: screen, app: Json.str(tree["front"] as? JSONObject ?? [:], "bundle") ?? "", rows: HandTree.rows(tree, screen))
    }

    private func picture() throws -> JSONObject {
        let shot = try client.call("screenshot", ["format": "jpeg", "quality": 0.7, "maxEdge": RunnerHand.pictureEdge], waitMs: 10_000)
        return ["data": Crypto.b64Std(shot.binary), "mime": "image/jpeg", "width": Json.num(shot.json, "width", 0), "height": Json.num(shot.json, "height", 0),
                "screen": HandScreen(shot.json["screen"] as? JSONObject ?? [:]).json]
    }

    // MARK: touching

    func touch(_ screen: HandScreen, _ x: Double, _ y: Double, holdMs: Int = 0) throws {
        guard screen.holds(x, y) else { throw RunnerHand.off }
        let at = screen.point(x, y)
        _ = try client.call("tap", ["x": at.x, "y": at.y, "holdMs": holdMs], waitMs: 5000 + holdMs)
    }

    /// One finger along `path` (pixels, milliseconds from its touch-down).
    func draw(_ screen: HandScreen, _ path: [(x: Double, y: Double, t: Int)]) throws {
        guard path.allSatisfy({ screen.holds($0.x, $0.y) }) else { throw RunnerHand.off }
        let way = RunnerSwipe.spaced(path.map { p in
            let at = screen.point(p.x, p.y)
            return RunnerPoint(x: at.x, y: at.y, t: p.t)
        })
        let points = RunnerHand.thin(way, RunnerWire.swipePointsMax)
        _ = try client.call("swipe", ["points": points.map { $0.json }], waitMs: (points.last?.t ?? 0) + 5000)
    }

    /// A finger that starts and ends softly, like the one Android draws.
    func glide(_ screen: HandScreen, from: (Double, Double), to: (Double, Double), ms: Int) throws {
        guard screen.holds(from.0, from.1), screen.holds(to.0, to.1) else { throw RunnerHand.off }
        try draw(screen, RunnerSwipe.glide(fromX: from.0, fromY: from.1, toX: to.0, toY: to.1, durationMs: ms).map {
            (min(max(0, $0.x), Double(screen.width - 1)), min(max(0, $0.y), Double(screen.height - 1)), $0.t)
        })
    }

    static let off = Refusal(code: "bad_request", message: "A point lies off the screen. Nothing was touched.")

    /// At most `most` of the points, evenly picked, with the first and the last.
    static func thin<T>(_ path: [T], _ most: Int) -> [T] {
        guard path.count > most else { return path }
        return (0..<most).map { path[$0 * (path.count - 1) / (most - 1)] }
    }

    private func tap(_ args: JSONObject) throws -> JSONObject {
        guard let x = RunnerRequest.finite(args["x"]), let y = RunnerRequest.finite(args["y"]) else { throw Refusal(code: "bad_request", message: "A tap needs x and y.") }
        try touch(try now().screen, x, y)
        return [:]
    }

    private func swipe(_ args: JSONObject) throws -> JSONObject {
        let ends = ["x1", "y1", "x2", "y2"].compactMap { RunnerRequest.finite(args[$0]) }
        guard ends.count == 4 else { throw Refusal(code: "bad_request", message: "A swipe needs x1, y1, x2 and y2.") }
        let ms = min(10_000, max(80, Json.num(args, "durationMs", 300)))
        let screen = try now().screen
        let via = (args["via"] as? [Any] ?? []).compactMap { RunnerRequest.finite($0) }
        if via.count < 2 {
            if ends[0] == ends[2] && ends[1] == ends[3] { try touch(screen, ends[0], ends[1], holdMs: min(5000, ms)) }
            else { try glide(screen, from: (ends[0], ends[1]), to: (ends[2], ends[3]), ms: ms) }
            return [:]
        }
        let flat = [ends[0], ends[1]] + via.prefix(via.count / 2 * 2) + [ends[2], ends[3]]
        try draw(screen, RunnerHand.even(flat, ms))
        return [:]
    }

    /// Flat x, y pairs, evenly spread over `ms`.
    static func even(_ flat: [Double], _ ms: Int) -> [(x: Double, y: Double, t: Int)] {
        let count = flat.count / 2
        return (0..<count).map { (flat[$0 * 2], flat[$0 * 2 + 1], count < 2 ? 0 : ms * $0 / (count - 1)) }
    }

    /// Recorded or drawn strokes, one after another, only on the screen they were meant for.
    private func gesture(_ args: JSONObject) throws -> JSONObject {
        guard let strokes = args["strokes"] as? [JSONObject], !strokes.isEmpty, let expect = args["expect"] as? JSONObject else {
            throw Refusal(code: "bad_request", message: "A replay needs its strokes and what to expect. Nothing was touched.")
        }
        let s = try now()
        if let locked = expect["locked"] as? Bool, locked != s.locked { throw changed("The iPhone is \(s.locked ? "locked" : "unlocked") now.") }
        if let app = Json.str(expect, "pkg"), !app.isEmpty, app != s.app { throw changed("Another app is in front now.") }
        let width = Json.num(expect, "width", s.screen.width), height = Json.num(expect, "height", s.screen.height)
        if abs(width - s.screen.width) > 2 || abs(height - s.screen.height) > 2 { throw changed("The screen has another size or is turned now.") }
        struct Stroke { let at: Int; let ms: Int; let path: [(x: Double, y: Double, t: Int)] }
        var all = [Stroke]()
        for raw in strokes {
            let flat = (raw["points"] as? [Any] ?? []).compactMap { RunnerRequest.finite($0) }
            guard flat.count >= 2, flat.count % 2 == 0 else { throw Refusal(code: "bad_request", message: "A stroke has no points. Nothing was touched.") }
            let ms = min(10_000, max(1, Json.num(raw, "d", 60)))
            let stroke = Stroke(at: max(0, Json.num(raw, "t", 0)), ms: ms, path: RunnerHand.even(flat, ms))
            guard stroke.path.allSatisfy({ s.screen.holds($0.x, $0.y) }) else { throw RunnerHand.off }
            all.append(stroke)
        }
        all.sort { $0.at < $1.at }
        for (before, after) in zip(all, all.dropFirst()) where after.at < before.at + before.ms {
            throw Refusal(code: "bad_request", message: "On an iPhone the control part has one finger, and these strokes need two at once. Nothing was touched.")
        }
        var done = 0
        for stroke in all {
            if done > 0 { pause(min(2000, max(0, stroke.at - done))) }
            if stroke.path.count == 1 { try touch(s.screen, stroke.path[0].x, stroke.path[0].y, holdMs: stroke.ms >= 350 ? min(5000, stroke.ms) : 0) }
            else { try draw(s.screen, stroke.path) }
            done = stroke.at + stroke.ms
        }
        return [:]
    }

    private func changed(_ why: String) -> Refusal { Refusal(code: "conflict", message: "\(why) Nothing was touched.") }

    // MARK: writing, keys

    /// Writes at the cursor of the focused field; the keyboard must be up.
    func write(_ text: String) throws {
        var rest = Substring(text)
        while !rest.isEmpty {
            // the runner counts Unicode scalars, a piece never cuts a character in two
            var piece = "", length = 0
            while let next = rest.first, length + next.unicodeScalars.count <= RunnerWire.textMax {
                piece.append(next)
                length += next.unicodeScalars.count
                rest.removeFirst()
            }
            if piece.isEmpty { throw Refusal(code: "bad_request", message: "One character of the text is too long.") }
            _ = try client.call("text", ["text": piece], waitMs: 30_000)
        }
    }

    private func type(_ args: JSONObject) throws -> JSONObject {
        guard let text = Json.str(args, "text"), !text.isEmpty else { throw Refusal(code: "bad_request", message: "Nothing to type.") }
        try write(text)
        // it is typed: a look that fails now must not say otherwise
        guard let field = (try? look())?.rows.last(where: { $0.focused && $0.edit }), !field.secret else { return [:] }
        return ["text": field.text]
    }

    private func key(_ name: String) throws -> JSONObject {
        switch name {
        case "home": _ = try client.call("button", ["name": "home"], waitMs: RunnerWire.limitMs(.button("home")))
        case "back": try back(try look())
        case "enter":
            do { try write("\n") } catch let failure as RunnerClient.Failure where failure.code == "no_focus" {
                throw Refusal(code: "conflict", message: "No text field has the focus for Enter.")
            }
        case "recents", "app_switch":
            let screen = try now().screen
            let x = Double(screen.width) / 2, bottom = Double(screen.height - 1), up = Double(screen.height) * 0.55
            try draw(screen, [(x, bottom, 0), (x, (bottom + up) / 2, 150), (x, up, 350), (x, up, 1100)])
        case "notifications", "quick_settings":
            let screen = try now().screen
            let x = Double(screen.width) * (name == "notifications" ? 0.2 : 0.92)
            try glide(screen, from: (x, 2), to: (x, Double(screen.height) * 0.6), ms: 350)
        case "volume_up", "volume_down": _ = try client.call("button", ["name": name], waitMs: RunnerWire.limitMs(.button(name)))
        case "wake", "wakeup", "show": if try now().locked { throw RunnerHand.refusal(.init("locked", "")) }
        default: throw Refusal(code: "bad_request", message: "On an iPhone the keys are home, back, recents, notifications, quick_settings, enter, volume_up and volume_down.")
        }
        return ["key": name]
    }

    /// iOS has no back key: the back button of the page, else the swipe from the left edge.
    func back(_ seen: Seen) throws {
        let left = Double(seen.screen.width) * 0.3, top = Double(seen.screen.height) * 0.2
        let button = seen.rows.first { row in
            guard row.type == "Button", row.enabled, let b = row.bounds, Double(b[2]) <= left * 1.4, Double(b[3]) <= top else { return false }
            return row.id == "BackButton" || seen.rows.indices.contains(row.parent) && seen.rows[row.parent].type == "NavigationBar" && Double(b[0]) < left / 2
        }
        if let b = button?.bounds { try touch(seen.screen, Double(b[0] + b[2]) / 2, Double(b[1] + b[3]) / 2); return }
        let y = Double(seen.screen.height) / 2
        try glide(seen.screen, from: (1, y), to: (Double(seen.screen.width) * 0.75, y), ms: 300)
    }

    // MARK: opening

    /// Apple's own apps by the names people use; every other one is found by the iPhone's search.
    static let own: [String: String] = [
        "settings": "com.apple.Preferences", "einstellungen": "com.apple.Preferences", "safari": "com.apple.mobilesafari", "mail": "com.apple.mobilemail",
        "calendar": "com.apple.mobilecal", "kalender": "com.apple.mobilecal", "notes": "com.apple.mobilenotes", "notizen": "com.apple.mobilenotes",
        "reminders": "com.apple.reminders", "erinnerungen": "com.apple.reminders", "photos": "com.apple.mobileslideshow", "fotos": "com.apple.mobileslideshow",
        "camera": "com.apple.camera", "kamera": "com.apple.camera", "messages": "com.apple.MobileSMS", "nachrichten": "com.apple.MobileSMS",
        "maps": "com.apple.Maps", "karten": "com.apple.Maps", "contacts": "com.apple.MobileAddressBook", "kontakte": "com.apple.MobileAddressBook",
        "files": "com.apple.DocumentsApp", "dateien": "com.apple.DocumentsApp", "clock": "com.apple.mobiletimer", "uhr": "com.apple.mobiletimer",
        "app store": "com.apple.AppStore", "music": "com.apple.Music", "musik": "com.apple.Music", "phone": "com.apple.mobilephone", "telefon": "com.apple.mobilephone",
        "calculator": "com.apple.calculator", "rechner": "com.apple.calculator", "weather": "com.apple.weather", "wetter": "com.apple.weather",
        "freeform": "com.apple.freeform", "shortcuts": "com.apple.shortcuts", "kurzbefehle": "com.apple.shortcuts",
    ]

    /// {package}, {app} or {url}; an entry of phone.shortcuts that is an app comes as its package.
    func open(_ args: JSONObject) throws -> JSONObject {
        if let url = Json.str(args, "url"), !url.isEmpty {
            guard RunnerRequest.isWebLink(url) else { throw Refusal(code: "bad_request", message: "On an iPhone Autark opens web addresses (https://…), no other links.") }
            _ = try client.call("open", ["url": url], waitMs: 20_000)
            return ["opened": URL(string: url)?.host ?? url]
        }
        let shortcut = Json.str(args["shortcut"] as? JSONObject ?? [:], "id") ?? ""
        let name = (Json.str(args, "package") ?? Json.str(args, "app") ?? (shortcut.hasPrefix("app:") ? String(shortcut.dropFirst(4)) : ""))
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { throw Refusal(code: "bad_request", message: "Which app or web address?") }
        let known = RunnerHand.own[name.lowercased()] ?? QuickOpen.apps.first { $0.title.lowercased() == name.lowercased() }?.package
        if let bundle = known ?? (name.contains(".") && RunnerRequest.isBundleId(name) ? name : nil) {
            do {
                _ = try client.call("open", ["bundle": bundle], waitMs: 20_000)
                return ["opened": name]
            } catch let failure as RunnerClient.Failure where failure.code == "app_not_found" && known == nil && Json.str(args, "app") != nil {}
        }
        try search(name)
        return ["opened": name]
    }

    /// Finds an app by its name the way a person does: home, pull down, type, tap the app with exactly this name.
    private func search(_ name: String) throws {
        _ = try client.call("button", ["name": "home"], waitMs: RunnerWire.limitMs(.button("home")))
        let screen = try now().screen
        let x = Double(screen.width) / 2, y = Double(screen.height)
        try glide(screen, from: (x, y * 0.35), to: (x, y * 0.7), ms: 250)
        pause(500)
        try write(name)
        for _ in 0..<4 {
            pause(500)
            let hit = try look().rows.first { row in
                row.bounds != nil && !row.edit && (row.type == "Icon" || row.type == "Cell" || row.type == "Button") && row.text.lowercased() == name.lowercased()
            }
            if let b = hit?.bounds { try touch(screen, Double(b[0] + b[2]) / 2, Double(b[1] + b[3]) / 2); return }
        }
        _ = try? client.call("button", ["name": "home"], waitMs: RunnerWire.limitMs(.button("home")))
        throw Refusal(code: "not_found", message: "The iPhone's search shows no app called \"\(name.prefix(80))\".")
    }
}
